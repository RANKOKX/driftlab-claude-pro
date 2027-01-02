export type Kind = 'voiture' | 'camion' | 'passant' | 'deux-roues' | 'objet';

/** Ce qu'une des vues du radar montre à un instant : une boîte posée au sol. */
export interface Glimpse {
  /** Milieu, au ras du sol. */
  x: number;
  y: number;
  z: number;
  /** Son grand côté ; 0, 0 si cette vue ne le dit pas. */
  hx: number;
  hz: number;
  /** Demi-longueur, demi-largeur, hauteur (m). */
  l: number;
  w: number;
  h: number;
  kind: Kind;
}

/** Un objet suivi par le radar. */
export interface Thing extends Glimpse {
  readonly id: number;
  /** Vitesse (m/s). */
  vx: number;
  vz: number;
  /** Comment son cap change (rad/s, positif vers la droite), et son allure (m/s²). */
  turn: number;
  gain: number;
  /** Dernière et première fois qu'il a été vu (s), et combien de fois. */
  at: number;
  since: number;
  n: number;
  /** Il a déjà roulé sous les yeux du radar : en circulation, et non garé. */
  moved: boolean;
  /** Depuis quand il ne bouge plus (s). */
  still: number;
  /** Dernière fois que le radar l'a vu de ses yeux, et non lu dans la liste du jeu (s). */
  eyes: number;
}
/** Rang de la liste du jeu parmi les vues. */
const LIST = 2;
/** Où chaque vue l'a montré la dernière fois : sa vitesse se mesure dans une même vue, car deux vues ne placent pas son milieu au même centimètre. */
type Trail = ({ x: number; z: number; hx: number; hz: number; l: number; w: number; at: number } | undefined)[];

/** Taille d'un objet, et donc ce qu'il est sans doute. */
export function kindOf(l: number, w: number, h: number): Kind {
  if (l > 1.45 && l < 2.95 && w > 0.62 && w < 1.3 && h > 0.45 && h < 2.7) return 'voiture';
  if (l >= 2.95 && l < 9 && w > 0.75 && w < 1.7 && h > 1.2 && h < 4.6) return 'camion';
  if (l < 0.55 && w < 0.55 && h > 1.2 && h < 2.2) return 'passant';
  if (l > 0.65 && l < 1.4 && w < 0.5 && h > 0.7 && h < 2.1) return 'deux-roues';
  return 'objet';
}
export const speedOf = (t: Thing): number => Math.hypot(t.vx, t.vz);

/**
 * Suit chaque objet d'un regard au suivant. Il le reconnaît à sa place, à sa taille et à l'endroit où il devait être, jamais à un rang dans une liste : la
 * ville range ses voitures dans un ordre qui change sans cesse, et prête ses corps physiques tantôt à l'une, tantôt à l'autre.
 */
export class Tracks {
  readonly all = new Map<number, Thing>();
  private readonly trails = new WeakMap<Thing, Trail>();
  private next = 1;
  private last = -1;

  clear(): void {
    this.all.clear();
  }

  /** @param now heure (s). @param views ce que montre chaque vue, de la plus sûre à la moins sûre. */
  scan(now: number, views: readonly (readonly Glimpse[])[]): void {
    const dt = this.last < 0 ? 0 : now - this.last;
    this.last = now;
    // où chacun devrait être maintenant
    for (const t of this.all.values()) {
      if (!t.vx && !t.vz) continue;
      const a = t.turn * dt;
      [t.vx, t.vz] = [t.vx * Math.cos(a) - t.vz * Math.sin(a), t.vx * Math.sin(a) + t.vz * Math.cos(a)];
      t.x += t.vx * dt;
      t.z += t.vz * dt;
    }
    const taken = new Set<Thing>();
    views.forEach((list, view) => this.pair(now, list, view, taken));
    for (const t of this.all.values()) {
      const gone = now - t.at;
      // hors de vue, il roule toujours : on le suppose un moment sur sa lancée
      const keep = speedOf(t) > 0.6 ? (t.n > 5 ? 1.5 : 0.3) : t.moved ? 3 : 5;
      if (gone > keep) this.all.delete(t.id);
      else if (gone > 0.3 && t.turn) t.turn *= 0.8;
    }
    this.merge();
  }

  private pair(now: number, list: readonly Glimpse[], view: number, taken: Set<Thing>): void {
    if (!list.length) return;
    const pairs: [cost: number, i: number, t: Thing][] = [];
    for (const t of this.all.values()) {
      const gap = now - t.at;
      const seen = taken.has(t);
      // déjà vu par une autre vue : le même objet, à un rien près. Nouveau venu : sa vitesse n'est pas encore connue
      const gate = seen ? 0.7 + 0.45 * t.l : t.n < 3 ? 1 + 34 * Math.min(gap, 0.25) : 1.3 + 4 * Math.min(gap, 1.5);
      const { x, z } = t;
      for (let i = 0; i < list.length; i++) {
        const g = list[i];
        const dx = g.x - x;
        if (dx > gate || dx < -gate) continue;
        const dz = g.z - z;
        if (dz > gate || dz < -gate || Math.abs(g.y - t.y) > 2.5) continue;
        const d = Math.hypot(dx, dz);
        if (d > gate) continue;
        const skew = (g.hx || g.hz) && t.n > 1 ? 1 - Math.abs(g.hx * t.hx + g.hz * t.hz) : 0;
        const size = Math.abs(g.l - t.l) + Math.abs(g.w - t.w);
        if (size > 2.5 && !seen) continue;
        pairs.push([d + 2 * skew + 0.5 * size, i, t]);
      }
    }
    pairs.sort((a, b) => a[0] - b[0]);
    const used = new Uint8Array(list.length);
    const mine = new Set<Thing>();
    for (const [, i, t] of pairs) {
      if (used[i] || mine.has(t)) continue;
      used[i] = 1;
      mine.add(t);
      this.learn(now, t, list[i], view, taken.has(t));
      taken.add(t);
    }
    list.forEach((g, i) => {
      if (used[i]) return;
      // une autre pièce d'un objet déjà vu, ou un nouveau venu
      for (const t of taken) if (Math.hypot(g.x - t.x, g.z - t.z) < 0.5 + 0.45 * Math.max(t.l, g.l)) return;
      const t: Thing = { ...g, hx: g.hx || (g.hz ? 0 : 1), id: this.next++, vx: 0, vz: 0, turn: 0, gain: 0, at: now, since: now, n: 1, moved: false, still: now, eyes: view < LIST ? now : -1 };
      const trail: Trail = [];
      trail[view] = { x: g.x, z: g.z, hx: g.hx, hz: g.hz, l: g.l, w: g.w, at: now };
      this.trails.set(t, trail);
      this.all.set(t.id, t);
      taken.add(t);
    });
  }

