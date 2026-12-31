import * as THREE from 'three';
import { Gloss } from './gloss';
import { GLOW } from './hdr';

/**
 * Reflets de la carrosserie. Les alentours réels de la voiture (rue, façades, ciel, circulation) sont photographiés depuis son centre, une face du
 * cube à la fois, et chaque face est aussitôt filtrée pour tous les degrés de poli. Le travail est donc le même à chaque fois : pas de grosse image
 * qui revient toutes les secondes et fait hoqueter le jeu. La peinture renvoie l'immeuble devant lequel on passe, et s'assombrit à l'ombre.
 */
export class Surround {
  enabled = true;
  /** Une face toutes les `every` images : la rue qui se reflète n'a pas besoin de soixante photos par seconde. */
  every = 1;
  /** Portée de la photo (m). */
  set far(m: number) {
    this.gloss.far = m;
  }
  private turn = 0;
  private readonly gloss: Gloss;
  private face = 0;
  private age = 9;
  /** Les six faces sont prêtes. */
  private ready = false;
  private on = false;
  private readonly worn: { m: THREE.MeshStandardMaterial; k: number }[] = [];
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private readonly from = new THREE.Vector3();

  constructor(r: THREE.WebGLRenderer, private root: THREE.Object3D) {
    this.gloss = new Gloss(r, 128, 480, [GLOW]);
  }

  /** Matières de la voiture qui liront ces reflets (à rappeler si la voiture change). */
  collect(root = this.root): void {
    this.root = root;
    if (this.on) this.wear(null, 1);
    this.last.set(1e9, 0, 0);
    this.age = 9;
    this.ready = false;
    this.worn.length = 0;
    const seen = new Set<THREE.Material>();
    this.root.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      for (const q of m ? (Array.isArray(m) ? m : [m]) : []) {
        const s = q as THREE.MeshStandardMaterial;
        if (!s.isMeshStandardMaterial || seen.has(s)) continue;
        seen.add(s);
        this.worn.push({ m: s, k: s.envMapIntensity });
      }
    });
  }

  /** @param usable faux en vue technique ou dans une brume épaisse : on revient au ciel seul. @param gain force de la lumière d'ambiance. */
  update(dt: number, scene: THREE.Scene, pos: THREE.Vector3, usable: boolean, gain: number): void {
    if (this.given) return;
    if (!this.enabled || !usable) {
      if (this.on) this.wear(null, gain);
      this.ready = false;
      this.face = 0;
      this.age = 9;
      return;
    }
    this.age += dt;
    // à l'arrêt, une photo par seconde suffit ; en roulant, elles s'enchaînent
    if (this.face === 0 && this.ready) {
      if (this.age < (this.last.distanceTo(pos) > 0.6 ? 0 : 1.2)) return;
      if (this.on) this.wear(this.gloss.texture, gain);
    }
    if (this.ready && ++this.turn % this.every) return;
    if (this.face === 0) {
      this.last.copy(pos);
      this.age = 0;
    }
    this.from.set(pos.x, pos.y + 0.15, pos.z);
    // première photo : tout d'un coup, pour ne pas attendre
    if (!this.ready) this.face = 0;
    this.shoot(scene, this.ready ? 1 : 6);
    if (!this.ready) {
      this.ready = true;
      this.wear(this.gloss.texture, gain);
    }
  }

  /** Photographie `n` faces sans la voiture. */
  private shoot(scene: THREE.Scene, n: number): void {
    const was = this.root.visible;
    this.root.visible = false;
    this.gloss.shoot(scene, this.from, this.face, n);
    this.root.visible = was;
    this.face = (this.face + n) % 6;
  }

  private given = false;
  /** Reflets fixés d'avance (atelier du garage) ; `null` : on revient aux photos de la rue. */
  fix(t: THREE.Texture | null, gain: number): void {
    this.given = t !== null;
    this.wear(t, gain);
    if (t) return;
    this.last.set(1e9, 0, 0);
    this.ready = false;
    this.age = 9;
  }

  private wear(t: THREE.Texture | null, gain: number): void {
    this.on = t !== null;
    for (const { m, k } of this.worn) {
      m.envMap = t;
      m.envMapIntensity = t ? k * gain : k;
    }
  }
}
