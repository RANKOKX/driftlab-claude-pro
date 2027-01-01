import type { Account } from './account';
import { Refusal, Registry } from './registry';
import { CAR, PING, PONG, echo, kindOf, read, signed, timeOf, write, type Snap } from './wire';

/** Joueurs dans un salon, hôte compris. */
export const MOST = 4;
/** Change dès que deux versions du jeu ne se comprendraient plus. */
const VERSION = 1;
/** Ces serveurs disent seulement à chacun sa propre adresse, vue d'Internet ; aucune donnée du jeu n'y passe. */
const ICE: RTCConfiguration = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' }] };
const BLOCKED = 'La connexion directe entre vous deux ne passe pas : l’un des réseaux la bloque (partage de connexion 4G ou 5G, école, entreprise). Essaie avec un autre réseau.';

/** Ce qu'un joueur montre de lui : son nom, et la fiche de sa voiture. */
export interface Card {
  name: string;
  car: unknown;
}
export interface Player extends Card {
  slot: number;
  /** Temps d'un aller-retour (ms) ; `NaN` tant qu'il n'est pas mesuré, et pour soi. */
  ping: number;
}
/** Messages sûrs, dans l'ordre. Les positions, elles, passent par un autre canal, où un message perdu est simplement oublié. */
type News =
  | { t: 'bonjour'; version: number; card: Card }
  | { t: 'bienvenue'; slot: number; players: (Card & { slot: number })[]; world: unknown }
  | { t: 'refus'; why: string }
  | { t: 'joueur'; slot: number; card: Card }
  | { t: 'parti'; slot: number }
  | { t: 'monde'; world: unknown }
  | { t: 'temps'; pings: [slot: number, ms: number][] }
  | { t: 'fin' };

/** Ce que le jeu veut savoir du salon. */
export interface Ears {
  /** Une voiture a bougé. @param delay temps que met un message pour venir de là (ms). */
  car: (slot: number, s: Snap, delay: number) => void;
  /** Un joueur arrive, ou change de voiture. */
  card: (slot: number, card: Card) => void;
  gone: (slot: number, name: string) => void;
  /** L'hôte a changé l'heure ou le temps qu'il fait. */
  world: (w: unknown) => void;
  /** Le salon n'existe plus pour nous. */
  end: (why: string) => void;
  /** La liste des joueurs, ou leurs temps de réponse, ont changé. */
  changed: () => void;
}

