/**
 * Retour de force par WebHID (Chrome et Edge). Deux langages : celui des volants Logitech à moteur (DFGT, G25, G27, G29…), et la norme
 * « PID » (Physical Interface Device) que suivent beaucoup d'autres volants. Le navigateur demande l'autorisation du joueur pour l'appareil choisi.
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
  start: (range: number) => Promise<void>;
  push: (f: number) => Promise<void>;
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
const U = { setEffect: 0x21, block: 0x22, type: 0x25, constant: 0x26, duration: 0x50, sample: 0x51, gain: 0x52, button: 0x53, repeat: 0x54, axes: 0x55, dirOn: 0x56, direction: 0x57, magnitude: 0x70, setConstant: 0x73, operation: 0x77, opStart: 0x79, opStop: 0x7b, loops: 0x7c, deviceGain: 0x7d, deviceGainValue: 0x7e, blockLoad: 0x89, control: 0x96, enable: 0x97, reset: 0x9a, create: 0xab } as const;

const usageAt = (i: HidItem, k: number): number => (i.isRange ? (i.usageMinimum ?? 0) + k : (i.usages?.[Math.min(k, (i.usages?.length ?? 1) - 1)] ?? 0));

/**
 * Remplit un rapport : chaque champ est retrouvé par son nom normalisé. `set` donne la valeur d'un champ, ou, pour une liste de choix,
 * le choix voulu. Les champs inconnus restent à zéro.
 */
export function pack(r: HidReport, set: Record<number, number | { pick: number } | { max: true }>): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.ceil(bitsOf(r) / 8));
  let bit = 0;
  const put = (v: number, size: number): void => {
    for (let k = 0; k < size; k++) if ((Math.floor(v / 2 ** k) & 1) === 1) out[(bit + k) >> 3] |= 1 << ((bit + k) & 7);
  };
  for (const i of r.items) {
    const size = i.reportSize ?? 0;
    for (let k = 0; k < (i.reportCount ?? 0); k++, bit += size) {
      if (i.isConstant) continue;
      const lo = i.logicalMinimum ?? 0;
      const hi = i.logicalMaximum ?? 0;
      let v = 0;
      if (i.isArray) {
        // liste de choix : la valeur est le rang du choix demandé
        const all = i.isRange ? Array.from({ length: (i.usageMaximum ?? 0) - (i.usageMinimum ?? 0) + 1 }, (_, q) => (i.usageMinimum ?? 0) + q) : (i.usages ?? []);
        for (const w of Object.values(set)) if (typeof w === 'object' && 'pick' in w && all.includes(PID | w.pick)) v = lo + all.indexOf(PID | w.pick);
      } else {
        const w = set[usageAt(i, k) & 0xffff];
        const mine = usageAt(i, k) >>> 16 === 0x0f ? w : undefined;
        if (typeof mine === 'number') v = Math.min(hi > lo ? hi : 2 ** size - 1, Math.max(lo, Math.round(mine)));
        else if (mine && 'max' in mine) v = hi > lo ? hi : 2 ** size - 1;
        else if (mine && 'pick' in mine) v = 1;
        else if (set[U.axes] !== undefined && usageAt(i, k) === 0x010030) v = hi > lo ? hi : 1; // « l'axe X, c'est le volant »
      }
      put(v < 0 ? v + 2 ** size : v, size);
    }
  }
  return out;
}

export function pid(d: HidDevice): Motor | null {
  const all = flat(d.collections);
  const find = (usage: number, kind: 'outputReports' | 'featureReports'): HidReport | null => {
    for (const c of all) if (c.usagePage === 0x0f && c.usage === usage) for (const q of flat([c])) if (q[kind]?.length) return q[kind][0];
    return null;
  };
  const effect = find(U.setEffect, 'outputReports');
  const constant = find(U.setConstant, 'outputReports');
  const operation = find(U.operation, 'outputReports');
  if (!effect || !constant || !operation) return null;
  const control = find(U.control, 'outputReports');
  const gain = find(U.deviceGain, 'outputReports');
  const create = find(U.create, 'featureReports');
  const load = find(U.blockLoad, 'featureReports');
  const top = constant.items.find((i) => !i.isConstant && (i.usages ?? []).includes(PID | U.magnitude))?.logicalMaximum ?? 10000;
  const send = (r: HidReport, set: Parameters<typeof pack>[1]): Promise<void> => d.sendReport(r.reportId, pack(r, set));
  let block = 1;
  return {
    name: d.productName || 'Volant',
    async start() {
      if (control) {
        await send(control, { [U.control]: { pick: U.reset } });
        await send(control, { [U.control]: { pick: U.enable } });
      }
      if (gain) await send(gain, { [U.deviceGainValue]: { max: true } });
      if (create && load) {
        await d.sendFeatureReport(create.reportId, pack(create, { [U.type]: { pick: U.constant } }));
        const v = await d.receiveFeatureReport(load.reportId);
        // le numéro du rapport est parfois répété en tête de la réponse
        const at = v.byteLength > Math.ceil(bitsOf(load) / 8) ? 1 : 0;
        block = v.getUint8(at) || 1;
      }
      await send(effect, { [U.block]: block, [U.type]: { pick: U.constant }, [U.duration]: { max: true }, [U.gain]: { max: true }, [U.button]: { max: true }, [U.axes]: 1, [U.dirOn]: 1 });
      await send(constant, { [U.block]: block, [U.magnitude]: 0 });
      await send(operation, { [U.block]: block, [U.operation]: { pick: U.opStart }, [U.loops]: 1 });
    },
    push: (f) => send(constant, { [U.block]: block, [U.magnitude]: top * f }),
    stop: async () => {
      await send(constant, { [U.block]: block, [U.magnitude]: 0 });
      await send(operation, { [U.block]: block, [U.operation]: { pick: U.opStop } });
    },
  };
}

export const motorOf = (d: HidDevice): Motor | null => logitech(d) ?? pid(d);
