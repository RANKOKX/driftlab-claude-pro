import { accountOf } from './account';
import type { Double } from './double';
import { Room, type Card, type Player } from './room';
import type { Snap } from './wire';

/** Heure et météo, les mêmes pour tous : celles de l'hôte. */
export interface Sky {
  hour: string;
  weather: string;
}
/** Ce que la partie demande au jeu. */
export interface Game {
  /** Module de la connexion Google. */
  cloud: object;
  /** Fiche de la voiture du joueur, telle qu'on la voit. */
  car: () => unknown;
  sky: () => Sky;
  /** L'hôte change le ciel ; `null` : chacun retrouve le sien. */
  setSky: (s: Sky | null) => void;
  /** Fabrique la voiture d'un autre joueur et la pose dans la ville. */
  build: (car: unknown, slot: number) => Promise<Double>;
  say: (text: string, ms: number) => void;
  /** La partie commence, finit, ou un joueur arrive ou part. */
  changed: () => void;
}
/** Un autre joueur : sa fiche, et sa voiture une fois fabriquée. */
export interface Mate extends Player {
  double: Double | null;
}

/**
 * Partie à plusieurs, sur PC General seulement. Tient le salon, fabrique la voiture de chacun, et donne la mienne aux autres à chaque image.
 */
export class Party {
  room: Room | null = null;
  /** Ce qui se passe, pour le menu ; vide quand il n'y a rien à dire. */
  status = '';
  /** La dernière tentative a échoué. */
  trouble = '';
  busy = false;
  readonly doubles = new Map<number, Double>();
  private readonly cars = new Map<number, string>();
  private queue: Promise<void> = Promise.resolve();
  private mine = '';
  private sky = '';
  private since = 0;
  private jump = 0;
  private was: { q: Snap['q']; t: number } | null = null;
  /** Ma dernière position envoyée, et quand. */
  private shown: Snap | null = null;
  private sentAt = 0;
  private clock = 0;

  constructor(private readonly game: Game) {
    // page cachée : plus d'images, donc plus de positions. Ma voiture reste quand même là chez les autres, à l'arrêt
    window.setInterval(() => {
      const now = performance.now();
      if (this.room && this.shown && now - this.sentAt > 900) this.room.send({ ...this.shown, t: now, age: 0, v: [0, 0, 0], w: [0, 0, 0], spin: [0, 0, 0, 0], gas: 0, rpm: Math.min(900, this.shown.rpm) });
    }, 1000);
  }

  /**
   * Heure de l'image, sans ses tremblements. Une position datée à deux millisecondes près, c'est six centimètres à 110 km/h : la voiture semblerait vibrer
   * chez les autres. On compte donc le temps que le jeu a vraiment simulé, ramené doucement sur l'heure de l'ordinateur.
   * @param now heure de l'image (ms). @param dt temps simulé (s).
   */
  tick(now: number, dt: number): number {
    const next = this.clock + 1000 * dt;
    this.clock = Math.abs(now - next) > 40 ? now : next + (now - next) * 0.05;
    return this.clock;
  }

  get active(): boolean {
    return !!this.room;
  }
  /** Positions reçues de chacun, par seconde. */
  private readonly rate = new Map<number, { n: number; was: number }>();
  /** Ligne du relevé « Mesurer ce qui bloque ». */
  get report(): string {
    if (!this.room) return this.trouble ? `aucun salon ; dernier essai : ${this.trouble}` : 'aucun salon';
    const each = this.mates.map((m) => `${m.name} : réponse en ${Number.isFinite(m.ping) ? Math.round(m.ping) : '?'} ms, ${this.rate.get(m.slot)?.was ?? 0} positions par seconde${!m.double ? ', voiture en préparation' : m.double.distant ? '' : ', sans version de loin'}`);
    return [this.room.hosting ? 'hôte' : 'invité', ...each].join(' ; ');
  }
  get mates(): Mate[] {
    return [...(this.room?.players.values() ?? [])].filter((p) => p.slot !== this.room!.slot).map((p) => ({ ...p, double: this.doubles.get(p.slot) ?? null }));
  }

  private async account(): Promise<NonNullable<Awaited<ReturnType<typeof accountOf>>>> {
    const who = await accountOf(this.game.cloud);
    if (!who) throw new Error('Le multijoueur passe par Firebase, et ta connexion Google n’y est pas reliée (voir « Connexion Google et sauvegarde » dans le mode d’emploi).');
    return who;
  }
  private async enter(make: (me: Card, account: Awaited<ReturnType<Party['account']>>) => Promise<Room>): Promise<void> {
    if (this.busy || this.room) return;
    this.busy = true;
    this.trouble = '';
    this.game.changed();
    try {
      const account = await this.account();
      const car = this.game.car();
      this.mine = JSON.stringify(car);
      const room = (this.room = await make({ name: account.name.split(' ')[0] || 'Joueur', car }, account));
      this.status = '';
      // ceux qui étaient là avant moi
      for (const p of room.players.values()) if (p.slot !== room.slot) this.ears.card(p.slot, p);
    } catch (err) {
      this.trouble = err instanceof Error ? err.message : String(err);
      this.status = '';
    } finally {
      this.busy = false;
      this.game.changed();
    }
  }
  host(): Promise<void> {
    this.status = 'Création du salon…';
    return this.enter((me, account) => {
      const sky = this.game.sky();
      this.sky = JSON.stringify(sky);
      return Room.host(account, me, sky, this.ears);
    });
  }
  join(code: string): Promise<void> {
    this.status = 'Recherche du salon…';
    return this.enter((me, account) =>
      Room.join(account, code, me, this.ears, undefined, (text) => {
        this.status = text;
        this.game.changed();
      }),
    );
  }
  leave(): void {
    this.room?.close();
    this.over();
  }
  private over(): void {
    this.room = null;
    this.shown = null;
    for (const d of this.doubles.values()) d.dispose();
    this.doubles.clear();
    this.cars.clear();
    this.game.setSky(null);
    this.game.changed();
  }

