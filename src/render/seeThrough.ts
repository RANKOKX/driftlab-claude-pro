import * as THREE from 'three';

/**
 * « Voir à travers » : un plan traverse la voiture de l'avant vers l'arrière. Derrière lui, la vraie carrosserie ; devant lui, sa radiographie et la
 * mécanique au travail. Ce sont les mêmes pièces dans les deux cas : 0 = voiture fermée, 1 = vue technique.
 */
export class SeeThrough {
  /** Position affichée, et position voulue (0 à 1) : le plan glisse de l'une à l'autre. */
  value = 0;
  target = 0;
  /** Plans dans le repère du monde (la carte graphique découpe là) : `solid` garde l'arrière, `ghost` garde l'avant. */
  private readonly solid = [new THREE.Plane(new THREE.Vector3(-1, 0, 0), 100)];
  private readonly ghost = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 100)];
  private readonly s = new THREE.Plane();
  private readonly pairs: { mesh: THREE.Mesh; ghost: THREE.Mesh }[] = [];

  /** @param reach encombrement de la voiture : la coupe part devant le pare-chocs et finit derrière la malle. */
  constructor(private readonly reach: { front: number; rear: number }) {}

  /** Abscisse du plan de coupe (repère châssis, m). */
  get x(): number {
    const { front, rear } = this.reach;
    return front - (rear + 0.13 + front) * this.value;
  }

  get open(): boolean {
    return this.value > 0.002;
  }

  get full(): boolean {
    return this.value > 0.998;
  }

  /** Matière réelle : coupée par le plan. Le plan existe dès le départ (hors de la voiture), sinon l'ouvrir ferait recompiler toutes les matières. */
  clip<T extends THREE.Material>(mat: T): T {
    mat.clippingPlanes = this.solid;
    mat.clipShadows = true;
    return mat;
  }

  /** Radiographie posée sur une pièce : elle la suit partout et n'apparaît que devant le plan. */
  addGhost(mesh: THREE.Mesh, mat: THREE.Material): void {
    mat.clippingPlanes = this.ghost;
    const g = new THREE.Mesh(mesh.geometry, mat);
    g.renderOrder = 6;
    g.visible = false;
    mesh.add(g);
    this.pairs.push({ mesh, ghost: g });
  }

  /** @returns vrai si l'affichage a changé d'état (fermé, coupé ou entièrement transparent). */
  update(dt: number, root: THREE.Object3D): boolean {
    const was = this.state;
    const d = this.target - this.value;
    this.value = Math.abs(d) < 0.0015 ? this.target : this.value + d * (1 - Math.exp(-dt * 6.5));
    const x = this.open ? this.x : 100;
    this.solid[0].copy(this.s.setComponents(-1, 0, 0, x)).applyMatrix4(root.matrixWorld);
    this.ghost[0].copy(this.s.setComponents(1, 0, 0, this.full ? 100 : -x)).applyMatrix4(root.matrixWorld);
    return was !== this.state;
  }

  /** Affiche les copies radiographiées pendant que le plan est au milieu de la voiture. */
  showGhosts(on: boolean): void {
    for (const p of this.pairs) p.ghost.visible = on;
  }

  private get state(): number {
    return this.full ? 2 : this.open ? 1 : 0;
  }
}
