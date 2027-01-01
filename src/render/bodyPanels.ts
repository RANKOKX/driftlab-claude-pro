import * as THREE from 'three';
import type { PanelId } from '../sim/body';
import type { Vehicle } from '../sim/vehicle';
import type { ModelResult } from './carModel';
import type { Deformer } from './deform';
import { keepRest } from './motifs';
import { FOLD, LONG, MESH, thin } from './thin';
import { portsOf } from '../sim/ports';

type Bumper = 'bouclierAV' | 'bouclierAR';
type Part = 'caisse' | PanelId | Bumper | 'vitreG' | 'vitreD' | 'parebrise';

/** Matières noires ou sombres : leur éclairage ne se voit pas. */
const DARK = /^(gap|under|arch|carpet|belt|headliner|dark|frit|seal|plastic|grille|mesh|exhaust|chassis)/i;
/** Matières qui ne bougent jamais avec une portière, même si elles passent dans sa zone. */
const FIXED = /^(gap|under|arch|carpet|seat|belt|headliner|exhaust|pedal|chassis|screen|plastic|wiper|lens|projector|led)/i;

/**
 * Planche de bord, volant, pédales et écrans du modèle : un décor figé. Le poste de conduite fonctionnel (`cockpit.ts`) prend leur place ; sièges,
 * ceintures, tapis et garnitures de portes restent.
 */
function isDecor(name: string, b: THREE.Box3): boolean {
  if (/^(screen|pedal)/i.test(name)) return true;
  const x = (b.min.x + b.max.x) / 2;
  if (/^(dark|speaker|gap)$/i.test(name)) return x > 0.15 && x < 0.4 && b.min.y > 0.05 && b.max.z - b.min.z < 0.2; // fonds des anciennes bouches d'air
  if (!/^(trim|chrome|alu|piano)$/i.test(name)) return false;
  const y = (b.min.y + b.max.y) / 2;
  const z = (b.min.z + b.max.z) / 2;
  const seat = b.max.y < -0.07 && Math.abs(z) > 0.12;
  return x > -0.35 && x < 0.55 && y > -0.26 && y < 0.46 && Math.abs(z) < 0.72 && b.max.x < 0.7 && !seat;
}

/** Bouclier auquel appartient un triangle (centre c) : tout ce qui est devant le coffre avant, ou derrière et sous les feux. */
function bumperOf(c: THREE.Vector3): Bumper | null {
  if (c.x > 1.62 + 0.55 * Math.max(0, c.y + 0.02) && c.y < 0.1) return 'bouclierAV';
  if (c.x < -1.93 && c.y < 0.2) return 'bouclierAR';
  return null;
}

interface Tri {
  part: Part;
  side: 0 | 1;
}

/** Géométrie indexée, dans le repère châssis, sans tampon entrelacé. */
function bake(mesh: THREE.Mesh, inv: THREE.Matrix4): THREE.BufferGeometry {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = src.getAttribute(name);
    if (!a) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
  const n = g.getAttribute('position').count;
  g.setIndex(src.index ? Array.from(src.index.array) : Array.from({ length: n }, (_, i) => i));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
  return g;
}

