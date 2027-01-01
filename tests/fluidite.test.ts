import { describe, expect, it } from 'vitest';
import { Object3D, PerspectiveCamera, Quaternion, Vector3, Group, Mesh, SpotLight } from 'three';
import { Faults } from '../src/faults';
import { Dolly, type Shot } from '../src/render/dolly';
import { Pace, screenPeriod } from '../src/render/pace';
import { Turns } from '../src/render/turns';
import { without } from '../src/render/without';

describe('régularité de l’image', () => {
  it('la fréquence de l’écran se retrouve dans des intervalles irréguliers', () => {
    for (const hz of [60, 75, 100, 144, 165, 240]) {
      const P = 1000 / hz;
      // une image sur sept manque un rafraîchissement, et l'heure tremble d'un vingtième
      const gaps = Array.from({ length: 120 }, (_, i) => P * (i % 7 === 0 ? 2 : 1) + 0.05 * P * Math.sin(i * 2.4));
      expect(Math.abs(1000 / screenPeriod(gaps) / hz - 1)).toBeLessThan(0.02);
    }
  });
  it('le temps simulé avance d’un pas égal alors que l’heure du navigateur tremble', () => {
    const p = new Pace();
    p.period = 10;
    p.known = true;
    p.rest(1e9);
    let t = 1000;
    p.tick(t);
    p.step(t);
    let [worst, sum] = [0, 0];
    for (let i = 1; i <= 400; i++) {
      t = 1000 + 10 * i;
      const now = t + 1.5 * Math.sin(i * 1.7);
      p.tick(now);
      const dt = p.step(now) * 1000;
      worst = Math.max(worst, Math.abs(dt - 10));
      sum += dt;
    }
    expect(worst).toBeLessThan(0.5);
    expect(Math.abs(sum - 4000)).toBeLessThan(20);
  });
  it('les travaux irréguliers tiennent leur rythme et se partagent les images', () => {
    const turns = new Turns<'a' | 'b' | 'c'>();
    const n = { a: 0, b: 0, c: 0 };
    let most = 0;
    for (let i = 0; i < 1000; i++) {
      turns.next(0.01, { a: 0.05, b: 0.05, c: 0.04 });
      const now = (['a', 'b', 'c'] as const).filter((k) => turns.has(k));
      for (const k of now) n[k]++;
      if (i > 2) most = Math.max(most, now.length);
    }
    expect(most).toBe(1);
    expect(n.a).toBeGreaterThan(180);
    expect(n.c).toBeGreaterThan(225);
  });
});

describe('caméra et pannes', () => {
  const shots: Shot[] = [
    { target: [0.1, -0.12, 0], az: 36, el: 8, dist: 7 },
    { target: [1.3, -0.16, 0.72], az: 72, el: 3, dist: 1.75 },
    { target: [-2, 0, 0], az: 158, el: 7, dist: 3.4 },
  ];
  it('même si la caméra du jeu n’obéit pas, le point de vue demandé est atteint', () => {
    const cam = new PerspectiveCamera(50, 1.78, 0.05, 100);
    const pos = new Vector3(3, 0.5, 2);
    const quat = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 1.1);
    const dolly = new Dolly();
    for (const s of shots) {
      cam.position.set(9, 3, 9);
      cam.lookAt(pos);
      dolly.go(s, false, cam, pos, quat);
      const shown = new Vector3();
      for (let i = 0; i < 120; i++) {
        dolly.update(1 / 60, cam, pos, quat);
        shown.copy(cam.position);
        dolly.restore(cam);
      }
      const goal = new Vector3(s.target[0], s.target[1], s.target[2]).applyQuaternion(quat).add(pos);
      expect(Math.abs(shown.distanceTo(goal) - s.dist)).toBeLessThan(0.02);
    }
  });
  it('une étape qui échoue n’arrête pas les autres, et cesse d’être tentée', () => {
    const f = new Faults();
    let tries = 0;
    for (let i = 0; i < 20; i++) f.run('essai', () => {
      tries++;
      throw new Error('cassé');
    });
    expect(tries).toBe(5);
    expect(f.list[0].text).toContain('cassé');
    f.retry();
    expect(f.run('essai', () => undefined)).toBe(true);
  });
  it('cacher la voiture ne cache pas ses phares, et tout revient en place', () => {
    const root = new Group();
    const body = new Mesh();
    const beam = new SpotLight();
    root.add(body, beam, new Object3D());
    without(root, () => {
      expect(root.visible).toBe(true);
      expect(body.visible).toBe(false);
      expect(beam.visible).toBe(true);
    });
    expect(body.visible).toBe(true);
  });
});
