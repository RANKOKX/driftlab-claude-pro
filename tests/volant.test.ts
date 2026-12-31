import { describe, expect, it } from 'vitest';
import { homing, shape } from '../src/input/force';
import { motorOf, pack, type HidDevice, type HidReport } from '../src/input/hidForce';
import { Learner, Nod, Sweep, Wheel, blankProfile, isGamepad, match, rangeOf, read, readProfile, readSteer, steerOf, type PadState, type WheelProfile } from '../src/input/wheel';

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

  /** Suit une étape de butée, position par position. */
  const go = (xs: number[], pedal: number[] = []): ReturnType<Sweep['ends']> => {
    const w = new Sweep([pad([xs[0], 1])]);
    xs.forEach((x, k) => w.track([pad([x, pedal[k] ?? 1])]));
    return w.ends([pad([xs[xs.length - 1], pedal[xs.length - 1] ?? 1])]);
  };
  it('butées : aussi lentement que le joueur veut, même volant relâché avant de valider', () => {
    const left = go([0, -0.3, -0.3, -0.3, -0.6, -0.97]);
    expect(steerOf(left, go([-0.97, -0.2, 0.5, 0.98]))).toEqual({ dev: 0, n: 0, left: -0.97, right: 0.98, center: 0.0050000000000000044 });
    // le ressort l'a ramené au milieu, ou le joueur s'est d'abord trompé de côté
    expect(go([0, -0.5, -0.97, -0.4, 0])[0][0].at).toBe(-0.97);
    expect(go([0, 0.6, 1, 0, -0.97])[0][0].at).toBe(-0.97);
    expect(go([-1, -0.5, -1])[0][0].at).toBe(-1); // déjà en butée au départ
    // une pédale frôlée pendant l'étape n'est pas prise pour le volant
    expect(steerOf(go([0, -0.5, -0.9], [1, -1, 1]), go([-0.9, 0, 0.9]))?.n).toBe(0);
    expect(steerOf(left, go([0, -0.5, -0.97]))).toBeNull(); // deux fois le même côté
  });

  it('un quart de tour donne la rotation totale ; un bouton doit être gardé appuyé pour valider', () => {
    expect([rangeOf(0.1), rangeOf(0.085), rangeOf(0.33), rangeOf(0.01)]).toEqual([900, 1080, 270, null]);
    const nod = new Nod();
    expect(nod.update([pad([0], [3])], 1)).toBe(false); // déjà enfoncé en arrivant
    expect(nod.update([pad([0], [3, 5])], 0.3)).toBe(false);
    expect(nod.update([pad([0], [3, 5])], 0.5)).toBe(true);
  });

  it('volant en mode manette ou en mode force', () => {
    expect(isGamepad({ ...pad([0]), id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)' })).toBe(true);
    expect(isGamepad({ ...pad([0]), id: 'Racing Wheel (Vendor: 11ff Product: 1212)' })).toBe(false);
    expect(match(['Racing Wheel (Vendor: 11ff Product: 1212)'], [{ ...pad([0.3]), id: '11ff-1212-Racing Wheel' }])[0]?.axes[0]).toBe(0.3);
  });

  it('boutons et croix directionnelle', () => {
    const l = new Learner([pad([0, 3.2857], [2])]);
    expect(l.press([pad([0, 3.2857], [2])])).toBeNull(); // déjà enfoncé au départ
    expect(l.press([pad([0, 3.2857], [5])])).toEqual({ kind: 'bouton', dev: 0, n: 5 });
    expect(new Learner([pad([0, 3.2857])]).press([pad([0, -1])])).toEqual({ kind: 'cran', dev: 0, n: 1, at: -1 });
  });
});

