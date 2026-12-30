import * as THREE from 'three';

/** Flèches d'effort et de couple : affichage voulu dans les réglages. */
export const ARROWS = { on: true };

/** Systèmes que la vue technique sait isoler. */
export type Tag = System | 'only';
export type System = 'ensemble' | 'chaine' | 'moteur' | 'traction' | 'carburant' | 'electricite' | 'refroidissement' | 'freins' | 'transmission' | 'direction' | 'chassis' | 'carrosserie';
export const SYSTEMS: System[] = ['ensemble', 'chaine', 'moteur', 'traction', 'carburant', 'electricite', 'refroidissement', 'freins', 'transmission', 'direction', 'chassis', 'carrosserie'];

/**
 * Mise en évidence d'un système : ses pièces gardent leur matière, toutes les autres deviennent une radiographie très discrète
 * (elles restent là pour situer le système dans la voiture, sans le cacher).
 */
export class Focus {
  current: System | null = null;
  private readonly meshes: THREE.Mesh[] = [];

  constructor(private readonly dim: THREE.Material) {}

  /** Rattache toutes les pièces d'un objet à un ou plusieurs systèmes. `hide` : la pièce disparaît (au lieu de s'estomper) hors sujet. */
  tag<T extends THREE.Object3D>(obj: T, systems: Tag[], hide = false): T {
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.sys) return;
      m.userData.sys = systems;
      m.userData.mat = m.material;
      m.userData.hide = hide;
      m.userData.off = false;
      this.meshes.push(m);
    });
    return obj;
  }

  /** Change la matière d'une pièce (ex. pignon engagé) sans perturber l'estompage en cours. */
  setMaterial(m: THREE.Mesh, mat: THREE.Material): void {
    if (m.userData.mat === mat) return;
    m.userData.mat = mat;
    if (!m.userData.dimmed) m.material = mat;
  }

  /** `also` : un second système laissé bien visible (la batterie de traction à côté du circuit 12 V, par exemple). */
  apply(sys: System | null, also: System | null = null): void {
    this.current = sys;
    for (const m of this.meshes) {
      const list = m.userData.sys as Tag[];
      // la vue « chaîne » réunit tout ce qui transforme l'essence en mouvement
      const chain = sys === 'chaine' && (list.includes('moteur') || list.includes('transmission') || list.includes('carburant') || list.includes('traction'));
      // « only » : flèches d'effort, visibles seulement dans leurs vues
      const on = list.includes('only') ? sys !== null && list.includes(sys) : sys === null || sys === 'ensemble' || chain || list.includes(sys) || (also !== null && list.includes(also));
      m.userData.dimmed = !on;
      if (m.userData.hide) {
        m.userData.off = !on;
        m.visible = on;
      } else m.material = on ? (m.userData.mat as THREE.Material) : this.dim;
      if (m.userData.cast === undefined) m.userData.cast = m.castShadow;
      m.castShadow = on && (m.userData.cast as boolean);
    }
  }
}

/** Billes qui circulent le long d'une conduite ou d'un câble : leur vitesse et leur sens viennent de la simulation. */
export class FlowLine {
  readonly mesh: THREE.InstancedMesh;
  readonly length: number;
  private readonly table: THREE.Vector3[];
  private readonly n: number;
  private s = 0;
  private static readonly m = new THREE.Matrix4();

  constructor(curve: THREE.Curve<THREE.Vector3>, private readonly spacing: number, radius: number, mat: THREE.Material) {
    this.length = curve.getLength();
    this.table = curve.getSpacedPoints(160);
    this.n = Math.max(1, Math.floor(this.length / spacing));
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(radius, 10, 8), mat, this.n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  /** Avance les billes de `ds` mètres (négatif = sens inverse) ; `on` : il y a un débit. */
  update(ds: number, on: boolean): void {
    this.mesh.visible = on && !this.mesh.userData.off;
    if (!this.mesh.visible) return;
    this.s = (((this.s + ds) % this.spacing) + this.spacing) % this.spacing;
    const N = this.table.length - 1;
    for (let i = 0; i < this.n; i++) {
      const u = Math.min(((i * this.spacing + this.s) / this.length) * N, N - 1e-4);
      const k = Math.floor(u);
      const f = u - k;
      const a = this.table[k];
      const b = this.table[k + 1];
      FlowLine.m.makeTranslation(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
      this.mesh.setMatrixAt(i, FlowLine.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export const tubeOf = (curve: THREE.Curve<THREE.Vector3>, r: number, seg = 60): THREE.TubeGeometry => new THREE.TubeGeometry(curve, seg, r, 8, false);
export const curveOf = (...p: [number, number, number][]): THREE.CatmullRomCurve3 => new THREE.CatmullRomCurve3(p.map((q) => new THREE.Vector3(...q)), false, 'catmullrom', 0.25);
