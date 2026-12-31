import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { smoothstep } from '../sim/math';

function blobTexture(w: number, h: number, core: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  // rectangle arrondi flou : noyau sombre + pénombre
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x / (w - 1)) * 2 - 1;
      const v = (y / (h - 1)) * 2 - 1;
      const d = Math.pow(Math.pow(Math.abs(u), 3.2) + Math.pow(Math.abs(v), 3.2), 1 / 3.2); // super-ellipse
      const a = 1 - smoothstep(core, 1, d);
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
      img.data[i + 3] = a * 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Ombre de contact : occlusion ambiante sous la caisse et à chaque pneu, que l'ombre portée du soleil (floue, décalée par
 * l'inclinaison de la lumière) ne donne pas. Suit la voiture, s'estompe quand elle décolle.
 */
export class ContactShadow {
  readonly group = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly tires: THREE.Mesh[] = [];
  private readonly mat: THREE.MeshBasicMaterial[] = [];
  private readonly fwd = new THREE.Vector3();

  constructor() {
    const mk = (tex: THREE.Texture, sx: number, sz: number, opacity: number): THREE.Mesh => {
      const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      this.mat.push(m);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
      mesh.rotation.x = -Math.PI / 2;
      mesh.scale.set(sx, sz, 1);
      mesh.renderOrder = 2;
      this.group.add(mesh);
      return mesh;
    };
    this.body = mk(blobTexture(256, 128, 0.35), 5.4, 2.6, 0.5);
    const tireTex = blobTexture(64, 128, 0.2);
    for (let i = 0; i < 4; i++) this.tires.push(mk(tireTex, 0.5, 1.05, 0.55));
  }

  /** Renfort quand les ombres portées sont coupées : la voiture reste posée au sol. */
  gain = 1;
  private readonly n = new THREE.Vector3();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  /** Couche une tache sur le sol de normale `n`, tournée vers `f`. */
  private lay(mesh: THREE.Mesh, f: THREE.Vector3): void {
    this.x.copy(f).addScaledVector(this.n, -f.dot(this.n)).normalize();
    this.y.crossVectors(this.n, this.x);
    mesh.quaternion.setFromRotationMatrix(this.m.makeBasis(this.x, this.y, this.n));
  }

  /** `groundY` : hauteur du sol sous la voiture. Les taches suivent la pente, relevée aux quatre pneus. */
  update(v: Vehicle, pos: THREE.Vector3, quat: THREE.Quaternion, groundY = 0): void {
    this.fwd.set(1, 0, 0).applyQuaternion(quat);
    this.n.set(0, 1e-4, 0);
    for (const c of v.corners) if (c.inContact && c.normal.y > 0.7) this.n.add(c.normal);
    this.n.normalize();
    const s = v.spec;
    this.body.scale.set((s.length / 4.6) * 5.4, (s.width / 1.96) * 2.6, 1);
    const clearance = Math.max(pos.y - groundY - s.cgHeight + 0.015, 0);
    const k = 1 - smoothstep(0.1, 1.2, clearance);
    this.body.position.set(pos.x, groundY, pos.z).addScaledVector(this.n, 0.012);
    this.lay(this.body, this.fwd);
    this.mat[0].opacity = 0.5 * k * this.gain;
    v.corners.forEach((c, i) => {
      const m = this.tires[i];
      const on = c.inContact;
      m.visible = on;
      if (!on) return;
      m.position.copy(c.contact).addScaledVector(this.n, 0.014);
      this.lay(m, this.fwd);
      m.rotateZ(c.steer);
      m.scale.set(1.0, c.axle.tire.width * 1.4, 1); // 1 m dans le sens de la marche, un peu plus large que le pneu
      this.mat[i + 1].opacity = 0.55 * smoothstep(0, 600, c.fn);
    });
  }
}