  private readonly ears = {
    car: (slot: number, s: Snap, delay: number): void => {
      const r = this.rate.get(slot);
      if (r) r.n++;
      else this.rate.set(slot, { n: 1, was: 0 });
      const d = this.doubles.get(slot);
      if (!d) return;
      d.motion.delay = delay;
      d.motion.push(s, performance.now());
    },
    card: (slot: number, card: Card): void => {
      if (!this.room) return; // le salon s'ouvre : repris dès qu'il est prêt
      const key = JSON.stringify(card.car ?? null);
      if (this.cars.get(slot) === key) return;
      const fresh = !this.cars.has(slot);
      this.cars.set(slot, key);
      if (fresh) this.game.say(`${card.name} est dans la partie.`, 3200);
      // une voiture à la fois, et seulement la dernière demandée
      this.queue = this.queue.then(async () => {
        if (!this.room?.players.has(slot) || this.cars.get(slot) !== key) return;
        const d = await this.game.build(card.car, slot);
        if (!this.room?.players.has(slot) || this.cars.get(slot) !== key) return d.dispose();
        this.doubles.get(slot)?.dispose();
        this.doubles.set(slot, d);
        this.game.changed();
      }).catch((err: unknown) => this.game.say(`La voiture de ${card.name} n’a pas pu être fabriquée : ${err instanceof Error ? err.message : String(err)}`, 5000));
    },
    gone: (slot: number, name: string): void => {
      this.doubles.get(slot)?.dispose();
      this.doubles.delete(slot);
      this.cars.delete(slot);
      this.game.say(`${name || 'Un joueur'} a quitté la partie.`, 3200);
    },
    world: (w: unknown): void => {
      const s = w as Partial<Sky> | null;
      if (!this.room?.hosting && typeof s?.hour === 'string' && typeof s.weather === 'string') this.game.setSky({ hour: s.hour, weather: s.weather });
    },
    end: (why: string): void => {
      this.over();
      this.trouble = why;
      this.game.say(why, 5000);
      this.game.changed();
    },
    changed: (): void => this.game.changed(),
  };

  /** Ma voiture a été posée ailleurs d'un coup : chez les autres aussi, sans glisser. */
  teleported(): void {
    this.jump = (this.jump + 1) & 255;
    this.was = null;
    for (const d of this.doubles.values()) d.soft = true;
  }

  /** Temps (ms) à laisser entre deux envois, d'après l'ami le plus proche. */
  private get pause(): number {
    let near = Infinity;
    for (const d of this.doubles.values()) if (d.here && this.shown) near = Math.min(near, Math.hypot(d.pos.x - this.shown.x, d.pos.z - this.shown.z));
    return near < 120 ? 11 : near < 300 ? 22 : 40;
  }

  /** À chaque image : ma voiture part vers les autres. @param s le reste est rempli ici. @param now heure de cette place (voir `tick`). */
  send(s: Omit<Snap, 't' | 'age' | 'w' | 'jump'>, now: number): void {
    const { room } = this;
    if (!room) return;
    // rotation, mesurée d'une image à l'autre
    const w: Snap['w'] = [0, 0, 0];
    const dt = this.was ? (now - this.was.t) / 1000 : 0;
    if (this.was && dt > 0.004 && dt < 0.25) {
      const [a, b] = [this.was.q, s.q];
      const k = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -2 : 2;
      // b × a⁻¹
      w[0] = ((-b[3] * a[0] + b[0] * a[3] - b[1] * a[2] + b[2] * a[1]) * k) / dt;
      w[1] = ((-b[3] * a[1] + b[0] * a[2] + b[1] * a[3] - b[2] * a[0]) * k) / dt;
      w[2] = ((-b[3] * a[2] - b[0] * a[1] + b[1] * a[0] + b[2] * a[3]) * k) / dt;
    }
    if (!this.was || dt > 0.004) this.was = { q: [...s.q], t: now };
    // un ami loin d'ici n'a pas besoin de soixante messages par seconde : le chemin entre deux se devine au centimètre près
    const at = performance.now();
    if (at - this.sentAt < this.pause && this.shown?.jump === this.jump && this.shown.away === s.away) return;
    this.sentAt = at;
    room.send((this.shown = { ...s, t: now, age: this.sentAt - now, w, jump: this.jump }));
    if (now - this.since < 1500) return;
    // ce qui change rarement : temps de réponse, ma voiture repeinte, le ciel de l'hôte
    for (const r of this.rate.values()) (r.was = Math.round((1000 * r.n) / (now - this.since))), (r.n = 0);
    this.since = now;
    room.measure();
    const car = this.game.car();
    const key = JSON.stringify(car);
    if (key !== this.mine) (this.mine = key), room.dress(car);
    if (room.hosting) {
      const sky = this.game.sky();
      const now2 = JSON.stringify(sky);
      if (now2 !== this.sky) (this.sky = now2), room.sky(sky);
    }
    this.game.changed();
  }
}
