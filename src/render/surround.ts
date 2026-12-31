import * as THREE from 'three';
import { GLOW } from './hdr';

/**
 * Reflets de la carrosserie. Les alentours réels de la voiture (rue, façades, ciel, circulation) sont photographiés depuis son centre, une face du
 * cube par image, puis filtrés pour chaque degré de poli. La peinture renvoie donc l'immeuble devant lequel on passe, et s'assombrit à l'ombre.
 */
export class Surround {
  enabled = true;
  /** Une face toutes les `every` images : la rue qui se reflète n'a pas besoin de soixante photos par seconde. */
  every = 1;
  private turn = 0;
  private readonly cube: THREE.WebGLCubeRenderTarget;
  private readonly cams: THREE.PerspectiveCamera[] = [];
  private readonly pmrem: THREE.PMREMGenerator;
  private out: THREE.WebGLCubeRenderTarget | null = null;
  private face = 0;
  private age = 0;
  private on = false;
  private readonly worn: { m: THREE.MeshStandardMaterial; k: number }[] = [];
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private readonly from = new THREE.Vector3();

  constructor(private readonly r: THREE.WebGLRenderer, private root: THREE.Object3D) {
    this.cube = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: true });
    this.pmrem = new THREE.PMREMGenerator(r);
    // six caméras à angle droit, orientées comme les faces d'un cube de réflexion
    const rig = new THREE.CubeCamera(0.12, 480, this.cube);
    rig.coordinateSystem = r.coordinateSystem;
    rig.updateCoordinateSystem();
    for (const c of rig.children) {
      const cam = c as THREE.PerspectiveCamera;
      cam.layers.set(0);
      cam.layers.enable(GLOW);
      this.cams.push(cam);
    }
    this.rig = rig;
  }
  private readonly rig: THREE.CubeCamera;

  /** Matières de la voiture qui liront ces reflets (à rappeler si la voiture change). */
  collect(root = this.root): void {
    this.root = root;
    if (this.on) this.wear(null, 1);
    this.last.set(1e9, 0, 0);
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
    const want = this.enabled && usable;
    if (!want) {
      if (this.on) this.wear(null, gain);
      this.face = 0;
      this.age = 9;
      return;
    }
    this.age += dt;
    // à l'arrêt, une photo par seconde suffit ; en roulant, elles s'enchaînent
    if (this.face === 0) {
      if (this.out && this.age < (this.last.distanceTo(pos) > 0.6 ? 0.1 : 1.2)) return;
      this.from.set(pos.x, pos.y + 0.15, pos.z);
      this.last.copy(pos);
      this.age = 0;
    }
    const { r, root } = this;
    if (this.out && ++this.turn % this.every) return;
    // première photo : tout d'un coup, pour ne pas attendre
    const n = this.out ? 1 : 6;
    const was = root.visible;
    const sh = r.shadowMap.autoUpdate;
    root.visible = false;
    r.shadowMap.autoUpdate = false;
    this.rig.position.copy(this.from);
    this.rig.updateMatrixWorld(true);
    for (let i = 0; i < n; i++) {
      r.setRenderTarget(this.cube, this.face);
      this.cube.texture.generateMipmaps = this.face === 5;
      r.render(scene, this.cams[this.face]);
      this.face++;
    }
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = sh;
    root.visible = was;
    if (this.face < 6) return;
    this.face = 0;
    this.out = this.pmrem.fromCubemap(this.cube.texture, this.out);
    this.wear(this.out.texture, gain);
  }

  private given = false;
  /** Reflets fixés d'avance (atelier du garage) ; `null` : on revient aux photos de la rue. */
  fix(t: THREE.Texture | null, gain: number): void {
    this.given = t !== null;
    this.wear(t, gain);
    if (!t) this.last.set(1e9, 0, 0);
  }

  private wear(t: THREE.Texture | null, gain: number): void {
    this.on = t !== null;
    for (const { m, k } of this.worn) {
      m.envMap = t;
      m.envMapIntensity = t ? k * gain : k;
    }
  }
}
