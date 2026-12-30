import { describe, expect, it } from 'vitest';
import { motorOf, pack, type HidDevice, type HidReport } from '../src/input/hidForce';
import { Learner, Wheel, blankProfile, match, read, readProfile, readSteer, type PadState, type WheelProfile } from '../src/input/wheel';

const pad = (axes: number[], pressed: number[] = [], n = 14): PadState => ({ id: 'Volant', axes, buttons: Array.from({ length: n }, (_, k) => ({ pressed: pressed.includes(k), value: pressed.includes(k) ? 1 : 0 })) });
const profile = (p: Partial<WheelProfile> = {}): WheelProfile => ({
  ...blankProfile(), on: true, devices: ['Volant'],
  steer: { dev: 0, n: 0, left: -1, right: 1, center: 0 },
  throttle: { kind: 'axe', dev: 0, n: 1, from: 1, to: -1 },
  brake: { kind: 'axe', dev: 0, n: 2, from: 1, to: -1 },
  clutch: { kind: 'axe', dev: 0, n: 3, from: 1, to: -1 },
  shifter: 'h', gears: { '1': { kind: 'bouton', dev: 0, n: 8 }, '2': { kind: 'bouton', dev: 0, n: 9 }, R: { kind: 'bouton', dev: 0, n: 10 } },
  ...p,
});

describe('volant : lecture', () => {
  it('pédales : du repos à fond, dans les deux sens, avec un peu de jeu aux deux bouts', () => {
    const s = { kind: 'axe', dev: 0, n: 1, from: 1, to: -1 } as const;
    expect(read(s, [pad([0, 1])])).toBe(0);
    expect(read(s, [pad([0, 0.95])])).toBe(0);
    expect(read(s, [pad([0, 0])])).toBeCloseTo(0.495, 2);
    expect(read(s, [pad([0, -0.97])])).toBe(1);
    expect(read(s, [null])).toBe(0);
    // deux pédales sur un seul axe : l'une vers le haut, l'autre vers le bas
    expect(read({ kind: 'axe', dev: 0, n: 1, from: 0, to: 1 }, [pad([0, -0.8])])).toBe(0);
  });

  it('volant décentré et butées inégales : droit reste droit, à fond reste à fond', () => {
    const s = { dev: 0, n: 0, left: 0.9, right: -0.7, center: 0.1 };
    expect(readSteer(s, [pad([0.1])])).toBeCloseTo(0, 6);
    expect(readSteer(s, [pad([0.9])])).toBeCloseTo(1, 6);
    expect(readSteer(s, [pad([-0.7])])).toBeCloseTo(-1, 6);
  });

  it('un volant de 270° donne toute la direction ; un 900° suit l’angle réel', () => {
    const w = new Wheel();
    w.profile = profile({ range: 270 });
    expect(w.update(8.5, [pad([-1, 1, 1, 1])])!.angle).toBeCloseTo(8.5, 3);
    expect(w.update(8.5, [pad([0.5, 1, 1, 1])])!.angle).toBeLessThan(-2);
    w.profile = profile({ range: 900, ratio: 1, dead: 0 });
    expect(w.update(8.5, [pad([-0.5, 1, 1, 1])])!.angle).toBeCloseTo((0.5 * 450 * Math.PI) / 180, 3);
  });

  it('levier en H : le rapport suit le levier, le point mort aussi', () => {
    const w = new Wheel();
    w.profile = profile();
    expect(w.update(8, [pad([0, 1, 1, 1])])!.gear).toBe(0);
    const one = w.update(8, [pad([0, 1, 1, 1], [8])])!;
    expect([one.gear, one.moved]).toEqual([1, true]);
    expect(w.update(8, [pad([0, 1, 1, 1], [8])])!.moved).toBe(false);
    expect(w.update(8, [pad([0, 1, 1, 1], [10])])!.gear).toBe(-1);
    expect(w.update(8, [pad([0, 1, 1, 1])])!.gear).toBe(0);
    expect(w.update(8, [])).toBeNull(); // débranché
  });

  it('deux appareils identiques restent distincts, un profil abîmé est relu sans casse', () => {
    const [a, b] = [pad([0.1]), pad([0.2])];
    expect(match(['Volant', 'Volant'], [a, b])).toEqual([a, b]);
    const p = readProfile({ on: true, steer: { dev: 0, n: 0, left: 1, right: 1, center: 0 }, throttle: { kind: 'axe', dev: 0, n: 1 }, range: 1e9, gears: { '1': { kind: 'bouton', dev: 0, n: 3 }, z: 4 } });
    expect(p.steer).toBeNull();
    expect(p.throttle).toBeNull();
    expect(p.range).toBe(1440);
    expect(Object.keys(p.gears)).toEqual(['1']);
    expect(readProfile(JSON.parse(JSON.stringify(profile())))).toEqual(profile());
  });
});