/** Coupe en deux toutes les arêtes trop longues : la tôle a besoin de sommets pour plier. */
export function refine(g: THREE.BufferGeometry, max: number): THREE.BufferGeometry {
  for (let pass = 0; pass < 4; pass++) {
    const names = Object.keys(g.attributes);
    const data = names.map((k) => Array.from((g.getAttribute(k) as THREE.BufferAttribute).array));
    const size = names.map((k) => g.getAttribute(k).itemSize);
    const P = data[names.indexOf('position')];
    const mid = new Map<string, number>();
    const len = (a: number, b: number): number => Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
    let n = P.length / 3;
    const half = (a: number, b: number): number => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let m = mid.get(key);
      if (m === undefined) {
        m = n++;
        mid.set(key, m);
        data.forEach((d, q) => {
          for (let k = 0; k < size[q]; k++) d.push(0.5 * (d[a * size[q] + k] + d[b * size[q] + k]));
        });
      }
      return m;
    };
    const out: number[] = [];
    const ix = g.index!.array;
    let split = false;
    for (let k = 0; k < ix.length; k += 3) {
      const v = [ix[k], ix[k + 1], ix[k + 2]];
      const long = [0, 1, 2].map((q) => len(v[q], v[(q + 1) % 3]) > max);
      const c = long.filter(Boolean).length;
      if (!c) {
        out.push(...v);
        continue;
      }
      split = true;
      const m = [0, 1, 2].map((q) => (long[q] ? half(v[q], v[(q + 1) % 3]) : -1));
      if (c === 3) out.push(v[0], m[0], m[2], m[0], v[1], m[1], m[2], m[1], v[2], m[0], m[1], m[2]);
      else if (c === 1) {
        const q = long.indexOf(true);
        out.push(v[q], m[q], v[(q + 2) % 3], m[q], v[(q + 1) % 3], v[(q + 2) % 3]);
      } else {
        const q = long.indexOf(false); // arête intacte : q → q+1
        const [a, b, d] = [v[q], v[(q + 1) % 3], v[(q + 2) % 3]];
        const mb = m[(q + 1) % 3];
        const ma = m[(q + 2) % 3];
        out.push(a, b, mb, a, mb, ma, ma, mb, d);
      }
    }
    if (!split) break;
    g = new THREE.BufferGeometry();
    names.forEach((k, q) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(data[q]), size[q])));
    g.setIndex(out);
  }
  const N = g.getAttribute('normal') as THREE.BufferAttribute;
  g.normalizeNormals();
  N.needsUpdate = true;
  return g;
}