  /** @param again une vue plus sûre l'a déjà montré à cet instant : celle-ci ne fait que compléter. */
  private learn(now: number, t: Thing, g: Glimpse, view: number, again: boolean): void {
    const trail = this.trails.get(t)!;
    const was = trail[view];
    // garée, et toujours au même endroit : rien à apprendre. C'est le cas de presque tout ce que l'on voit en ville
    if (was && t.n > 6 && !t.vx && !t.vz && was.x === g.x && was.z === g.z && was.l === g.l && was.hx === g.hx && now - was.at < 0.7) {
      was.at = t.at = now;
      if (view < LIST) t.eyes = now;
      if (!again) t.n++;
      return;
    }
    trail[view] = { x: g.x, z: g.z, hx: g.hx, hz: g.hz, l: g.l, w: g.w, at: now };
    // sa taille : la plus grande de celles que l'on voit, car un corps physique est souvent plus court que l'autobus qu'il porte. La liste, elle, ne la sait pas
    const seen = trail.filter((q, i) => q && now - q.at < 1 && (i < LIST || !t.eyes || t.eyes < 0));
    if (seen.length) (t.l = Math.max(...seen.map((q) => q!.l))), (t.w = Math.max(...seen.map((q) => q!.w)));
    if (again) return;
    const gap = was ? now - was.at : 0;
    const u = speedOf(t);
    Object.assign(t, { x: g.x, y: g.y, z: g.z, h: g.h });
    if (g.kind !== 'objet' || t.kind === 'objet') t.kind = g.kind;
    t.at = now;
    if (view < LIST) t.eyes = now;
    t.n++;
    let [ux, uz] = [NaN, NaN];
    if (was && gap > 0.015 && gap < 0.7) {
      [ux, uz] = [(g.x - was.x) / gap, (g.z - was.z) / gap];
      if (Math.hypot(ux, uz) > 62) [ux, uz] = [0, 0];
      const k = t.n < 4 ? 1 : 0.55;
      t.vx += (ux - t.vx) * k;
      t.vz += (uz - t.vz) * k;
      if (Math.hypot(t.vx, t.vz) < 0.22) t.vx = t.vz = 0;
      const now2 = speedOf(t);
      t.gain += (Math.max(-9, Math.min(5, (now2 - u) / gap)) - t.gain) * (t.n < 5 ? 0 : 0.3);
    }
    const v = speedOf(t);
    if (g.hx || g.hz) {
      // une boîte ne dit pas où est son capot : c'est le côté vers où elle roule, sinon celui d'avant
      const ref = v > 0.5 ? g.hx * t.vx + g.hz * t.vz : g.hx * t.hx + g.hz * t.hz;
      const s = ref < 0 ? -1 : 1;
      const [hx, hz] = [g.hx * s, g.hz * s];
      if (was && (was.hx || was.hz) && gap > 0.015 && gap < 0.7) {
        const a = Math.atan2(was.hx * g.hz - was.hz * g.hx, was.hx * g.hx + was.hz * g.hz);
        const rate = (Math.abs(a) > Math.PI / 2 ? a - Math.sign(a) * Math.PI : a) / gap;
        t.turn += ((v > 0.4 && Math.abs(rate) < 2.5 ? rate : 0) - t.turn) * 0.4;
      }
      (t.hx = hx), (t.hz = hz);
    } else if (v > 0.8) {
      const [hx, hz] = [t.vx / v, t.vz / v];
      const a = Math.atan2(t.hx * hz - t.hz * hx, t.hx * hx + t.hz * hz);
      if (gap > 0.015 && t.n > 4 && Math.abs(a) < 0.5) t.turn += (a / gap - t.turn) * 0.25;
      (t.hx = hx), (t.hz = hz);
    } else t.turn *= 0.7;
    if (v > 1 && t.n > 3) t.moved = true;
    if (v > 0.3) t.still = now;
  }

  /** Deux pistes pour un seul objet : la plus ancienne reste. */
  private merge(): void {
    // rangés d'ouest en est : chacun ne se compare qu'à ses voisins
    const list = [...this.all.values()].sort((a, b) => a.x - b.x);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const dx = b.x - a.x;
        if (dx > 0.35 + 0.4 * a.l) break;
        const near = 0.35 + 0.4 * Math.min(a.l, b.l);
        const dz = b.z - a.z;
        if (dx > near || dz > near || dz < -near || Math.abs(a.y - b.y) > 1.5 || Math.hypot(dx, dz) > near) continue;
        const gone = a.at < b.at || (a.at === b.at && a.n < b.n) ? a : b;
        this.all.delete(gone.id);
        if (gone === a) break;
      }
    }
  }
}
