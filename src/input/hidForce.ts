/**
 * Retour de force par WebHID (Chrome et Edge). Deux langages : celui des volants Logitech à moteur (DFGT, G25, G27, G29…), et la norme
 * « PID » (Physical Interface Device) que suivent beaucoup d'autres volants, dont les Mars Gaming et PXN en mode D-Input. Le navigateur
 * demande l'autorisation du joueur pour l'appareil choisi.
 */
export interface HidItem {
  usages?: number[];
  usageMinimum?: number;
  usageMaximum?: number;
  isRange?: boolean;
  isArray?: boolean;
  isConstant?: boolean;
  reportSize?: number;
  reportCount?: number;
  logicalMinimum?: number;
  logicalMaximum?: number;
}
export interface HidReport {
  reportId: number;
  items: HidItem[];
}
export interface HidCollection {
  usagePage: number;
  usage: number;
  children: HidCollection[];
  outputReports: HidReport[];
  featureReports: HidReport[];
}
export interface HidDevice {
  opened: boolean;
  vendorId: number;
  productId: number;
  productName: string;
  collections: HidCollection[];
  open: () => Promise<void>;
  close: () => Promise<void>;
  sendReport: (id: number, data: BufferSource) => Promise<void>;
  sendFeatureReport: (id: number, data: BufferSource) => Promise<void>;
  receiveFeatureReport: (id: number) => Promise<DataView>;
}

/** Un moteur de volant : on lui donne une force entre −1 (vers la droite) et 1 (vers la gauche). */
export interface Motor {
  name: string;
  /** Prend la main : le ressort de recentrage du volant lui-même est coupé, et le moteur attend, sans force. */
  start: (range: number) => Promise<void>;
  /** Relance le moteur s'il avait été arrêté. */
  push: (f: number) => Promise<void>;
  /** Plus aucune force : le volant est libre. */
  stop: () => Promise<void>;
}

const bitsOf = (r: HidReport): number => r.items.reduce((s, i) => s + (i.reportSize ?? 0) * (i.reportCount ?? 0), 0);
const flat = (list: readonly HidCollection[]): HidCollection[] => list.flatMap((c) => [c, ...flat(c.children ?? [])]);

// ================================================================ Logitech
const LOGITECH = 0x046d;
/** Volants qui comprennent les commandes de force classiques. Les G920 et G923 pour Xbox parlent une autre langue. */
const CLASSIC = new Set([0xc24f, 0xc266, 0xc267, 0xc293, 0xc294, 0xc295, 0xc298, 0xc299, 0xc29a, 0xc29b, 0xca03]);
const LONG_TRAVEL = new Set([0xc24f, 0xc266, 0xc267, 0xc298, 0xc299, 0xc29a, 0xc29b]);

export function logitech(d: HidDevice): Motor | null {
  if (d.vendorId !== LOGITECH || !CLASSIC.has(d.productId)) return null;
  const out = flat(d.collections).flatMap((c) => c.outputReports ?? []).filter((r) => bitsOf(r) >= 56);
  const id = out[0]?.reportId ?? 0;
  const size = out[0] ? Math.max(7, bitsOf(out[0]) >> 3) : 7;
  const send = (...b: number[]): Promise<void> => {
    const a = new Uint8Array(size);
    a.set(b);
    return d.sendReport(id, a);
  };
  return {
    name: d.productName || 'Volant Logitech',
    async start(range) {
      await send(0xf5); // recentrage automatique du volant coupé : c'est la voiture qui recentre
      if (LONG_TRAVEL.has(d.productId)) {
        const r = Math.min(900, Math.max(40, Math.round(range)));
        await send(0xf8, 0x81, r & 0xff, r >> 8);
      }
    },
    push(f) {
      const x = Math.min(255, Math.max(0, Math.round(128 + 127 * f)));
      return x === 128 ? send(0x13) : send(0x11, 0x08, x, 0x80);
    },
    stop: () => send(0x13),
  };
}

// ================================================================ norme PID
const PID = 0x0f0000;
const U = {
  block: 0x22,
  constant: 0x26,
  duration: 0x50,
  gain: 0x52,
  dirOn: 0x56,
  direction: 0x57,
  offset: 0x6f,
  magnitude: 0x70,
  phase: 0x71,
  period: 0x72,
  opStart: 0x79,
  opStop: 0x7b,
  loops: 0x7c,
  deviceGain: 0x7e,
  loadOk: 0x8c,
  loadFull: 0x8d,
  ram: 0xac,
  enable: 0x97,
  stopAll: 0x99,
  reset: 0x9a,
} as const;
/**
 * Ordre dans lequel la norme numérote les choix d'une liste (à partir de 1). Sous Windows, le navigateur rend ces listes sans ordre sûr et avec
 * des bornes fausses : on se fie donc à la norme, que tous les volants suivent.
 */
const ORDER: readonly (readonly number[])[] = [
  [0x26, 0x27, 0x30, 0x31, 0x32, 0x33, 0x34, 0x40, 0x41, 0x42, 0x43, 0x28],
  [0x79, 0x7a, 0x7b],
  [0x97, 0x98, 0x99, 0x9a, 0x9b, 0x9c],
];

