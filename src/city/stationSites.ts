import { bend, rigid, through, throughYaw, unbend, type Frame } from './warp';

/**
 * Stations-service : deux pour l'essence (au bord du boulevard, et à la sortie de la voie rapide près de l'aérodrome), une grande pour les voitures
 * électriques, dans les docks. Ce fichier ne contient que leur plan : où elles sont, leurs îlots, leurs pompes et les places devant chacune.
 * Repère d'une station : `u` le long des voies, `v` en travers, origine au milieu de l'auvent.
 */
export type StationKind = 'essence' | 'electrique';

export interface Dispenser {
  u: number;
  v: number;
}
export interface StationSite {
  id: string;
  name: string;
  /** Nom court, sur la carte. */
  short: string;
  kind: StationKind;
  frame: Frame;
  /** Îlots (v) et pompes ou bornes sur chacun (u). */
  islands: number[];
  posts: number[];
  /** Auvent : demi-longueur et demi-largeur, hauteur libre. */
  roof: { u: number; v: number; h: number };
  /** Sol de la station : posé sur celui de la ville (`relief`), ou dalle à une altitude donnée, avec ses bords. */
  slab: { y: number; u0: number; u1: number; v0: number; v1: number } | null;
  /** Rectangle (repère de la station) d'où arbres, bancs et poteaux sont retirés. */
  clear: [number, number, number, number][];
  /** Point de départ proposé sur la carte. */
  spawn: { u: number; v: number };
}

/** Écart entre le milieu d'un îlot et le milieu des deux voies qui le longent (m). */
export const LANE_OFF = 2.2;

export const STATIONS: StationSite[] = [
  {
    id: 'essence1',
    name: 'Station essence du Boulevard',
    short: 'Boulevard',
    kind: 'essence',
    frame: rigid(-222, -333),
    islands: [-4.4, 4.4],
    posts: [-5.2, 5.2],
    roof: { u: 14, v: 8.2, h: 4.9 },
    slab: null,
    clear: [[-18, 18, -11, 11], [-41, -29, 11, 23], [25, 37, 11, 23]],
    spawn: { u: -22, v: 6.6 },
  },
  {
    id: 'essence2',
    name: 'Station essence de l’Aérodrome',
    short: 'Aérodrome',
    kind: 'essence',
    frame: rigid(1553, -128, Math.PI / 2),
    islands: [-4.4, 4.4],
    posts: [-5.2, 5.2],
    roof: { u: 14, v: 8.2, h: 4.9 },
    slab: { y: 0.07, u0: -31, u1: 31, v0: -24, v1: 17 },
    clear: [[-36, 36, -36, 22]],
    spawn: { u: -24, v: -6.6 },
  },
  {
    id: 'bornes',
    name: 'Grande station électrique',
    short: 'Docks',
    kind: 'electrique',
    frame: rigid(540.5, -114),
    islands: [-13.2, -4.4, 4.4, 13.2],
    posts: [-9.5, 0, 9.5],
    roof: { u: 17, v: 17.6, h: 5.2 },
    slab: null,
    clear: [[-41, 41, -57, 57]],
    spawn: { u: -30, v: 2.2 },
  },
];

export const site = (id: string): StationSite => STATIONS.find((s) => s.id === id)!;

/** Point de la station, dans le monde. */
export const worldOf = (s: StationSite, u: number, v: number): [number, number] => through(s.frame, s.frame.x + u, s.frame.z + v);
/** Le même, dans le plan droit de la ville. */
export const planOf = (s: StationSite, u: number, v: number): [number, number] => {
  const [X, Z] = worldOf(s, u, v);
  const [x, z] = unbend(X, Z);
  return [x, z];
};
/** Cap (rad, monde) d'une voiture qui suit les voies vers les u croissants. */
export const yawOf = (s: StationSite): number => throughYaw(s.frame, 0);
/** Point du monde, dans le repère de la station. */
export const localOf = (s: StationSite, X: number, Z: number): [number, number] => {
  const f = s.frame;
  const [a, b] = [X - f.X, Z - f.Z];
  return [a * f.c + b * f.s, -a * f.s + b * f.c];
};

export const dispensers = (s: StationSite): Dispenser[] => s.islands.flatMap((v) => s.posts.map((u) => ({ u, v })));

/** Un objet du plan tombe-t-il dans l'emprise d'une station ? */
export function onStation(x: number, z: number): boolean {
  let at: [number, number] | null = null;
  return STATIONS.some((s) => {
    if (Math.hypot(x - s.frame.x, z - s.frame.z) > 110) return false;
    at ??= bend(x, z);
    const [u, v] = localOf(s, ...at);
    return s.clear.some(([u0, u1, v0, v1]) => u > u0 && u < u1 && v > v0 && v < v1);
  });
}
