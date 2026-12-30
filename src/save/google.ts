import { mergeMemory, readMemory, type Memory, type Store } from './store';

/**
 * Connexion Google et sauvegarde sur le Drive du joueur. Le jeu ne demande que deux choses : le prénom, et un dossier à lui sur le Drive
 * (« données d'application »). Il ne peut voir aucun autre fichier. Pas de serveur : tout se passe entre le navigateur et Google.
 */
const SCOPE = 'openid profile https://www.googleapis.com/auth/drive.appdata';
const NAME = 'driftlab.json';
const API = 'https://www.googleapis.com';
const ID_KEY = 'driftlab-google-id';
const ON_KEY = 'driftlab-google';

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

/** sans-id : l'identifiant du jeu n'est pas renseigné ; deconnecte ; connexion ; connecte ; erreur. */
export type DriveState = 'sans-id' | 'deconnecte' | 'connexion' | 'connecte' | 'erreur';

const read = (k: string): string => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const write = (k: string, v: string): void => {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch {
    // navigation privée
  }
};
export const validId = (s: string): boolean => /^[\w-]+\.apps\.googleusercontent\.com$/.test(s.trim());

export class GoogleDrive {
  state: DriveState = 'sans-id';
  /** Prénom du joueur, et phrase à montrer (dernière sauvegarde ou panne). */
  name = '';
  message = '';
  savedAt = 0;
  readonly listeners: (() => void)[] = [];
  private id = '';
  private token = '';
  private until = 0;
  private file = '';
  private timer = 0;
  private busy = false;
  private again = false;

  constructor(private readonly store: Store, private readonly config: string) {
    store.listeners.push(() => this.later());
  }

  /** Cherche l'identifiant du jeu : celui saisi sur cet appareil, sinon celui publié avec le jeu. */
  async init(): Promise<void> {
    const mine = read(ID_KEY);
    if (validId(mine)) this.id = mine.trim();
    else {
      try {
        const r = await fetch(this.config, { cache: 'no-cache' });
        const j = r.ok ? ((await r.json()) as { clientId?: string }) : {};
        if (typeof j.clientId === 'string' && validId(j.clientId)) this.id = j.clientId.trim();
      } catch {
        // pas de fichier de configuration : la sauvegarde reste sur l'appareil
      }
    }
    this.go(this.id ? 'deconnecte' : 'sans-id');
    if (this.id) this.script().catch(() => undefined); // chargé d'avance : la fenêtre de Google doit s'ouvrir dès le clic
  }

  /** Le joueur s'était connecté la dernière fois : un clic suffit pour reprendre. */
  get wanted(): boolean {
    return read(ON_KEY) === '1';
  }
  get clientId(): string {
    return this.id;
  }

  setId(id: string): boolean {
    if (!validId(id)) return false;
    this.id = id.trim();
    write(ID_KEY, this.id);
    this.token = '';
    this.go('deconnecte');
    this.script().catch(() => undefined);
    return true;
  }

  private go(s: DriveState, message = ''): void {
    this.state = s;
    this.message = message;
    for (const f of this.listeners) f();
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

  /** À appeler dans un clic : Google ouvre sa propre fenêtre, le jeu ne voit jamais le mot de passe. */
  async connect(): Promise<void> {
    if (!this.id) return this.go('sans-id');
    this.go('connexion');
    try {
      await this.script();
    } catch {
      return this.go('erreur', 'Google ne répond pas. Vérifie la connexion internet, ou un bloqueur de publicité.');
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
    if (!t.access_token) return this.go('erreur', t.error === 'popup_failed_to_open' ? 'Le navigateur a bloqué la fenêtre de Google : autorise-la, puis réessaie.' : t.error === 'popup_closed' || t.error === 'access_denied' ? 'Connexion annulée.' : 'Google a refusé la connexion. Vérifie l’identifiant du jeu et l’adresse autorisée.');
    if (t.scope && !t.scope.includes('drive.appdata')) return this.go('erreur', 'Sans la case « données du jeu sur Google Drive », rien ne peut être enregistré. Réessaie en la cochant.');
    this.token = t.access_token;
    this.until = Date.now() + (Number(t.expires_in) || 3000) * 1000 - 60_000;
    write(ON_KEY, '1');
    try {
      const me = await this.call(`${API}/oauth2/v3/userinfo`);
      const j = (await me.json()) as { given_name?: string; name?: string };
      this.name = j.given_name ?? j.name ?? '';
    } catch {
      this.name = '';
    }
    await this.sync();
  }

  disconnect(): void {
    if (this.token) google()?.revoke(this.token);
    this.token = this.name = this.file = '';
    write(ON_KEY, '');
    this.go(this.id ? 'deconnecte' : 'sans-id');
  }

  private async call(url: string, init: RequestInit = {}): Promise<Response> {
    const r = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${this.token}` } });
    if (r.status === 401) this.token = '';
    if (!r.ok) throw new Error(String(r.status));
    return r;
  }

  private async find(): Promise<string> {
    if (this.file) return this.file;
    const q = new URLSearchParams({ spaces: 'appDataFolder', q: `name = '${NAME}' and trashed = false`, orderBy: 'modifiedTime desc', pageSize: '1', fields: 'files(id)' });
    const j = (await (await this.call(`${API}/drive/v3/files?${q}`)).json()) as { files?: { id: string }[] };
    return (this.file = j.files?.[0]?.id ?? '');
  }

  /** Lit le Drive, réunit avec l'appareil, puis réécrit le tout des deux côtés. */
  async sync(): Promise<void> {
    if (this.busy) return void (this.again = true);
    this.busy = true;
    try {
      const id = await this.find();
      const mine = JSON.stringify(this.store.data);
      let all: Memory = this.store.data;
      let theirs = '';
      if (id) {
        const m = readMemory(await (await this.call(`${API}/drive/v3/files/${id}?alt=media`)).json());
        theirs = JSON.stringify(m);
        all = mergeMemory(this.store.data, m);
      }
      const text = JSON.stringify(all);
      if (text !== mine) {
        this.quiet = true;
        this.store.replace(all);
        this.quiet = false;
      }
      if (text !== theirs) await this.push(id, text);
      this.savedAt = Date.now();
      this.go('connecte');
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      this.file = '';
      this.go('erreur', code === '401' ? 'La connexion a expiré : clique pour la reprendre.' : code === '403' ? 'Le Drive a refusé : l’API Google Drive est-elle activée dans le projet Google ?' : 'Le Drive ne répond pas. Les voitures restent enregistrées sur cet appareil.');
    }
    this.busy = false;
    if (this.again) {
      this.again = false;
      void this.sync();
    }
  }
  private quiet = false;

  private async push(id: string, text: string): Promise<void> {
    if (id) {
      await this.call(`${API}/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text });
      return;
    }
    const cut = 'driftlab-lot';
    const body = `--${cut}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: NAME, parents: ['appDataFolder'] })}\r\n--${cut}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${cut}--`;
    const r = await this.call(`${API}/upload/drive/v3/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${cut}` }, body });
    this.file = ((await r.json()) as { id: string }).id;
  }

  /** Un changement au garage : envoyé au Drive deux secondes après le dernier geste. */
  private later(): void {
    if (this.quiet || !this.token) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (Date.now() > this.until) this.go('erreur', 'La connexion a expiré : clique pour la reprendre.');
      else void this.sync();
    }, 2000);
  }
}
