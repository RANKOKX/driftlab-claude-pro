import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Distant } from '../src/net/distant';
import { Roofline, surveyWalls } from '../src/town/skyline';

/** Un immeuble : une boîte posée au sol. */
const block = (x: number, z: number, wide: number, tall: number, deep: number): THREE.BufferGeometry => new THREE.BoxGeometry(wide, tall, deep).translate(x, tall / 2, z);

describe('ce que les immeubles cachent', () => {
  // une rue bordée d'un seul côté : un immeuble de vingt mètres de haut, à trente mètres
  const roofs = new Roofline(surveyWalls([block(0, 36, 60, 20, 12)], () => 0));
  roofs.update(new THREE.Vector3(0, 2, 0));
  it('un pâté de maisons derrière un immeuble n’est pas dessiné', () => {
    expect(roofs.hides(-8, 8, 70, 86, 9)).toBe(true);
  });
  it('ce qui dépasse, à côté ou au-dessus, l’est toujours', () => {
    // une tour plus haute que la ligne de toits
    expect(roofs.hides(-8, 8, 70, 86, 70)).toBe(false);
    // à côté de l'immeuble, et à moitié derrière lui
    expect(roofs.hides(120, 136, 70, 86, 9)).toBe(false);
    expect(roofs.hides(40, 110, 70, 86, 9)).toBe(false);
    // devant lui
    expect(roofs.hides(-4, 4, 12, 20, 3)).toBe(false);
  });
  it('la ligne de toits suit l’œil', () => {
    roofs.update(new THREE.Vector3(0, 2, 60));
    expect(roofs.hides(-8, 8, 90, 106, 9)).toBe(false);
  });
});

describe('voiture d’un ami vue de loin', () => {
  it('une seule pièce, de la bonne couleur et de la bonne taille, sans l’habitacle, avec ses feux', () => {
    const root = new THREE.Group();
    const paint = new THREE.MeshStandardMaterial({ color: 0xff0000 });
    const seat = new THREE.MeshStandardMaterial({ color: 0x00ff00 });
    const stop = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff0000, emissiveIntensity: 0.2 });
    root.add(new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.2, 1.8, 90, 30, 40), paint), new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5, 9, 9, 9), seat));
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.6, 4, 4, 6), stop);
    lamp.position.set(-2.3, 0.2, 0);
    root.add(lamp);
    root.position.set(100, 3, -40);
    const far = new Distant({ root, stuff: { cabin: new Set([seat]), works: new Set() } });
    const g = far.mesh.geometry;
    g.computeBoundingBox();
    const size = g.boundingBox!.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(4.3);
    expect(size.x).toBeLessThan(4.8);
    expect(size.y).toBeCloseTo(1.2, 1);
    // tirée de la voiture où qu'elle soit : ses points sont comptés depuis son centre
    expect(Math.abs(g.boundingBox!.getCenter(new THREE.Vector3()).y)).toBeLessThan(0.1);
    expect(far.triangles).toBeGreaterThan(200);
    expect(far.triangles).toBeLessThan(0.35 * 2 * 2 * (90 * 30 + 90 * 40 + 30 * 40));
    const color = g.getAttribute('color');
    for (let i = 0; i < color.count; i++) expect(color.getY(i)).toBeLessThan(0.05);
    // il freine : le feu de loin s'allume avec celui de la vraie
    const glow = (far as unknown as { lamps: { to: THREE.Vector3 }[] }).lamps;
    expect(glow).toHaveLength(1);
    stop.emissiveIntensity = 4;
    far.light();
    expect(glow[0].to.x).toBeCloseTo(4, 3);
    far.dispose();
  });
});
