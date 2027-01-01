/** Rectangle, en parts de la page (de 0 à 1) depuis le coin en haut à gauche. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Side = 'haut' | 'bas' | 'gauche' | 'droite';
/** Rangée d'onglets des pages du jeu : le bord qu'elle occupe, sa part de la page, et la place de chaque onglet. */
export interface Strip {
  side: Side;
  /** Épaisseur, en part de la hauteur (en haut, en bas) ou de la largeur (sur un côté). */
  size: number;
  /** Onglets, dans l'ordre ; `id` vide pour ceux dont la page n'a pas été vue. */
  cells: { id: string; box: Box }[];
}
/** Une page du jeu, dessinée en tout petit (rouge, vert, bleu, opacité). */
export interface Shot {
  id: string;
  data: ArrayLike<number>;
}

const NEAR = 42;

/**
 * Où sont les onglets ? Les pages de l'écran appartiennent au jeu, qui ne dit pas comment elles sont faites. Mais d'une page à l'autre tout change, sauf la
 * rangée d'onglets, où seul celui de la page ouverte s'allume. En comparant les pages en tout petit, on trouve donc cette rangée, quels que soient sa place
 * et son dessin. @returns `null` si rien n'y ressemble : la page est alors montrée telle quelle.
 */
export function findStrip(shots: readonly Shot[], nx: number, ny: number, strict = false): Strip | null {
  const n = shots.length;
  if (n < 3) return null;
  // pour chaque point : 0 si toutes les pages y sont pareilles, 1 + rang de la seule qui diffère, 255 si plusieurs diffèrent
  const odd = new Uint8Array(nx * ny);
  const same = (a: number, b: number, k: number): boolean => {
    const [p, q] = [shots[a].data, shots[b].data];
    return Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]) < NEAR;
  };
  for (let i = 0; i < nx * ny; i++) {
    let [most, by] = [0, 0];
    for (let a = 0; a < n && most < n - 1; a++) {
      let c = 0;
      for (let b = 0; b < n; b++) if (same(a, b, 4 * i)) c++;
      if (c > most) (most = c), (by = a);
    }
    if (most === n) continue;
    odd[i] = 255;
    if (most === n - 1) for (let b = 0; b < n; b++) if (!same(by, b, 4 * i)) odd[i] = b + 1;
  }
  let best: { side: Side; depth: number; spans: { p: number; lo: number; hi: number }[]; ink: number } | null = null;
  for (const side of ['bas', 'gauche', 'haut', 'droite'] as const) {
    const flat = side === 'haut' || side === 'bas';
    const [deep, long] = flat ? [ny, nx] : [nx, ny];
    const at = (d: number, l: number): number => {
      const e = side === 'haut' || side === 'gauche' ? d : deep - 1 - d;
      return odd[flat ? e * nx + l : l * nx + e];
    };
    const lo = new Array<number>(n).fill(Infinity);
    const hi = new Array<number>(n).fill(-Infinity);
    const ink = new Array<number>(n).fill(0);
    type Span = { p: number; lo: number; hi: number };
    let [bad, end, sum] = [0, 0, 0];
    let spans: Span[] = [];
    for (let d = 0; d < 0.36 * deep; d++) {
      const row = new Set<number>();
      for (let l = 0; l < long; l++) {
        const o = at(d, l);
        if (!o) continue;
        if (o === 255) bad++;
        else row.add(o - 1), (lo[o - 1] = Math.min(lo[o - 1], l)), (hi[o - 1] = Math.max(hi[o - 1], l)), ink[o - 1]++;
      }
      if (bad > 2 + 0.002 * long * (d + 1)) break;
      if (!row.size) {
        // la marge qui suit juste les onglets va avec eux
        if (spans.length && end === d) end = d + 1;
        continue;
      }
      const now: Span[] = lo.map((q, p) => ({ p, lo: q, hi: hi[p] })).filter((q) => ink[q.p] > 2).sort((q, r) => q.lo + q.hi - r.lo - r.hi);
      // chacun chez soi : deux onglets ne se recouvrent pas. Au-delà, ce n'est plus la rangée, mais le contenu des pages
      if (now.some((q, i) => i > 0 && q.lo < now[i - 1].hi - 1)) break;
      // presque tous les onglets changent sur la même ligne ; une page seule, c'est aussi du contenu
      if (now.length < Math.max(3, n - 1) || row.size < Math.max(3, 0.6 * now.length)) continue;
      (spans = now), (end = d + 1), (sum = ink.reduce((q, r) => q + r, 0));
    }
    if (spans.length < Math.max(3, n - 1) || end < 0.04 * deep) continue;
    const steps = spans.slice(1).map((q, i) => (q.lo + q.hi - spans[i].lo - spans[i].hi) / 2).sort((a, b) => a - b);
    // le même pas partout, ou un multiple quand un onglet manque
    if (steps.some((q) => q > 3.3 * steps[0] || Math.abs(q / steps[0] - Math.round(q / steps[0])) > 0.25)) continue;
    if (!best || sum > best.ink) best = { side, depth: end, spans, ink: sum };
  }
  if (!best) {
    // une page déborde peut-être sur les onglets : on essaie sans elle, chacune son tour
    for (let i = 0; !strict && n > 4 && i < n; i++) {
      const found = findStrip(shots.filter((_, k) => k !== i), nx, ny, true);
      if (found) return found;
    }
    return null;
  }
  const { side, spans } = best;
  const flat = side === 'haut' || side === 'bas';
  const [deep, long] = flat ? [ny, nx] : [nx, ny];
  const size = best.depth / deep;
  const mid = spans.map((q) => (q.lo + q.hi + 1) / 2 / long);
  const steps = mid.slice(1).map((m, i) => m - mid[i]).sort((a, b) => a - b);
  const step = steps[steps.length >> 1];
  const box = (a: number, b: number): Box => {
    const [p, q] = [Math.max(0, a), Math.min(1, b)];
    return side === 'haut' ? { x: p, y: 0, w: q - p, h: size } : side === 'bas' ? { x: p, y: 1 - size, w: q - p, h: size } : side === 'gauche' ? { x: 0, y: p, w: size, h: q - p } : { x: 1 - size, y: p, w: size, h: q - p };
  };
  // y a-t-il quelque chose de dessiné à cet endroit de la rangée ? Une page que l'on n'a pas su ouvrir a quand même son onglet
  const inked = (b: Box): boolean => {
    const { data } = shots[spans[0].p];
    let [least, most] = [1e9, 0];
    for (let y = Math.floor((b.y + 0.15 * b.h) * ny); y < (b.y + 0.85 * b.h) * ny; y++)
      for (let x = Math.floor((b.x + 0.15 * b.w) * nx); x < (b.x + 0.85 * b.w) * nx; x++) {
        const k = 4 * (y * nx + x);
        const s = data[k] + data[k + 1] + data[k + 2];
        (least = Math.min(least, s)), (most = Math.max(most, s));
      }
    return most - least > 90;
  };
  const cells: Strip['cells'] = [];
  const add = (m: number, id: string): void => {
    const b = box(m - step / 2, m + step / 2);
    if (id || inked(b)) cells.push({ id, box: b });
  };
  for (let m = mid[0] - step; m > 0.3 * step; m -= step) add(m, '');
  cells.reverse();
  spans.forEach((q, i) => {
    if (i) for (let k = 1, gap = Math.round((mid[i] - mid[i - 1]) / step); k < gap; k++) add(mid[i - 1] + ((mid[i] - mid[i - 1]) * k) / gap, '');
    add(mid[i], shots[q.p].id);
  });
  for (let m = mid[mid.length - 1] + step; m < 1 - 0.3 * step; m += step) add(m, '');
  return { side, size, cells };
}

/** Le reste de la page : tout, sauf les onglets. */
export function inside(s: Strip | null): Box {
  if (!s) return { x: 0, y: 0, w: 1, h: 1 };
  const k = 1 - s.size;
  return s.side === 'haut' ? { x: 0, y: s.size, w: 1, h: k } : s.side === 'bas' ? { x: 0, y: 0, w: 1, h: k } : s.side === 'gauche' ? { x: s.size, y: 0, w: k, h: 1 } : { x: 0, y: 0, w: k, h: 1 };
}