const usagesOf = (i: HidItem): number[] => (i.isRange ? Array.from({ length: Math.min(64, (i.usageMaximum ?? 0) - (i.usageMinimum ?? 0) + 1) }, (_, k) => (i.usageMinimum ?? 0) + k) : (i.usages ?? []));
const usageAt = (i: HidItem, k: number): number => {
  const u = usagesOf(i);
  return u[Math.min(k, u.length - 1)] ?? 0;
};
const has = (r: HidReport, ...usages: number[]): boolean => usages.every((u) => r.items.some((i) => !i.isConstant && usagesOf(i).includes(PID | u)));

/** Numéro d'un choix dans une liste, tel que l'appareil l'attend. */
const rank = (i: HidItem, pick: number): number => {
  const all = usagesOf(i).filter((u) => u >>> 16 === 0x0f).map((u) => u & 0xffff);
  const norm = ORDER.find((o) => o.includes(pick)) ?? all;
  const lo = i.logicalMinimum ?? 1;
  const hi = i.logicalMaximum ?? 0;
  // bornes crédibles seulement si elles couvrent exactement la liste ; sinon la norme compte à partir de 1
  return (hi - lo + 1 === all.length ? lo : 1) + norm.filter((u) => all.includes(u)).indexOf(pick);
};

/** Valeur voulue pour un champ : un nombre, son maximum, ou « sans fin » (tous les bits à un, le vide de la norme). */
export type Want = number | 'max' | 'sans fin';
/**
 * Remplit un rapport : chaque champ est retrouvé par son nom normalisé. `picks` : choix voulus dans les listes (type d'effet, départ, arrêt…).
 * `turn` : direction de l'effet, en tours (0,25 = l'axe du volant). Les champs inconnus restent à zéro.
 */
export function pack(r: HidReport, set: Record<number, Want>, picks: readonly number[] = [], turn: number | null = null): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.ceil(bitsOf(r) / 8));
  let bit = 0;
  let axis = false;
  let aimed = false;
  const put = (v: number, size: number): void => {
    for (let k = 0; k < size; k++) if ((Math.floor(v / 2 ** k) & 1) === 1) out[(bit + k) >> 3] |= 1 << ((bit + k) & 7);
  };
  for (const i of r.items) {
    const size = i.reportSize ?? 0;
    const all = 2 ** size - 1;
    for (let k = 0; k < (i.reportCount ?? 0); k++, bit += size) {
      if (i.isConstant || !size) continue;
      let v = 0;
      if (i.isArray) {
        const pick = picks.find((q) => usagesOf(i).includes(PID | q));
        if (pick !== undefined && k === 0) v = rank(i, pick);
      } else {
        const u = usageAt(i, k);
        const page = u >>> 16;
        const lo = i.logicalMinimum ?? 0;
        const hi = i.logicalMaximum ?? 0;
        const top = hi > lo ? hi : all;
        if (turn !== null && !aimed && (page === 0x0a || u === (PID | U.direction))) {
          // direction de l'effet ; les champs semblables qui suivent (réglages propres au type d'effet) restent vides
          const from = hi > lo ? lo : 0;
          v = Math.round(from + (top - from) * turn);
          aimed = true;
        } else if (page === 0x0f) {
          const w = set[u & 0xffff];
          if (w === 'sans fin') v = all;
          else if (w === 'max') v = top;
          else if (w !== undefined) v = size === 1 ? (w ? 1 : 0) : Math.min(top, Math.max(hi > lo ? lo : 0, Math.round(w)));
          else if (picks.includes(u & 0xffff)) v = 1;
        } else if (turn !== null && page !== 0x0a && size === 1 && !axis) {
          v = 1; // « cet effet agit sur le premier axe »
          axis = true;
        }
      }
      put(v < 0 ? v + 2 ** size : v, size);
    }
  }
  return out;
}

/**
 * Rapports complets d'un appareil. Le navigateur donne chaque rapport à plat dans la collection principale, et parfois encore par morceaux dans
 * les collections qu'elle contient (jamais sous Windows) : pour chaque numéro, on garde le plus complet.
 */
const reports = (d: HidDevice, kind: 'outputReports' | 'featureReports'): HidReport[] => {
  const best = new Map<number, HidReport>();
  for (const c of flat(d.collections))
    for (const r of c[kind] ?? []) {
      const was = best.get(r.reportId);
      if (!was || bitsOf(r) > bitsOf(was)) best.set(r.reportId, r);
    }
  return [...best.values()];
};
const wait = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