describe('volant : apprentissage', () => {
  it('reconnaît la pédale enfoncée puis relâchée, même si l’appareil annonçait 0 au départ', () => {
    const l = new Learner([pad([0, 0, 0])], [{ dev: 0, n: 0 }]);
    expect(l.pedal([pad([0, 1, 1])], 0.016)).toBeNull();
    for (const x of [0.5, -0.2, -0.98, -0.4, 0.6]) expect(l.pedal([pad([0, 1, x])], 0.016)).toBeNull();
    let s = null;
    for (let k = 0; k < 40 && !s; k++) s = l.pedal([pad([0, 1, 1])], 0.016);
    expect(s).toEqual({ kind: 'axe', dev: 0, n: 2, from: 1, to: -0.98 });
  });

  it('attend que le volant soit tenu en butée', () => {
    const l = new Learner([pad([0, 1])]);
    for (const x of [-0.2, -0.5, -0.8]) expect(l.steer([pad([x, 1])], 0.1)).toBeNull();
    let s = null;
    for (let k = 0; k < 20 && !s; k++) s = l.steer([pad([-0.97, 1])], 0.05);
    expect(s).toEqual({ dev: 0, n: 0, at: -0.97 });
  });

  it('boutons et croix directionnelle', () => {
    const l = new Learner([pad([0, 3.2857], [2])]);
    expect(l.press([pad([0, 3.2857], [2])])).toBeNull(); // déjà enfoncé au départ
    expect(l.press([pad([0, 3.2857], [5])])).toEqual({ kind: 'bouton', dev: 0, n: 5 });
    expect(new Learner([pad([0, 3.2857])]).press([pad([0, -1])])).toEqual({ kind: 'cran', dev: 0, n: 1, at: -1 });
  });
});

describe('retour de force', () => {
  const device = (o: Partial<HidDevice>): HidDevice & { sent: [number, number[]][] } => {
    const sent: [number, number[]][] = [];
    const save = async (id: number, d: BufferSource): Promise<void> => void sent.push([id, [...new Uint8Array(d as ArrayBuffer)]]);
    return { opened: true, vendorId: 0, productId: 0, productName: 'x', collections: [], open: async () => undefined, close: async () => undefined, sendReport: save, sendFeatureReport: save, receiveFeatureReport: async () => new DataView(new Uint8Array([3, 1, 0, 0]).buffer), sent, ...o };
  };

  it('Logitech : recentrage coupé, amplitude, force des deux côtés, arrêt', async () => {
    const d = device({ vendorId: 0x046d, productId: 0xc29b });
    const m = motorOf(d)!;
    await m.start(900);
    await m.push(1);
    await m.push(-0.5);
    await m.push(0);
    expect(d.sent.map(([, b]) => b.slice(0, 4))).toEqual([[0xf5, 0, 0, 0], [0xf8, 0x81, 900 & 255, 900 >> 8], [0x11, 8, 255, 0x80], [0x11, 8, 65, 0x80], [0x13, 0, 0, 0]]);
    expect(motorOf(device({ vendorId: 0x046d, productId: 0xc262 }))).toBeNull(); // G920 : autre langage
    expect(motorOf(device({ vendorId: 0x0079, productId: 0x189c }))).toBeNull(); // sans moteur annoncé
  });

  it('norme PID : crée l’effet, le lance, puis envoie la force signée', async () => {
    const P = 0x0f0000;
    const f = (usage: number, size: number, min = 0, max = 2 ** size - 1) => ({ usages: [P | usage], reportSize: size, reportCount: 1, logicalMinimum: min, logicalMaximum: max });
    const rep = (reportId: number, items: HidReport['items']): HidReport => ({ reportId, items });
    const col = (usage: number, out: HidReport[], feat: HidReport[] = []) => ({ usagePage: 0x0f, usage, children: [], outputReports: out, featureReports: feat });
    const type = { usages: [P | 0x26, P | 0x27], isArray: true, reportSize: 8, reportCount: 1, logicalMinimum: 1, logicalMaximum: 2 };
    const op = { usages: [P | 0x79, P | 0x7a, P | 0x7b], isArray: true, reportSize: 8, reportCount: 1, logicalMinimum: 1, logicalMaximum: 3 };
    const d = device({
      collections: [{ usagePage: 1, usage: 4, outputReports: [], featureReports: [], children: [
        col(0x21, [rep(1, [f(0x22, 8, 1, 40), type, f(0x50, 16, 0, 32767), f(0x52, 8, 0, 255)])]),
        col(0x73, [rep(5, [f(0x22, 8, 1, 40), f(0x70, 16, -10000, 10000)])]),
        col(0x77, [rep(10, [f(0x22, 8, 1, 40), op, f(0x7c, 8, 0, 255)])]),
        col(0xab, [], [rep(17, [type])]),
        col(0x89, [], [rep(18, [f(0x22, 8, 1, 40), f(0x8b, 8), f(0xac, 16)])]),
      ] }],
    });
    const m = motorOf(d)!;
    await m.start(540);
    await m.push(-0.5);
    expect(d.sent).toEqual([
      [17, [1]],
      [1, [3, 1, 0xff, 0x7f, 255]],
      [5, [3, 0, 0]],
      [10, [3, 1, 1]],
      [5, [3, 0x78, 0xec]], // −5000 en complément à deux
    ]);
  });

  it('un champ de moins d’un octet tombe au bon endroit', () => {
    const r: HidReport = { reportId: 1, items: [{ isConstant: true, reportSize: 3, reportCount: 1 }, { usages: [0x0f0070], reportSize: 4, reportCount: 1, logicalMinimum: 0, logicalMaximum: 15 }] };
    expect([...pack(r, { 0x70: 9 })]).toEqual([9 << 3]);
  });
});
