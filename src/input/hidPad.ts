import type { HidCollection, HidDevice, HidItem, HidReport } from './hidForce';
import { hidPads, isGamepad, type PadState } from './wheel';

interface Field {
  report: number;
  bit: number;
  size: number;
  lo: number;
  hi: number;
  /** Rang de l'axe ou du bouton. */
  n: number;
  kind: 'axe' | 'croix' | 'bouton' | 'liste';
}
type InputEvent = { reportId: number; data: DataView };

const usage = (i: HidItem, k: number): number => (i.isRange ? (i.usageMinimum ?? 0) + k : (i.usages?.[Math.min(k, (i.usages?.length ?? 1) - 1)] ?? 0));
/** Entier de `size` bits lu à partir du bit `bit`, signé si ses bornes le sont. */
export const bitsAt = (d: DataView, bit: number, size: number, signed: boolean): number => {
  let v = 0;
  for (let k = 0; k < size; k++) {
    const at = (bit + k) >> 3;
    if (at < d.byteLength && (d.getUint8(at) >> ((bit + k) & 7)) & 1) v += 2 ** k;
  }
  return signed && v >= 2 ** (size - 1) ? v - 2 ** size : v;
};

/**
 * Volant lu directement, sans passer par la liste des manettes du navigateur : certains modèles en mode force n'y apparaissent pas, alors que
 * l'appareil que le joueur vient d'autoriser donne bien ses axes et ses boutons.
 */
export class HidPad implements PadState {
  readonly id: string;
  readonly axes: number[] = [];
  readonly buttons: { pressed: boolean; value: number }[] = [];
  private readonly fields: Field[] = [];

  constructor(readonly device: HidDevice) {
    const hex = (n: number): string => n.toString(16).padStart(4, '0');
    this.id = `${device.productName || 'Volant'} [${hex(device.vendorId)}:${hex(device.productId)}]`;
    const seen = new Set<number>();
    for (const c of device.collections)
      for (const r of (c as HidCollection & { inputReports?: HidReport[] }).inputReports ?? []) {
        if (seen.has(r.reportId)) continue;
        seen.add(r.reportId);
        let bit = 0;
        for (const i of r.items) {
          const size = i.reportSize ?? 0;
          for (let k = 0; k < (i.reportCount ?? 0); k++, bit += size) if (!i.isConstant && size) this.add(r.reportId, bit, size, i, k);
        }
      }
  }

  private add(report: number, bit: number, size: number, i: HidItem, k: number): void {
    const u = usage(i, k);
    const page = u >>> 16;
    const id = u & 0xffff;
    const [a, b] = [i.logicalMinimum ?? 0, i.logicalMaximum ?? 0];
    const [lo, hi] = b > a ? [a, b] : [0, 2 ** size - 1];
    const put = (kind: Field['kind'], n: number): void => void this.fields.push({ report, bit, size, lo, hi, n, kind });
    if (page === 9 && i.isArray) put('liste', 0);
    else if (page === 9) {
      put('bouton', this.buttons.length);
      this.buttons.push({ pressed: false, value: 0 });
    } else if ((page === 1 && id >= 0x30 && id <= 0x39) || page === 2) {
      put(id === 0x39 && page === 1 ? 'croix' : 'axe', this.axes.length);
      this.axes.push(id === 0x39 && page === 1 ? 3.286 : 0);
    }
  }

  get useful(): boolean {
    return this.axes.length > 0;
  }

  /** Relit un rapport d'entrée. */
  read(e: InputEvent): void {
    for (const f of this.fields) {
      if (f.report !== e.reportId) continue;
      const v = bitsAt(e.data, f.bit, f.size, f.lo < 0);
      if (f.kind === 'bouton') this.buttons[f.n] = { pressed: v > 0, value: v > 0 ? 1 : 0 };
      else if (f.kind === 'liste') continue;
      // une croix relâchée sort de ses bornes : même valeur que celle du navigateur, au-delà de 1
      else this.axes[f.n] = v < f.lo || v > f.hi ? (f.kind === 'croix' ? 3.286 : this.axes[f.n]) : (2 * (v - f.lo)) / (f.hi - f.lo) - 1;
    }
  }
}

/** Ajoute un appareil autorisé à la liste des volants lisibles. Il ne sert que si le navigateur ne le montre pas déjà comme manette. */
export function listen(d: HidDevice): void {
  if (hidPads.some((p) => (p as HidPad).device === d)) return;
  const pad = new HidPad(d);
  if (!pad.useful || isGamepad(pad)) return; // une manette, elle, est toujours dans la liste du navigateur
  hidPads.push(pad);
  (d as unknown as { addEventListener?: (t: 'inputreport', f: (e: InputEvent) => void) => void }).addEventListener?.('inputreport', (e) => pad.read(e));
}
export function forget(d: HidDevice): void {
  const k = hidPads.findIndex((p) => (p as HidPad).device === d);
  if (k >= 0) hidPads.splice(k, 1);
}