export function pid(d: HidDevice): Motor | null {
  const out = reports(d, 'outputReports');
  const feat = reports(d, 'featureReports');
  const effect = out.find((r) => has(r, U.block, U.duration));
  const constant = out.find((r) => has(r, U.magnitude) && !has(r, U.offset) && !has(r, U.phase) && !has(r, U.period));
  const operation = out.find((r) => has(r, U.opStart) || has(r, U.opStop));
  if (!effect || !constant || !operation) return null;
  const orders = (r: HidReport): boolean => has(r, U.enable) || has(r, U.reset) || has(r, U.stopAll);
  const control = out.find(orders);
  const controlF = control ? undefined : feat.find(orders);
  const gain = out.find((r) => has(r, U.deviceGain));
  const create = feat.find((r) => has(r, U.constant) && !has(r, U.duration));
  const load = feat.find((r) => has(r, U.block) && (has(r, U.loadOk) || has(r, U.loadFull) || has(r, U.ram)));
  const mag = constant.items.find((i) => usagesOf(i).includes(PID | U.magnitude))!;
  const top = (mag.logicalMaximum ?? 0) > 0 ? mag.logicalMaximum! : 10000;
  const signed = (mag.logicalMinimum ?? -1) < 0;
  const widest = Math.max(0, ...feat.map((r) => Math.ceil(bitsOf(r) / 8)));
  const send = (r: HidReport, set: Record<number, Want>, picks?: readonly number[], turn?: number): Promise<void> => d.sendReport(r.reportId, pack(r, set, picks, turn ?? null));
  const feature = async (r: HidReport, picks: number[]): Promise<void> => {
    const b = pack(r, {}, picks);
    try {
      await d.sendFeatureReport(r.reportId, b);
    } catch {
      // Windows veut parfois la taille du plus long rapport de l'appareil
      const w = new Uint8Array(Math.max(widest, b.length));
      w.set(b);
      await d.sendFeatureReport(r.reportId, w);
    }
  };
  const order = async (pick: number): Promise<void> => {
    if (control && has(control, pick)) await send(control, {}, [pick]);
    else if (controlF && has(controlF, pick)) await feature(controlF, [pick]);
  };
  let block = 1;
  let playing = false;
  /** Direction de l'effet : 0,25 pousse d'un côté, 0,75 de l'autre (moteurs qui n'acceptent pas de force négative). */
  let side = 0.25;
  const aim = (): Promise<void> => send(effect, { [U.block]: block, [U.duration]: 'sans fin', [U.gain]: 'max', [U.dirOn]: 1 }, [U.constant], side);
  const play = async (on: boolean): Promise<void> => {
    await send(operation, { [U.block]: block, [U.loops]: on ? 1 : 0 }, [on ? U.opStart : U.opStop]);
    playing = on;
  };
  const push = async (f: number): Promise<void> => {
    const want = f < 0 ? 0.75 : 0.25;
    if (!signed && f !== 0 && want !== side) {
      side = want;
      await aim();
    }
    await send(constant, { [U.block]: block, [U.magnitude]: top * (signed ? f : Math.abs(f)) });
    if (!playing) await play(true);
  };
  return {
    name: d.productName || 'Volant',
    async start() {
      playing = false;
      // remise à zéro, puis arrêt de tout ce que le volant joue de lui-même (son ressort de recentrage), puis moteur sous tension
      await order(U.reset);
      await wait(40);
      await order(U.stopAll);
      await order(U.enable);
      await wait(20);
      if (gain) await send(gain, { [U.deviceGain]: 'max' });
      block = 1;
      if (create && load) {
        try {
          await feature(create, [U.constant]);
          await wait(10);
          const v = await d.receiveFeatureReport(load.reportId);
          // le numéro du rapport est le plus souvent répété en tête de la réponse
          const at = load.reportId && v.byteLength > 1 && v.getUint8(0) === load.reportId ? 1 : 0;
          block = v.getUint8(at) || 1;
        } catch {
          block = 1;
        }
      }
      // certains volants gardent leur ressort sur le premier effet
      for (let k = 1; k < Math.min(block, 5); k++) await send(operation, { [U.block]: k }, [U.opStop]);
      await aim();
      await push(0);
    },
    push,
    stop: async () => {
      await send(constant, { [U.block]: block, [U.magnitude]: 0 });
      if (playing) await play(false);
    },
  };
}

export const motorOf = (d: HidDevice): Motor | null => logitech(d) ?? pid(d);

/** Fiche d'un appareil en quelques lignes, pour comprendre à distance pourquoi un volant n'est pas reconnu. */
export function describe(d: HidDevice): string {
  const hex = (n: number, w = 4): string => n.toString(16).padStart(w, '0');
  const line = (kind: string, r: HidReport): string => `  ${kind} ${r.reportId}: ${r.items.map((i) => (i.isConstant ? `-${(i.reportSize ?? 0) * (i.reportCount ?? 0)}` : `${usagesOf(i).slice(0, 12).map((u) => hex(u, 6)).join(',')}${i.isArray ? '[]' : ''}:${i.reportSize}x${i.reportCount}(${i.logicalMinimum}..${i.logicalMaximum})`)).join(' ')}`;
  return [`${d.productName || 'sans nom'} ${hex(d.vendorId)}:${hex(d.productId)} [${d.collections.map((c) => `${hex(c.usagePage, 2)}/${hex(c.usage, 2)}`).join(' ')}]`, ...reports(d, 'outputReports').map((r) => line('sortie', r)), ...reports(d, 'featureReports').map((r) => line('réglage', r))].join('\n');
}
