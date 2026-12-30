import type { Memory } from './store';
import { CloudError, type Vault } from './vault';

/**
 * Sauvegarde sur le Google Drive du joueur, dans un dossier réservé au jeu (« données d'application ») : il ne peut voir aucun autre fichier.
 * Pas de serveur : tout se passe entre le navigateur et Google. Le laissez-passer vient de Firebase, ou de la fenêtre de Google elle-même
 * quand le jeu n'a qu'un identifiant client.
 */
const SCOPE = 'openid profile https://www.googleapis.com/auth/drive.appdata';
const NAME = 'driftlab.json';
const API = 'https://www.googleapis.com';

interface Token {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
}
interface TokenClient {
  requestAccessToken: (o?: { prompt?: string }) => void;
}
interface Oauth2 {
  initTokenClient: (o: { client_id: string; scope: string; callback: (t: Token) => void; error_callback?: (e: { type?: string }) => void }) => TokenClient;
  revoke: (token: string, done?: () => void) => void;
}
const google = (): Oauth2 | undefined => (window as unknown as { google?: { accounts?: { oauth2?: Oauth2 } } }).google?.accounts?.oauth2;

export const validId = (s: string): boolean => /^[\w-]+\.apps\.googleusercontent\.com$/.test(s.trim());

export class DriveVault implements Vault {
  readonly kind = 'drive';
  opened: boolean;
  private until = 0;
  private file = '';

  /** @param id identifiant client Google du jeu ; @param token laissez-passer déjà obtenu (par Firebase), valable une heure. */
  constructor(private readonly id: string, private token = '') {
    this.opened = !!token;
    if (token) this.until = Date.now() + 3_300_000;
  }

  private loading: Promise<void> | null = null;
  private script(): Promise<void> {
    if (google()) return Promise.resolve();
    this.loading ??= new Promise<void>((ok, no) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => (google() ? ok() : no(new Error('google')));
      s.onerror = () => {
        this.loading = null;
        s.remove();
        no(new Error('réseau'));
      };
      document.head.append(s);
    });
    return this.loading;
  }

  warm(): void {
    if (this.id) this.script().catch(() => undefined);
  }
  /** Google ne rend un laissez-passer que dans un clic : rien à reprendre tout seul. */
  resume(): Promise<string | null> {
    return Promise.resolve(null);
  }
  alive(): boolean {
    return !!this.token && Date.now() < this.until;
  }

  async open(): Promise<string> {
    try {
      await this.script();
    } catch {
      throw new CloudError('Google ne répond pas. Vérifie la connexion internet, ou un bloqueur de publicité.');
    }
    const t = await new Promise<Token>((done) => {
      google()!
        .initTokenClient({
          client_id: this.id,
          scope: SCOPE,
          callback: done,
          error_callback: (e) => done({ error: e.type ?? 'fenêtre' }),
        })
        .requestAccessToken({ prompt: '' });
    });
    if (!t.access_token) throw new CloudError(t.error === 'popup_failed_to_open' ? 'Le navigateur a bloqué la fenêtre de Google : autorise-la, puis réessaie.' : t.error === 'popup_closed' || t.error === 'access_denied' ? 'Connexion annulée.' : 'Google a refusé la connexion. Vérifie l’identifiant du jeu et l’adresse autorisée.');
    if (t.scope && !t.scope.includes('drive.appdata')) throw new CloudError('Sans la case « données du jeu sur Google Drive », rien ne peut être enregistré. Réessaie en la cochant.');
    this.token = t.access_token;
    this.until = Date.now() + (Number(t.expires_in) || 3000) * 1000 - 60_000;
    this.opened = true;
    try {
      const j = (await (await this.call(`${API}/oauth2/v3/userinfo`)).json()) as { given_name?: string; name?: string };
      return j.given_name ?? j.name ?? '';
    } catch {
      return '';
    }
  }

  close(): Promise<void> {
    if (this.token && this.id) google()?.revoke(this.token);
    this.token = this.file = '';
    this.opened = false;
    return Promise.resolve();
  }

  private async call(url: string, init: RequestInit = {}): Promise<Response> {
    let r: Response;
    try {
      r = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${this.token}` } });
    } catch {
      throw new CloudError('Le Drive ne répond pas. Les voitures restent enregistrées sur cet appareil.');
    }
    if (r.ok) return r;
    this.file = '';
    if (r.status === 401) {
      this.token = '';
      throw new CloudError('La connexion a expiré : clique pour la reprendre.');
    }
    throw new CloudError(r.status === 403 ? 'Le Drive a refusé : l’API Google Drive est-elle activée dans le projet Google ?' : 'Le Drive ne répond pas. Les voitures restent enregistrées sur cet appareil.');
  }

  private async find(): Promise<string> {
    if (this.file) return this.file;
    const q = new URLSearchParams({ spaces: 'appDataFolder', q: `name = '${NAME}' and trashed = false`, orderBy: 'modifiedTime desc', pageSize: '1', fields: 'files(id)' });
    const j = (await (await this.call(`${API}/drive/v3/files?${q}`)).json()) as { files?: { id: string }[] };
    return (this.file = j.files?.[0]?.id ?? '');
  }

  async pull(): Promise<unknown> {
    const id = await this.find();
    if (!id) return null;
    const r = await this.call(`${API}/drive/v3/files/${id}?alt=media`);
    return (await r.json().catch(() => null)) as unknown;
  }

  async push(m: Memory): Promise<void> {
    const text = JSON.stringify(m);
    const id = await this.find();
    if (id) {
      await this.call(`${API}/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text });
      return;
    }
    const cut = 'driftlab-lot';
    const body = `--${cut}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: NAME, parents: ['appDataFolder'] })}\r\n--${cut}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${cut}--`;
    const r = await this.call(`${API}/upload/drive/v3/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${cut}` }, body });
    this.file = ((await r.json()) as { id: string }).id;
  }

  fit(m: Memory): Memory {
    return m;
  }
}