describe('retour de force', () => {
  it('retour au centre : pousse vers le milieu en roulant, libre à l’arrêt, en marche arrière et en dérapage', () => {
    expect(homing(1, 2.4, 14, 0)).toBeLessThan(-0.5);
    expect(homing(-1, 2.4, 14, 0)).toBeCloseTo(-homing(1, 2.4, 14, 0), 6);
    expect(homing(1, 2.4, 5, 0, 1)).toBeLessThan(1.5 * homing(1, 2.4, 5, 0, 0)); // à la relance, il revient plus tôt et plus fort
    expect(Math.abs(homing(2.4, 2.4, 30, 0, 1))).toBeLessThanOrEqual(1);
    expect(Math.abs(homing(2, 2.4, 14, 0))).toBeGreaterThan(Math.abs(homing(0.3, 2.4, 14, 0)));
    for (const [turn, speed, slide] of [[0, 14, 0], [1, 0, 0], [1, -5, 0], [1, 14, 0.5]]) expect(Math.abs(homing(turn, 2.4, speed, slide))).toBe(0);
  });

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
      [10, [1, 3, 0]], // ressort propre du volant : arrêté
      [10, [2, 3, 0]],
      [1, [3, 1, 0xff, 0xff, 255]], // durée : sans fin
      [5, [3, 0, 0]],
      [10, [3, 1, 1]],
      [5, [3, 0x78, 0xec]], // −5000 en complément à deux
    ]);
    // onglet quitté puis repris : le moteur s'arrête, puis repart au premier ordre
    d.sent.length = 0;
    await m.stop();
    await m.push(0.5);
    expect(d.sent).toEqual([[5, [3, 0, 0]], [10, [3, 3, 0]], [5, [3, 0x88, 0x13]], [10, [3, 1, 1]]]);
  });

  it('Windows : tout est à plat dans une seule collection, listes dans le désordre et bornes fausses', async () => {
    const P = 0x0f0000;
    const f = (usage: number, size: number, min = 0, max = 2 ** size - 1) => ({ usages: [usage], reportSize: size, reportCount: 1, logicalMinimum: min, logicalMaximum: max });
    const list = (...u: number[]) => ({ usages: u.map((x) => P | x), isArray: true, reportSize: 8, reportCount: 1, logicalMinimum: u.length, logicalMaximum: 0 });
    const d = device({
      collections: [{
        usagePage: 1, usage: 4, children: [],
        outputReports: [
          { reportId: 1, items: [f(P | 0x22, 8, 1, 40), list(0x43, 0x26, 0x27, 0x31), f(P | 0x50, 16, 0, 32767), f(P | 0x53, 8, 1, 8), f(0x010030, 1, 1, 0), f(P | 0x56, 1, 1, 0), { isConstant: true, reportSize: 6, reportCount: 1 }, f(0x0a0001, 8, 0, 255), f(0x0a0002, 8, 0, 255), f(0x0a0001, 16), f(0x0a0002, 16)] },
          { reportId: 4, items: [f(P | 0x22, 8, 1, 40), f(P | 0x70, 16, 0, 10000), f(P | 0x6f, 16, -10000, 10000), f(P | 0x72, 16)] },
          { reportId: 5, items: [f(P | 0x22, 8, 1, 40), f(P | 0x70, 16, -10000, 10000)] },
          { reportId: 10, items: [f(P | 0x22, 8, 1, 40), list(0x7b, 0x79, 0x7a), f(P | 0x7c, 8)] },
          { reportId: 12, items: [list(0x9a, 0x99, 0x98, 0x97)] },
        ],
        featureReports: [],
      }],
    });
    const m = motorOf(d)!;
    await m.start(900);
    expect(d.sent).toEqual([
      [12, [4]], [12, [3]], [12, [1]], // remise à zéro, tout arrêter, moteur sous tension
      [1, [1, 1, 0xff, 0xff, 0, 0b11, 64, 0, 0, 0, 0, 0]], // force constante, sans déclencheur, dans l'axe du volant
      [5, [1, 0, 0]], [10, [1, 1, 1]],
    ]);
  });

  it('force : douce, plafonnée, presque nulle à l’arrêt', () => {
    expect(Math.abs(shape(40, 0))).toBeLessThan(0.1);
    expect(shape(4.5, 20)).toBeCloseTo(0.5, 6);
    expect(shape(-500, 40)).toBeGreaterThan(-1);
  });

  it('un champ de moins d’un octet tombe au bon endroit', () => {
    const r: HidReport = { reportId: 1, items: [{ isConstant: true, reportSize: 3, reportCount: 1 }, { usages: [0x0f0070], reportSize: 4, reportCount: 1, logicalMinimum: 0, logicalMaximum: 15 }] };
    expect([...pack(r, { 0x70: 9 })]).toEqual([9 << 3]);
  });
});