const wait = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
const clean = (c: unknown): Card => {
  const q = (typeof c === 'object' && c !== null ? c : {}) as Partial<Card>;
  return { name: (typeof q.name === 'string' ? q.name : '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24) || 'Joueur', car: q.car };
};

/** Liaison directe avec un autre navigateur : un canal rapide, un canal sûr. */
class Line {
  slot = -1;
  ping = NaN;
  /** Temps que met un message pour venir (ms) : la moitié du plus rapide des allers-retours récents. */
  delay = 25;
  readonly pc = new RTCPeerConnection(ICE);
  private readonly fast = this.pc.createDataChannel('position', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
  private readonly sure = this.pc.createDataChannel('messages', { negotiated: true, id: 1 });
  private readonly trips: number[] = [];
  private heard = performance.now();
  private timer = 0;
  private dead = false;
  /** Les deux canaux se sont ouverts. */
  private linked = false;
  onFast: (b: ArrayBuffer) => void = () => undefined;
  onNews: (n: News) => void = () => undefined;
  onDown: () => void = () => undefined;

  constructor() {
    this.fast.binaryType = 'arraybuffer';
    this.fast.onmessage = (e) => this.take(e.data as ArrayBuffer);
    this.sure.onmessage = (e) => {
      this.heard = performance.now();
      if (typeof e.data !== 'string' || e.data.length > 200_000) return;
      try {
        this.onNews(JSON.parse(e.data) as News);
      } catch {
        // message abîmé : on l'ignore
      }
    };
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') this.down();
    };
    this.fast.onclose = this.sure.onclose = () => {
      if (this.linked) this.down();
    };
    this.timer = window.setInterval(() => this.beat(), 500);
  }

  private take(b: ArrayBuffer): void {
    this.heard = performance.now();
    if (!(b instanceof ArrayBuffer)) return;
    const kind = kindOf(b);
    if (kind === CAR) return this.onFast(b);
    if (kind === PING) return this.send(echo(PONG, timeOf(b)));
    if (kind !== PONG) return;
    const trip = performance.now() - timeOf(b);
    if (!(trip >= 0 && trip < 5000)) return;
    this.trips.push(trip);
    if (this.trips.length > 16) this.trips.shift();
    const order = [...this.trips].sort((a, c) => a - c);
    this.ping = order[order.length >> 1];
    this.delay = order[0] / 2;
  }
  private beat(): void {
    this.send(echo(PING, performance.now()));
    // ni position, ni réponse depuis un bon moment : l'autre a fermé la page ou perdu le réseau
    if (this.linked && performance.now() - this.heard > 9000) this.down();
  }
  /** Envoi rapide. Si les précédents attendent encore de partir, celui-ci est oublié : mieux vaut une position de moins qu'une position en retard. */
  send(b: ArrayBuffer): void {
    if (this.fast.readyState === 'open' && this.fast.bufferedAmount < 1500) this.fast.send(b);
  }
  tell(n: News): void {
    if (this.sure.readyState === 'open') this.sure.send(JSON.stringify(n));
  }

  /** Attend que les deux canaux soient ouverts. */
  async open(ms: number): Promise<boolean> {
    for (const end = performance.now() + ms; performance.now() < end && !this.dead; await wait(40)) if (this.fast.readyState === 'open' && this.sure.readyState === 'open') return (this.linked = true);
    return false;
  }
  /** Ma moitié de la présentation, une fois connues toutes les adresses où me joindre. */
  async describe(offer: string | null): Promise<string> {
    const { pc } = this;
    if (offer) await pc.setRemoteDescription(JSON.parse(offer) as RTCSessionDescriptionInit);
    await pc.setLocalDescription(offer ? await pc.createAnswer() : await pc.createOffer());
    const t0 = performance.now();
    let found = 0;
    pc.onicecandidate = (e) => {
      if (e.candidate?.type === 'srflx') found ||= performance.now();
    };
    while (pc.iceGatheringState !== 'complete' && performance.now() - t0 < 3500 && !(found && performance.now() - found > 500)) await wait(50);
    return JSON.stringify(pc.localDescription);
  }
  async accept(answer: string): Promise<void> {
    await this.pc.setRemoteDescription(JSON.parse(answer) as RTCSessionDescriptionInit);
  }

  private down(): void {
    if (this.dead) return;
    this.close();
    this.onDown();
  }
  close(): void {
    this.dead = true;
    window.clearInterval(this.timer);
    this.pc.onconnectionstatechange = null;
    this.pc.close();
  }
}

/**
 * Salon. Celui qui le crée l'héberge : les autres se connectent à lui, directement de navigateur à navigateur, et il fait suivre à chacun les positions des
 * autres. La base du jeu ne sert qu'à se trouver, avec le code à six chiffres.
 */
export class Room {
  readonly players = new Map<number, Player>();
  slot = 0;
  private readonly lines = new Map<number, Line>();
  private closed = false;
  private world: unknown = null;
  private readonly handled = new Set<string>();
  private busyAt = performance.now();

  private constructor(readonly code: string, readonly hosting: boolean, private readonly desk: Registry, private me: Card, private readonly ears: Ears) {
    window.addEventListener('pagehide', this.leave);
  }
  /** La page se ferme : les autres l'apprennent tout de suite, et le code se libère. */
  private readonly leave = (): void => this.close(true);

  // ---------------------------------------------------------------- créer, rejoindre

  /** @param world heure et météo de l'hôte, données à ceux qui arrivent. */
  static async host(account: Account, me: Card, world: unknown, ears: Ears, desk = new Registry(account)): Promise<Room> {
    const roll = (): string => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    for (let i = 0; ; i++) {
      const code = roll();
      try {
        await desk.write(`salons/${code}`, { hote: account.uid, nom: clean(me).name, version: VERSION, vu: new Date() }, true);
      } catch (err) {
        // déjà pris : un autre code. Les règles de la base refusent d'écrire sur le salon d'un autre avant même de dire qu'il existe
        if (err instanceof Refusal && err.why !== 'reseau' && i < 2) continue;
        throw err;
      }
      const r = new Room(code, true, desk, clean(me), ears);
      r.world = world;
      r.players.set(0, { ...r.me, slot: 0, ping: NaN });
      void r.welcome();
      return r;
    }
  }

  static async join(account: Account, code: string, me: Card, ears: Ears, desk = new Registry(account), told: (text: string) => void = () => undefined): Promise<Room> {
    const found = await desk.read(`salons/${code}`);
    if (!found) throw new Error('Aucun salon avec ce code. Vérifie les six chiffres avec ton ami.');
    const { sheet, age } = found;
    if (sheet.hote === account.uid) throw new Error('Ce salon est le tien : ton ami doit s’y connecter avec un autre compte Google.');
    if (age > 200_000) throw new Error('Ce salon est fermé. Demande un nouveau code à ton ami.');
    if (Number(sheet.version) !== VERSION) throw new Error('Vous n’avez pas la même version du jeu : rechargez la page tous les deux.');
    told(`Salon de ${clean({ name: sheet.nom }).name} trouvé, connexion… Si le navigateur demande l’accès au réseau local, accepte.`);
    const line = new Line();
    const note = `salons/${code}/invites/${account.uid}`;
    try {
      const mark = crypto.randomUUID();
      await desk.write(note, { nom: clean(me).name, offre: await line.describe(null), essai: mark, reponse: '', pour: '' });
      let answer = '';
      const t0 = performance.now();
      for (let warned = false; !answer; await wait(700)) {
        const since = performance.now() - t0;
        // page de l'hôte cachée : son navigateur ne la réveille plus qu'une fois par minute
        if (since > 75_000) throw new Error('L’hôte ne répond pas. Son jeu doit rester ouvert et affiché.');
        if (since > 12_000 && !warned) (warned = true), told('L’hôte n’a pas encore répondu : demande-lui d’afficher son jeu…');
        const q = await desk.read(note);
        if (q?.sheet.pour === mark) answer = q.sheet.reponse;
      }
      if (!answer.startsWith('{')) throw new Error(answer);
      await line.accept(answer);
      if (!(await line.open(30_000))) throw new Error(BLOCKED);
    } catch (err) {
      line.close();
      void desk.remove([note]).catch(() => undefined);
      throw err;
    }
    void desk.remove([note]).catch(() => undefined);
    const r = new Room(code, false, desk, clean(me), ears);
    return new Promise((ok, no) => {
      const late = window.setTimeout(() => (r.close(), no(new Error('L’hôte ne répond pas.'))), 9000);
      line.onNews = (n) => {
        if (n.t === 'refus') {
          window.clearTimeout(late);
          r.close();
          return no(new Error(n.why));
        }
        if (n.t !== 'bienvenue') return;
        window.clearTimeout(late);
        r.slot = line.slot = n.slot;
        r.world = n.world;
        r.lines.set(0, line);
        r.players.set(n.slot, { ...r.me, slot: n.slot, ping: NaN });
        line.onNews = (m) => r.hear(0, m);
        line.onFast = (b) => r.car(b, line);
        line.onDown = () => r.end('La connexion avec l’hôte est perdue.');
        for (const p of n.players) r.seat(p.slot, p);
        ok(r);
        ears.world(n.world);
        ears.changed();
      };
      line.tell({ t: 'bonjour', version: VERSION, card: r.me });
    });
  }

  // ---------------------------------------------------------------- hôte

  /** Guette les demandes, tant que le salon est ouvert : souvent au début et après chaque arrivée, moins ensuite. */
  private async welcome(): Promise<void> {
    const path = `salons/${this.code}`;
    let seen = performance.now();
    while (!this.closed) {
      try {
        for (const { id, sheet } of await this.desk.list(path, 'invites')) {
          if (!sheet.essai || this.handled.has(sheet.essai) || sheet.pour === sheet.essai) continue;
          this.handled.add(sheet.essai);
          this.busyAt = performance.now();
          void this.answer(`${path}/invites/${id}`, sheet).catch(() => undefined);
        }
        if (performance.now() - seen > 60_000) {
          seen = performance.now();
          await this.desk.write(path, { vu: new Date() });
        }
      } catch {
        // réseau coupé un instant : on réessaie
      }
      // chaque regard compte dans ce que Firebase offre par jour : vite quand on vient de donner le code, calmement ensuite
      await wait(performance.now() - this.busyAt < 150_000 ? 1500 : 6000);
    }
  }
  private async answer(note: string, sheet: Record<string, string>): Promise<void> {
    const reply = (text: string): Promise<void> => this.desk.write(note, { reponse: text, pour: sheet.essai });
    const slot = [1, 2, 3].slice(0, MOST - 1).find((s) => !this.lines.has(s));
    if (slot === undefined) return reply('Le salon est complet.');
    const line = new Line();
    line.slot = slot;
    // la place est prise dès maintenant : deux arrivées ensemble n'auront pas la même
    this.lines.set(slot, line);
    const drop = (): void => {
      if (this.lines.get(slot) === line) this.lines.delete(slot);
      line.close();
    };
    // à l'écoute avant même que la liaison s'ouvre : son premier message peut suivre de très près
    line.onFast = (b) => this.car(signed(b, slot), line);
    line.onDown = () => this.left(slot);
    line.onNews = (n) => this.hear(slot, n);
    try {
      await reply(await line.describe(sheet.offre));
      if (!(await line.open(35_000))) drop();
    } catch (err) {
      drop();
      throw err;
    }
  }
  private left(slot: number): void {
    const p = this.players.get(slot);
    this.lines.get(slot)?.close();
    this.lines.delete(slot);
    if (!this.players.delete(slot)) return;
    this.spread({ t: 'parti', slot }, slot);
    this.ears.gone(slot, p?.name ?? '');
    this.ears.changed();
  }
  private spread(n: News, but = -1): void {
    for (const [s, l] of this.lines) if (s !== but && this.players.has(s)) l.tell(n);
  }

  // ---------------------------------------------------------------- messages

  private hear(from: number, n: News): void {
    if (this.hosting) {
      const line = this.lines.get(from);
      if (!line) return;
      if (n.t === 'bonjour') {
        if (n.version !== VERSION) return line.tell({ t: 'refus', why: 'Vous n’avez pas la même version du jeu : rechargez la page tous les deux.' });
        const card = clean(n.card);
        const players = [...this.players.values()].map(({ slot, name, car }) => ({ slot, name, car }));
        this.seat(from, card);
        line.tell({ t: 'bienvenue', slot: from, players, world: this.world });
        this.spread({ t: 'joueur', slot: from, card }, from);
      } else if (n.t === 'joueur') {
        const card = clean(n.card);
        this.seat(from, card);
        this.spread({ t: 'joueur', slot: from, card }, from);
      } else if (n.t === 'fin') this.left(from);
      return;
    }
    if (n.t === 'joueur' && n.slot !== this.slot) this.seat(n.slot, clean(n.card));
    else if (n.t === 'monde') this.ears.world(n.world);
    else if (n.t === 'temps') {
      for (const [slot, ms] of Array.isArray(n.pings) ? n.pings : []) {
        const p = this.players.get(slot);
        if (p && slot && Number.isFinite(ms)) p.ping = ms;
      }
    } else if (n.t === 'fin') this.end('L’hôte a fermé le salon.');
    else if (n.t === 'parti') {
      const p = this.players.get(n.slot);
      if (this.players.delete(n.slot)) this.ears.gone(n.slot, p?.name ?? '');
      this.ears.changed();
    }
  }
  private seat(slot: number, card: Card): void {
    if (!Number.isInteger(slot) || slot < 0 || slot >= MOST || slot === this.slot) return;
    const c = clean(card);
    this.players.set(slot, { ...c, slot, ping: this.players.get(slot)?.ping ?? NaN });
    this.ears.card(slot, c);
    this.ears.changed();
  }
  private car(b: ArrayBuffer, line: Line): void {
    const q = read(b);
    if (!q || q.slot === this.slot || !this.players.has(q.slot)) return;
    // entre deux invités, le message passe par l'hôte : il met le temps des deux trajets
    const far = this.hosting || q.slot === 0 ? 0 : (this.players.get(q.slot)!.ping || 0) / 2;
    this.ears.car(q.slot, q.s, line.delay + far);
    if (this.hosting) for (const [s, l] of this.lines) if (s !== q.slot && this.players.has(s)) l.send(b);
  }

  // ---------------------------------------------------------------- à chaque image

  /** Ma voiture, maintenant. */
  send(s: Snap): void {
    if (this.closed) return;
    const b = write(s, this.slot);
    for (const [slot, l] of this.lines) if (!this.hosting || this.players.has(slot)) l.send(b);
  }
  /** Ma voiture a changé. */
  dress(car: unknown): void {
    this.me = { ...this.me, car };
    const own = this.players.get(this.slot);
    if (own) own.car = car;
    const n: News = { t: 'joueur', slot: this.slot, card: this.me };
    if (this.hosting) this.spread(n);
    else this.lines.get(0)?.tell(n);
  }
  /** Hôte : l'heure ou le temps a changé. */
  sky(world: unknown): void {
    this.world = world;
    if (this.hosting) this.spread({ t: 'monde', world });
  }
  /** Relève les temps de réponse ; l'hôte les donne à tous. À rappeler toutes les secondes ou deux. */
  measure(): void {
    for (const [slot, l] of this.lines) {
      const p = this.players.get(slot);
      if (p) p.ping = l.ping;
    }
    if (this.hosting) this.spread({ t: 'temps', pings: [...this.players.values()].filter((p) => p.slot && Number.isFinite(p.ping)).map((p) => [p.slot, Math.round(p.ping)]) });
  }

  private end(why: string): void {
    if (this.closed) return;
    this.close();
    this.ears.end(why);
  }
  /** @param last la page se ferme. */
  close(last = false): void {
    if (this.closed) return;
    this.closed = true;
    window.removeEventListener('pagehide', this.leave);
    for (const l of this.lines.values()) l.tell({ t: 'fin' });
    // le temps que le message parte
    const lines = [...this.lines.values()];
    this.lines.clear();
    if (last) lines.forEach((l) => l.close());
    else window.setTimeout(() => lines.forEach((l) => l.close()), 250);
    if (this.hosting) void this.desk.remove([`salons/${this.code}`], last).catch(() => undefined);
  }
}
