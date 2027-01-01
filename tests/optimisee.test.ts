import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferAttribute, BufferGeometry } from 'three';
import { evenTire } from '../src/render/evenTire';
import { nudge, shrink } from '../src/ui/fit';
import { DEVICES, LEVELS, THRIFT, askedDevice, askedLean, deviceOf, leanEdition } from '../src/ui/lean';
import { PICTURES, draw } from '../src/ui/loading';
import { LEAN_PRESETS, PRESETS } from '../src/ui/settings';

afterEach(() => vi.unstubAllGlobals());

describe('version optimisée', () => {
  it('« Haut » est la qualité Basse, et chaque qualité demande plus que celle d’en dessous', () => {
    for (const [k, v] of Object.entries(PRESETS.basse)) expect(LEAN_PRESETS.haut[k as keyof typeof PRESETS.basse]).toBe(v);
    const [bas, moyen, haut] = LEVELS.map((l) => THRIFT[l.id]);
    for (const [a, b] of [[bas, moyen], [moyen, haut]]) {
      expect(b.work).toBeGreaterThan(a.work);
      expect(b.mesh).toBeGreaterThan(a.mesh);
      for (const k of ['pixels', 'share', 'fine', 'cars', 'rain', 'smoke'] as const) expect(b[k]).toBeGreaterThanOrEqual(a[k]);
      expect(b.panels).toBeLessThan(a.panels);
    }
  });
  it('le lien direct est compris, et une qualité inconnue est oubliée', () => {
    expect(askedLean('?version=optimisee&qualite=bas')).toBe('bas');
    expect(askedLean('?version=optimisee&qualite=ultra')).toBe(null);
    expect(askedLean('?version=general')).toBe(undefined);
  });
  it('l’appareil choisi après la qualité décide des commandes, pas de la qualité', () => {
    expect(DEVICES.map((d) => d.id)).toEqual(['ordinateur', 'tactile']);
    vi.stubGlobal('screen', { width: 844, height: 390 });
    expect([leanEdition('ordinateur'), leanEdition('tactile')]).toEqual(['general', 'telephone']);
    vi.stubGlobal('screen', { width: 1180, height: 820 });
    expect([leanEdition('ordinateur'), leanEdition('tactile')]).toEqual(['general', 'tablette']);
    expect((['general', 'telephone', 'tablette'] as const).map(deviceOf)).toEqual(['ordinateur', 'tactile', 'tactile']);
    const link = '?version=optimisee&qualite=haut&appareil=';
    expect([askedDevice(`${link}tactile`), askedDevice(`${link}choisir`), askedDevice(`${link}grille-pain`), askedDevice('?version=optimisee')]).toEqual(['tactile', 'choisir', null, null]);
    expect(askedLean(`${link}tactile`)).toBe('haut');
  });
  it('un pneu à peu de facettes est parfaitement rond, et un pneu rangé autrement n’est pas touché', () => {
    const [cols, rows] = [25, 6];
    const make = (shuffle: boolean): BufferGeometry => {
      const d: number[] = [];
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < rows; j++) {
          const r = 0.33 - (((i % (cols - 1)) * 7 + j) % 3) * 0.004;
          const a = (2 * Math.PI * i) / (cols - 1);
          d.push(r * Math.cos(a), r * Math.sin(a), (shuffle ? i + j : j) * 0.04);
        }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(d), 3));
      const ix: number[] = [];
      for (let i = 0; i < cols - 1; i++) for (let j = 0; j < rows - 1; j++) ix.push(i * rows + j, (i + 1) * rows + j, i * rows + j + 1);
      return g.setIndex(ix);
    };
    const gap = (g: BufferGeometry): number => {
      const p = g.getAttribute('position');
      const r = Array.from({ length: p.count }, (_, k) => Math.hypot(p.getX(k), p.getY(k)));
      return Math.max(...r) - Math.min(...r);
    };
    expect(gap(evenTire(make(false), cols, rows))).toBeLessThan(1e-5);
    expect(gap(evenTire(make(true), cols, rows))).toBeGreaterThan(0.007);
  });
});

describe('fenêtres et chargement', () => {
  it('une fenêtre trop grande est réduite juste assez, et ramenée à l’écran', () => {
    const phone = { left: 8, top: 8, right: 780, bottom: 382 };
    expect(shrink(500, 300, phone)).toBe(1);
    expect(shrink(980, 680, phone)).toBeCloseTo(374 / 680, 6);
    expect(nudge(100, 400, 8, 780)).toBe(0);
    expect(nudge(-40, 300, 8, 780)).toBe(48);
    expect(nudge(500, 820, 8, 780)).toBe(-40);
  });
  it('les dix images passent toutes avant qu’une seule ne revienne, jamais deux fois de suite la même', () => {
    let left: number[] = [];
    let last = 0;
    const seen: number[] = [];
    for (let i = 0; i < 400; i++) {
      const [n, rest] = draw(left, last);
      expect(n).not.toBe(last);
      seen.push(n);
      [left, last] = [rest, n];
    }
    expect(new Set(seen.slice(0, PICTURES - 1)).size).toBe(PICTURES - 1);
    expect(new Set(seen).size).toBe(PICTURES);
  });
});