/** Morceaux d'un seul tenant : numéro de morceau de chaque triangle et boîte de chacun. */
function islands(g: THREE.BufferGeometry): { of: Uint32Array; box: THREE.Box3[] } {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const ix = g.index!.array;
  const par = Uint32Array.from({ length: p.count }, (_, i) => i);
  const root = (a: number): number => {
    while (par[a] !== a) a = par[a] = par[par[a]];
    return a;
  };
  const seen = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * 4e4)},${Math.round(p.getY(i) * 4e4)},${Math.round(p.getZ(i) * 4e4)}`;
    const j = seen.get(k);
    if (j === undefined) seen.set(k, i);
    else par[root(i)] = root(j);
  }
  for (let k = 0; k < ix.length; k += 3) {
    par[root(ix[k + 1])] = root(ix[k]);
    par[root(ix[k + 2])] = root(ix[k]);
  }
  const id = new Map<number, number>();
  const box: THREE.Box3[] = [];
  const of = new Uint32Array(ix.length / 3);
  const v = new THREE.Vector3();
  for (let k = 0; k < ix.length; k += 3) {
    const r = root(ix[k]);
    let q = id.get(r);
    if (q === undefined) {
      id.set(r, (q = box.length));
      box.push(new THREE.Box3());
    }
    of[k / 3] = q;
    for (let h = 0; h < 3; h++) box[q].expandByPoint(v.fromBufferAttribute(p, ix[k + h]));
  }
  return { of, box };
}

function subset(g: THREE.BufferGeometry, tris: number[]): THREE.BufferGeometry {
  const ix = g.index!.array;
  const map = new Map<number, number>();
  const index: number[] = [];
  for (const t of tris)
    for (let h = 0; h < 3; h++) {
      const a = ix[3 * t + h];
      let b = map.get(a);
      if (b === undefined) map.set(a, (b = map.size));
      index.push(b);
    }
  const out = new THREE.BufferGeometry();
  for (const k of Object.keys(g.attributes)) {
    const s = g.getAttribute(k) as THREE.BufferAttribute;
    const d = new Float32Array(map.size * s.itemSize);
    for (const [a, b] of map) for (let q = 0; q < s.itemSize; q++) d[b * s.itemSize + q] = s.array[a * s.itemSize + q];
    out.setAttribute(k, new THREE.BufferAttribute(d, s.itemSize));
  }
  out.setIndex(index);
  return out;
}

/** À quelle pièce mobile appartient un triangle (centre c, boîte de son morceau). */
function classify(name: string, paint: boolean, glass: boolean, c: THREE.Vector3, b: THREE.Box3, x0: number, x1: number): Part {
  const s = c.z < 0 ? 'G' : 'D';
  const az = Math.min(Math.abs(b.min.z), Math.abs(b.max.z));
  const oneSide = b.min.z * b.max.z > 0;
  if (glass) {
    if (oneSide && b.min.x > -0.8 && b.max.x < 0.5) return s === 'G' ? 'vitreG' : 'vitreD';
    return b.max.x > 0.6 && b.min.x > -0.2 ? 'parebrise' : 'caisse';
  }
  const door: Part = s === 'G' ? 'porteG' : 'porteD';
  if (paint) {
    if (oneSide && az > 0.5 && b.min.x > -0.8 && b.max.x < 0.75 && b.max.y > 0) return door;
    if (b.min.x > 0.55 && b.max.x < 2.05 && b.min.y > 0.1 && !oneSide) return 'capot';
    if (b.max.x < -1.4 && b.min.y > 0.3 && !oneSide) return 'coffre';
    return bumperOf(c) ?? 'caisse';
  }
  if (/^(grille|mesh|plate|reflector|carbon|under|dark|plastic|gap|piano|skin)/i.test(name)) {
    const k = bumperOf(c);
    if (k) return k;
  }
  if (/^led$/i.test(name) && c.y < 0) return bumperOf(c) ?? 'caisse'; // barrettes de jour, encastrées dans le bouclier
  if (FIXED.test(name)) return 'caisse';
  // le triangle entier doit tenir dans la portière, sinon des éclats de garniture dépasseraient de sa tranche
  if (x0 > -0.735 && x1 < 0.69 && c.y > -0.165 && c.y < 0.8 && Math.abs(c.z) > (c.y < 0.42 ? 0.66 : 0.56)) return door;
  if (/^(chrome|bolt|dark|alu|trim)/i.test(name) && c.x > 0.7 && c.x < 1.98 && c.y > 0.3 && Math.abs(c.z) < 0.7) return 'capot';
  if (c.x < -1.5 && c.y > 0.45 && (c.y > 0.55 || Math.abs(c.z) < 0.5)) return 'coffre';
  return 'caisse';
}

export interface LampMaterials {
  jour: THREE.MeshStandardMaterial[];
  phare: THREE.MeshStandardMaterial[];
  cligno: THREE.MeshStandardMaterial[];
}

/**
 * Carrosserie du modèle découpée en vraies pièces : portières, capot, coffre et vitres tournent sur leur charnière, se déforment avec la tôle
 * et peuvent s'arracher.
 */
export class BodyPanels {
  readonly groups = new Map<PanelId | Bumper, THREE.Group>();
  readonly meshes: THREE.Mesh[] = [];
  /** Pièces extérieures (masquées quand on enlève la carrosserie). */
  readonly exterior: THREE.Mesh[] = [];
  readonly windows: Partial<Record<PanelId, THREE.Mesh>> = {};
  readonly lens: THREE.Mesh[] = [];
  windshield: THREE.Mesh | null = null;
  readonly lamps: LampMaterials = { jour: [], phare: [], cligno: [] };
  private readonly holder = new THREE.Group();
  private readonly glassMat: THREE.Material | null = null;
  private crack: THREE.MeshStandardMaterial | null = null;
  /** Barrettes de jour du bouclier : fils arrachés, elles s'éteignent avec lui. */
  private readonly strips: { mesh: THREE.Mesh; lit: THREE.Material }[] = [];
  private readonly unlit = new THREE.MeshStandardMaterial({ color: 0x8f959a, roughness: 0.35 });

  constructor(res: ModelResult, private readonly v: Vehicle, private readonly deform: Deformer, glass: THREE.Material, private readonly root: THREE.Object3D, inside: THREE.Material, mirror: THREE.Matrix4) {
    this.glassMat = glass;
    // le découpage est écrit dans le repère d'origine ; la caisse est ensuite avancée avec le centre de gravité de cette voiture
    const dx = v.plan.cab.dx;
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().makeTranslation(-dx, 0, 0).multiply(root.matrixWorld.clone().invert());
    res.root.add(this.holder);
    for (const p of v.panels) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      this.groups.set(p.spec.id, g);
      this.holder.add(g);
    }
    for (const id of ['bouclierAV', 'bouclierAR'] as const) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      this.groups.set(id, g);
      this.holder.add(g);
    }
    const outside = new Set(res.exterior);
    const list: THREE.Mesh[] = [];
    res.root.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) list.push(m);
    });
    const c = new THREE.Vector3();
    const q = new THREE.Vector3();
    const lampOf = new Map<string, THREE.MeshStandardMaterial>();
    // les trappes sont relevées sur la tôle : elle y garde tous ses points
    const near = (['carburant', 'charge'] as const).flatMap((k) => {
      const q = portsOf(v)[k];
      return q ? [new THREE.Vector3(q.at[0] - dx, q.at[1], q.at[2])] : [];
    });
    for (const m of list) {
      const mat = m.material as THREE.MeshStandardMaterial;
      const isGlass = mat === glass;
      const paint = mat.name.endsWith('-paint');
      let g = bake(m, inv);
      if (/^mirror_case$/i.test(mat.name)) g.applyMatrix4(mirror); // rétroviseur central réglé pour le conducteur
      // sous la qualité haute, moins de points : autant que le dessin et le froissement de ce palier en demandent
      if (!isGlass) g = thin(g, outside.has(m) ? 1 : 1.6, near, DARK.test(mat.name));
      const long = LONG[MESH.level];
      if (paint) g = refine(g, long);
      else if (isGlass || /^(skin|piano|trim|seal)/i.test(mat.name)) g = refine(g, Math.max(0.09, 1.3 * long));
      const { of, box } = islands(g);
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      const ix = g.index!.array;
      const sided = /^(LED|Lens|Projector|Lamp_Amber)$/i.test(mat.name);
      const bins = new Map<string, { t: Tri; tris: number[] }>();
      const decor = box.map((b) => isDecor(mat.name, b));
      for (let k = 0; k < of.length; k++) {
        if (decor[of[k]]) continue;
        c.set(0, 0, 0);
        let x0 = 9;
        let x1 = -9;
        for (let h = 0; h < 3; h++) {
          c.add(q.fromBufferAttribute(pos, ix[3 * k + h]));
          x0 = Math.min(x0, q.x);
          x1 = Math.max(x1, q.x);
        }
        c.multiplyScalar(1 / 3);
        const t: Tri = { part: classify(mat.name, paint, isGlass, c, box[of[k]], x0, x1), side: sided && c.z > 0 ? 1 : 0 };
        const key = `${t.part}${t.side}`;
        let bin = bins.get(key);
        if (!bin) bins.set(key, (bin = { t, tris: [] }));
        bin.tris.push(k);
      }
      for (const { t, tris } of bins.values()) {
        const geo = subset(g, tris).translate(dx, 0, 0);
        let material: THREE.Material = mat;
        if (sided) {
          const lm = lampOf.get(mat.name + t.side) ?? mat.clone();
          lampOf.set(mat.name + t.side, lm);
          lm.name = mat.name;
          material = lm;
          if (/^LED$/i.test(mat.name)) this.lamps.jour[t.side] = lm;
          else if (/^Projector$/i.test(mat.name)) this.lamps.phare[t.side] = lm;
          else if (/^Lamp_Amber$/i.test(mat.name)) this.lamps.cligno[t.side] = lm;
        }
        if (paint) {
          mat.vertexColors = true;
          keepRest(geo);
        }
        const mesh = new THREE.Mesh(geo, material);
        mesh.name = m.name;
        mesh.castShadow = m.castShadow;
        mesh.receiveShadow = m.receiveShadow;
        const hinge: PanelId | Bumper | null = t.part === 'vitreG' ? 'porteG' : t.part === 'vitreD' ? 'porteD' : t.part === 'caisse' || t.part === 'parebrise' ? null : t.part;
        (hinge ? this.groups.get(hinge)! : this.holder).add(mesh);
        if (t.part === 'vitreG' || t.part === 'vitreD') this.windows[hinge as PanelId] = mesh;
        if (t.part === 'parebrise') this.windshield = mesh;
        if (/^Lens$/i.test(mat.name)) this.lens[t.side] = mesh;
        if (t.part === 'bouclierAV' && /^LED$/i.test(mat.name)) this.strips.push({ mesh, lit: material });
        deform.add(geo, (paint ? 1 : isGlass ? 0 : 0.55) * FOLD[MESH.level], { hood: t.part === 'capot', scratch: paint, gain: hinge && !paint && !outside.has(m) ? 1.3 : 1 }); // garnitures : poussées par la tôle, elles restent derrière elle
        this.meshes.push(mesh);
        if (outside.has(m)) this.exterior.push(mesh);
        if (paint && hinge) {
          // envers de la tôle, visible quand le panneau est ouvert
          const back = new THREE.Mesh(geo, inside);
          back.receiveShadow = true;
          (hinge ? this.groups.get(hinge)! : this.holder).add(back);
          this.exterior.push(back);
        }
      }
      m.removeFromParent();
    }
    // bac de coffre : le modèle n'a rien sous le couvercle, on verrait le sol
    const tray = new THREE.BoxGeometry(0.7, 0.34, 0.96, 9, 5, 12);
    tray.setIndex(Array.from(tray.index!.array).filter((_, i, a) => {
      const k = i - (i % 3);
      const y = tray.getAttribute('position');
      return !(y.getY(a[k]) > 0.169 && y.getY(a[k + 1]) > 0.169 && y.getY(a[k + 2]) > 0.169); // sans dessus
    }));
    tray.translate(-1.86 + dx, 0.2, 0);
    const box = new THREE.Mesh(tray, inside);
    box.receiveShadow = true;
    this.holder.add(box);
    this.exterior.push(box);
    deform.add(tray, 0.4 * FOLD[MESH.level]);
    this.prepareCracks();
  }

  /** Vitre feuilletée fendue : étoile de fissures dans le film, elle reste en place. */
  private crackMaterial(): THREE.MeshStandardMaterial {
    if (this.crack) return this.crack;
    const S = 1024;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const g = cv.getContext('2d')!;
    g.fillStyle = 'rgba(150,170,180,.22)';
    g.fillRect(0, 0, S, S);
    let seed = 7;
    const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const [cx, cy, n, R] of [
      [0.32, 0.4, 30, 0.75],
      [0.7, 0.55, 22, 0.5],
    ] as const) {
      const ang = Array.from({ length: n }, (_, i) => ((i + rnd() * 0.8) / n) * Math.PI * 2);
      const rings = 9;
      const pt = (a: number, r: number): [number, number] => [(cx + Math.cos(a) * r) * S, (cy + Math.sin(a) * r) * S];
      for (const a of ang) {
        g.beginPath();
        g.moveTo(cx * S, cy * S);
        const L = R * (0.45 + 0.55 * rnd());
        let b = a;
        for (let k = 1; k <= 14; k++) {
          b += (rnd() - 0.5) * 0.07;
          g.lineTo(...pt(b, (L * k) / 14));
        }
        g.strokeStyle = `rgba(240,248,252,${0.5 + 0.45 * rnd()})`;
        g.lineWidth = 1 + 1.6 * rnd();
        g.stroke();
      }
      for (let r = 1; r <= rings; r++)
        for (let i = 0; i < n; i++) {
          if (rnd() < 0.2 + r * 0.06) continue;
          const d = 0.012 + 0.03 * r * (0.85 + 0.3 * rnd());
          g.beginPath();
          g.moveTo(...pt(ang[i], d));
          g.lineTo(...pt(ang[(i + 1) % n], d * (0.93 + 0.14 * rnd())));
          g.strokeStyle = 'rgba(235,245,250,.6)';
          g.lineWidth = 1.2;
          g.stroke();
        }
      const sp = g.createRadialGradient(cx * S, cy * S, 0, cx * S, cy * S, 0.07 * S);
      sp.addColorStop(0, 'rgba(250,253,255,.95)');
      sp.addColorStop(1, 'rgba(240,248,252,0)');
      g.fillStyle = sp;
      g.fillRect(0, 0, S, S);
    }
    const map = new THREE.CanvasTexture(cv);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    this.crack = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.35, metalness: 0, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    return this.crack;
  }

  /** Coordonnées de texture à plat pour les fissures. */
  private prepareCracks(): void {
    const g = this.windshield?.geometry;
    if (!g) return;
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      uv[2 * i] = (p.getZ(i) + 0.72) / 1.44;
      uv[2 * i + 1] = (0.75 + this.v.plan.cab.dx - p.getX(i)) / 0.82;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }

  get windshieldMaterial(): THREE.Material {
    return this.v.windshieldOk ? this.glassMat! : this.crackMaterial();
  }

  private readonly m4 = new THREE.Matrix4();
  private readonly mr = new THREE.Matrix4();
  private readonly inv = new THREE.Matrix4();

  update(): void {
    this.deform.update();
    for (const p of this.v.panels) {
      const g = this.groups.get(p.spec.id)!;
      const h = p.hinge;
      const back = this.mr.makeTranslation(-h.x, -h.y, -h.z);
      const free = p.detached ? this.v.loose.find((l) => l.id === p.spec.id) : undefined;
      if (free) {
        const t = free.body.translation();
        const r = free.body.rotation();
        this.root.updateWorldMatrix(true, false);
        g.matrix.compose(new THREE.Vector3(t.x, t.y, t.z), new THREE.Quaternion(r.x, r.y, r.z, r.w), new THREE.Vector3(1, 1, 1));
        g.matrix.premultiply(this.inv.copy(this.root.matrixWorld).invert()).multiply(back);
      } else g.matrix.makeRotationAxis(p.axis, p.angle).premultiply(this.m4.makeTranslation(h.x, h.y, h.z)).multiply(back);
      g.matrixWorldNeedsUpdate = true;
      const w = this.windows[p.spec.id];
      if (w) {
        w.position.set(0, -0.3 * p.glass, Math.sign(h.z) * 0.07 * p.glass);
        w.userData.gone = !p.glassOk;
      }
    }
    // boucliers : clips arrachés, ils pendent d'un côté, puis tombent et vivent leur vie sur la route
    for (const [id, r] of [['bouclierAV', 'avant'], ['bouclierAR', 'arrière']] as const) {
      const g = this.groups.get(id)!;
      const [x, y, z] = this.v.plan.bumper[r];
      const free = this.v.loose.find((l) => l.id === id);
      const hold = this.v.bumpers[r];
      if (r === 'avant') for (const s of this.strips) s.mesh.material = free ? this.unlit : s.lit;
      if (free) {
        const t = free.body.translation();
        const q = free.body.rotation();
        g.matrix.compose(new THREE.Vector3(t.x, t.y, t.z), new THREE.Quaternion(q.x, q.y, q.z, q.w), new THREE.Vector3(1, 1, 1));
        g.matrix.premultiply(this.inv.copy(this.root.matrixWorld).invert()).multiply(this.mr.makeTranslation(-x, -y, -z));
      } else if (hold < 1) g.matrix.makeRotationX((1 - Math.max(hold, 0)) * 0.13).premultiply(this.m4.makeTranslation(x, y, 0.8)).multiply(this.mr.makeTranslation(-x, -y, -0.8));
      else g.matrix.identity();
      g.matrixWorldNeedsUpdate = true;
    }
    if (this.lens[0]) this.lens[0].userData.gone = !this.v.harness.beamL.ok;
    if (this.lens[1]) this.lens[1].userData.gone = !this.v.harness.beamR.ok;
  }
}
