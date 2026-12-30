import { FirebaseVault, readConfig } from './firebase';
import { DriveVault, validId } from './google';
import { mergeMemory, readMemory, type Memory, type Store } from './store';
import { CloudError, type Vault } from './vault';

/** sans-id : le jeu n'a pas encore sa configuration ; deconnecte ; connexion ; connecte ; erreur. */
export type CloudState = 'sans-id' | 'deconnecte' | 'connexion' | 'connecte' | 'erreur';

const CONF_KEY = 'driftlab-firebase';
const ID_KEY = 'driftlab-google-id';
const ON_KEY = 'driftlab-google';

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
const say = (e: unknown): string => (e instanceof CloudError ? e.message : 'Google ne répond pas. Les voitures restent enregistrées sur cet appareil.');

/**
 * Compte Google du joueur : connexion, puis mémoire du jeu gardée en ligne et réunie avec celle de l'appareil. Deux coffres possibles :
 * Firebase (connexion Google et base du jeu, le cas normal) ou, sans Firebase, directement le Google Drive du joueur.
 */
export class Cloud {
  state: CloudState = 'sans-id';
  /** Prénom du joueur, et phrase à montrer en cas de panne. */
  name = '';
  message = '';
  savedAt = 0;
  readonly listeners: (() => void)[] = [];
  private vault: Vault | null = null;
  /** Copie facultative sur le Google Drive du joueur, à côté de Firebase. */
  private copy: DriveVault | null = null;
  copyMessage = '';
  private timer = 0;
  private busy = false;
  private again = false;
  private quiet = false;

  /** @param base adresse du dossier public du jeu, où se trouvent firebase-config.js et google.json. */
  constructor(private readonly store: Store, private readonly base: string) {
    store.listeners.push(() => this.later());
  }

  /** Cherche la configuration du jeu : celle collée sur cet appareil, sinon celle publiée avec le jeu. Reprend la session si elle est ouverte. */
  async init(): Promise<void> {
    const conf = readConfig(read(CONF_KEY)) ?? readConfig(await this.file('firebase-config.js'));
    let id = '';
    if (!conf) {
      id = read(ID_KEY).trim();
      if (!validId(id)) {
        try {
          id = String((JSON.parse(await this.file('google.json')) as { clientId?: string }).clientId ?? '').trim();
        } catch {
          id = '';
        }
      }
    }
    this.use(conf ? new FirebaseVault(conf) : validId(id) ? new DriveVault(id) : null);
    await this.resume();
  }

  private async file(name: string): Promise<string> {
    try {
      const r = await fetch(`${this.base}${name}`, { cache: 'no-cache' });
      return r.ok ? await r.text() : '';
    } catch {
      return '';
    }
  }

  private use(v: Vault | null): void {
    this.vault = v;
    this.copy = null;
    this.copyMessage = '';
    this.go(v ? 'deconnecte' : 'sans-id');
    v?.warm(); // chargé d'avance : la fenêtre de Google doit s'ouvrir dès le clic
  }

  get kind(): Vault['kind'] | '' {
    return this.vault?.kind ?? '';
  }
  /** Le joueur s'était connecté la dernière fois. */
  get wanted(): boolean {
    return read(ON_KEY) === '1';
  }
  /** La copie sur Google Drive tourne. */
  get copying(): boolean {
    return !!this.copy?.alive();
  }

  /** Bloc firebaseConfig (ou identifiant client Google) collé dans le jeu. Faux si ce n'est ni l'un ni l'autre. */
  configure(text: string): boolean {
    const conf = readConfig(text);
    if (conf) {
      write(CONF_KEY, JSON.stringify(conf));
      this.use(new FirebaseVault(conf));
      return true;
    }
    if (!validId(text)) return false;
    write(ID_KEY, text.trim());
    this.use(new DriveVault(text.trim()));
    return true;
  }

  private go(s: CloudState, message = ''): void {
    this.state = s;
    this.message = message;
    for (const f of this.listeners) f();
  }

  private async resume(): Promise<void> {
    const v = this.vault;
    if (!v || !this.wanted) return;
    this.go('connexion');
    let name: string | null = null;
    try {
      name = await v.resume();
    } catch {
      // pas de réseau : un clic suffira pour reprendre
    }
    if (v !== this.vault || this.state !== 'connexion') return;
    if (name === null) return this.go('deconnecte');
    this.name = name;
    await this.sync();
  }

  /** À appeler dans un clic : Google ouvre sa propre fenêtre, le jeu ne voit jamais le mot de passe. */
  async connect(): Promise<void> {
    const v = this.vault;
    if (!v) return this.go('sans-id');
    if (v.alive()) return this.sync(); // déjà connecté : seul l'enregistrement avait échoué
    this.go('connexion');
    try {
      this.name = await v.open();
    } catch (e) {
      return this.go('erreur', say(e));
    }
    write(ON_KEY, '1');
    await this.sync();
  }

  disconnect(): void {
    void this.vault?.close().catch(() => undefined);
    this.copy = null;
    this.copyMessage = this.name = '';
    write(ON_KEY, '');
    this.go(this.vault ? 'deconnecte' : 'sans-id');
  }

  /** À appeler dans un clic : ajoute une copie sur le Google Drive du joueur (Firebase seulement). */
  async copyToDrive(): Promise<void> {
    if (!(this.vault instanceof FirebaseVault)) return;
    this.copyMessage = '';
    try {
      const token = await this.vault.driveToken();
      this.copy = new DriveVault('', token);
      await this.exchange(this.copy);
      this.copyMessage = 'Copie sur ton Google Drive : à jour.';
    } catch (e) {
      this.copy = null;
      this.copyMessage = say(e);
    }
    this.go(this.state, this.message);
  }

  /** Lit le coffre, réunit avec l'appareil, puis réécrit des deux côtés ce qui a changé. */
  async sync(): Promise<void> {
    const v = this.vault;
    if (!v) return;
    if (this.busy) return void (this.again = true);
    this.busy = true;
    try {
      await this.exchange(v);
      this.savedAt = Date.now();
      if (this.copy?.alive()) await this.exchange(this.copy).catch((e) => (this.copyMessage = say(e)));
      if (v === this.vault) this.go('connecte');
    } catch (e) {
      if (v === this.vault) this.go('erreur', say(e));
    }
    this.busy = false;
    if (this.again) {
      this.again = false;
      void this.sync();
    }
  }

  private async exchange(v: Vault): Promise<void> {
    const got = await v.pull();
    const theirs: Memory | null = got ? readMemory(got) : null;
    const mine = JSON.stringify(this.store.data);
    const all = theirs ? mergeMemory(this.store.data, theirs) : this.store.data;
    if (JSON.stringify(all) !== mine) {
      this.quiet = true;
      this.store.replace(all);
      this.quiet = false;
    }
    const out = v.fit(all);
    if (!theirs || JSON.stringify(out) !== JSON.stringify(theirs)) await v.push(out);
  }

  /** Un changement au garage : envoyé deux secondes après le dernier geste. */
  private later(): void {
    if (this.quiet || (this.state !== 'connecte' && this.state !== 'erreur') || !this.vault?.opened) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.vault?.alive()) void this.sync();
      else this.go('erreur', 'La connexion a expiré : clique pour la reprendre.');
    }, 2000);
  }

  /** De temps en temps : le dernier endroit bouge sans arrêt, il n'est envoyé que par paquets. */
  tick(): void {
    if (this.state === 'connecte' && this.vault?.alive() && this.store.data.spotAt > this.savedAt) void this.sync();
  }
}
