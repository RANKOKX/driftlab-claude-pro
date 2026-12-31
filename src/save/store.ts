import type { Place } from '../city/layout';
import { legal, ORIGINAL, type CarConfig } from '../garage/config';
import { ACCENTS, DECOR, FLOORS, LIGHTS, WALLS, type Decor } from '../garage/decor';

/** Une voiture enregistrée : ses pièces, une photo prise au garage, et l'instant de la dernière modification. */
export interface SavedCar {
  config: CarConfig;
  photo: string;
  at: number;
}

/** Ce que le jeu retient d'une partie à l'autre. Le même texte est gardé sur l'appareil et, si le joueur le veut, sur son Google Drive. */
export interface Memory {
  v: 1;
  cars: SavedCar[];
  /** Voitures supprimées (et quand), pour qu'un autre appareil ne les fasse pas revenir. */
  gone: Record<string, number>;
  /** Voiture conduite, et dernier endroit où elle roulait. */
  current: string;
  currentAt: number;
  spot: Place | null;
  spotAt: number;
  /** Carte sur laquelle cet endroit a été noté : la ville a grandi, un ancien endroit tomberait dans un mur. */
  map: number;
  /** Décor du garage, et quand il a été choisi. */
  decor: Decor;
  decorAt: number;
}
const MAP = 2;

const KEY = 'driftlab-garage';
export const MAX_CARS = 60;
const blank = (): Memory => ({ v: 1, cars: [], gone: {}, current: ORIGINAL.id, currentAt: 0, spot: null, spotAt: 0, map: MAP, decor: { ...DECOR }, decorAt: 0 });
const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

/** Relit un texte enregistré : tout ce qui est abîmé, inconnu ou trop vieux est remis d'aplomb ou écarté. */
export function readMemory(raw: unknown): Memory {
  const m = blank();
  if (!raw || typeof raw !== 'object') return m;
  const r = raw as Partial<Memory>;
  const seen = new Set<string>([ORIGINAL.id]);
  for (const c of Array.isArray(r.cars) ? r.cars : []) {
    if (!c || typeof c !== 'object' || !c.config || typeof c.config !== 'object') continue;
    const config = legal(c.config);
    if (seen.has(config.id)) continue;
    seen.add(config.id);
    m.cars.push({ config, photo: typeof c.photo === 'string' && c.photo.startsWith('data:image/') ? c.photo : '', at: num(c.at) });
    if (m.cars.length >= MAX_CARS) break;
  }
  if (r.gone && typeof r.gone === 'object') for (const [id, at] of Object.entries(r.gone).slice(-200)) m.gone[id] = num(at);
  if (typeof r.current === 'string') m.current = r.current;
  m.currentAt = num(r.currentAt);
  const d = r.decor as Partial<Decor> | undefined;
  if (d && typeof d === 'object') {
    const ok = (list: readonly { id: string }[], x: unknown, k: string): string => (list.some((q) => q.id === x) ? (x as string) : k);
    m.decor = { floor: ok(FLOORS, d.floor, DECOR.floor), wall: ok(WALLS, d.wall, DECOR.wall), accent: ok(ACCENTS, d.accent, DECOR.accent), light: ok(LIGHTS, d.light, DECOR.light), name: typeof d.name === 'string' ? d.name.slice(0, 12) : DECOR.name };
    m.decorAt = num(r.decorAt);
  }
  const s = r.map === MAP ? r.spot : null;
  if (s && typeof s === 'object' && [s.x, s.y, s.z, s.yaw].every((x) => typeof x === 'number' && Number.isFinite(x)) && Math.abs(s.x) < 4000 && Math.abs(s.z) < 4000) {
    m.spot = { id: String(s.id ?? 'ici'), name: String(s.name ?? 'Dernier endroit').slice(0, 60), x: s.x, y: s.y, z: s.z, yaw: s.yaw };
    m.spotAt = num(r.spotAt);
  }
  return m;
}

/** Réunit deux mémoires (appareil et Drive) : pour chaque chose, la version la plus récente l'emporte. */
export function mergeMemory(a: Memory, b: Memory): Memory {
  const out = blank();
  for (const src of [a, b]) for (const [id, at] of Object.entries(src.gone)) out.gone[id] = Math.max(out.gone[id] ?? 0, at);
  const cars = new Map<string, SavedCar>();
  for (const src of [a, b])
    for (const c of src.cars) {
      const o = cars.get(c.config.id);
      if (!o || c.at > o.at) cars.set(c.config.id, c);
    }
  out.cars = [...cars.values()].filter((c) => !(out.gone[c.config.id] >= c.at)).sort((p, q) => q.at - p.at).slice(0, MAX_CARS);
  const drive = a.currentAt >= b.currentAt ? a : b;
  out.current = drive.current;
  out.currentAt = drive.currentAt;
  const place = a.spotAt >= b.spotAt ? a : b;
  out.spot = place.spot;
  out.spotAt = place.spotAt;
  const home = a.decorAt >= b.decorAt ? a : b;
  out.decor = home.decor;
  out.decorAt = home.decorAt;
  return out;
}

export class Store {
  data: Memory;
  /** Prévenu après chaque changement (envoi vers le Drive, mise à jour de la liste). */
  readonly listeners: (() => void)[] = [];

  constructor() {
    let raw: unknown = null;
    try {
      raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
      // mémoire illisible ou navigation privée : on repart de la voiture d'origine
    }
    this.data = readMemory(raw);
  }

  /** Voiture conduite au dernier passage. */
  get current(): CarConfig {
    return this.data.cars.find((c) => c.config.id === this.data.current)?.config ?? ORIGINAL;
  }

  put(config: CarConfig, photo?: string): void {
    const now = Date.now();
    const o = this.data.cars.find((c) => c.config.id === config.id);
    if (o) Object.assign(o, { config, at: now, photo: photo ?? o.photo });
    else this.data.cars.unshift({ config, photo: photo ?? '', at: now });
    delete this.data.gone[config.id];
    this.write();
  }

  remove(id: string): void {
    this.data.cars = this.data.cars.filter((c) => c.config.id !== id);
    this.data.gone[id] = Date.now();
    if (this.data.current === id) this.use(ORIGINAL.id);
    else this.write();
  }

  use(id: string): void {
    if (this.data.current === id) return;
    this.data.current = id;
    this.data.currentAt = Date.now();
    this.write();
  }

  /** Nouveau décor du garage. */
  furnish(d: Decor): void {
    this.data.decor = { ...d };
    this.data.decorAt = Date.now();
    this.write();
  }

  /** Dernier endroit : noté souvent, donc sans réveiller le Drive à chaque fois. */
  park(p: Place): void {
    this.data.spot = p;
    this.data.spotAt = Date.now();
    this.keep();
  }

  replace(m: Memory): void {
    this.data = m;
    this.write();
  }

  private write(): void {
    this.keep();
    for (const f of this.listeners) f();
  }

  private keep(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // place épuisée : les photos partent les premières, les voitures restent
      try {
        localStorage.setItem(KEY, JSON.stringify({ ...this.data, cars: this.data.cars.map((c) => ({ ...c, photo: '' })) }));
      } catch {
        // navigation privée : la mémoire dure le temps de la partie
      }
    }
  }
}
