import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { Cab } from '../sim/bodyPlan';
import type { Vehicle } from '../sim/vehicle';
import { SHIFT_TRAVEL, SHIFT_Z } from './shiftGate';
import type { CarConfig } from '../garage/config';
import { dialsOf, isDigital, type Dials } from '../garage/dash';
import { displayOf, type Display } from '../garage/extras';
import { CarScreen, SCREEN } from '../ui/carScreen';
import { DIAL_START, DIAL_SWEEP, FONT, ICONS, canvasTex, dialFace } from '../ui/cluster';
import { DigitalCluster, type Light } from '../ui/digitalCluster';
import { CentreScreen, LOWER } from './centreScreen';
import { fuse } from './fuse';
import { box, cyl, merge, roundedBox, setUV, tubeBetween, v3 } from './geo';
import type { Materials } from './materials';

type P2 = [number, number];

/** Volant : centre et inclinaison (le conducteur est à gauche, z négatif). */
export const WHEEL = { hub: v3(0.1, 0.135, -0.36), tilt: 0.38, radius: 0.178 };
/** Œil du conducteur. */
export const DRIVER_EYE = v3(-0.34, 0.565, -0.36);
/** Axe des pédales suspendues, hauteur du poussoir de frein : bras de levier de 4, comme dans le calcul hydraulique. */
export const PEDAL = { x: 0.5, pivot: 0.185, rod: 0.1, pad: -0.155, clutchZ: -0.485, brakeZ: -0.4, gasZ: -0.288, gasPivot: 0.02 };
export const LEVER_BASE = v3(-0.03, -0.075, 0);
/** Rotule du levier (hauteur, repère châssis) et distance de la rotule aux tringles de boîte. */
const SHIFT_PIVOT = -0.176;
const SHIFT_ARM = 0.076;
export const HANDBRAKE = v3(-0.36, -0.1, 0.045);

/** Position des commandes dans une carrosserie donnée (repère châssis). */
export interface Station {
  cab: Cab;
  /** Décalage latéral du conducteur (m) : l'habitacle est plus ou moins large que celui d'origine. */
  dz: number;
  wheel: { hub: THREE.Vector3; tilt: number; radius: number };
  pedal: typeof PEDAL;
  lever: THREE.Vector3;
  handbrake: THREE.Vector3;
  eye: THREE.Vector3;
}
export function stationOf(cab: Cab): Station {
  const { dx, dy, k } = cab;
  const dz = -0.36 * (k - 1);
  const move = (p: THREE.Vector3, z = 0): THREE.Vector3 => v3(p.x + dx, p.y + dy, p.z + z);
  return {
    cab,
    dz,
    wheel: { ...WHEEL, hub: move(WHEEL.hub, dz) },
    pedal: { x: PEDAL.x + dx, pivot: PEDAL.pivot + dy, rod: PEDAL.rod + dy, pad: PEDAL.pad + dy, clutchZ: PEDAL.clutchZ + dz, brakeZ: PEDAL.brakeZ + dz, gasZ: PEDAL.gasZ + dz, gasPivot: PEDAL.gasPivot + dy },
    lever: move(LEVER_BASE),
    handbrake: move(HANDBRAKE),
    eye: v3(...cab.eye),
  };
}

/** Oriente un groupe face au conducteur : x local vers la droite, y vers le haut, z vers le conducteur. */
export function facing(g: THREE.Object3D, p: THREE.Vector3, tilt: number, yaw = 0): void {
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  g.position.copy(p);
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(v3(0, 0, 1), v3(s, c, 0), v3(-c, s, 0)));
  if (yaw) g.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), yaw));
}

const HAND = new THREE.Matrix4();
const bump = (z: number, c: number, w: number, soft: number): number => {
  const d = clamp((Math.abs(z - c) - w) / soft, 0, 1);
  return 1 - d * d * (3 - 2 * d);
};

/** Coupe de la planche de bord à l'abscisse z : du pare-brise au plancher en passant par la face tournée vers les passagers. */
function dashSection(z: number): P2[] {
  const pod = bump(z, -0.36, 0.185, 0.07); // renfoncement des compteurs
  const mid = bump(z, 0, 0.1, 0.07); // console centrale avancée
  const end = Math.pow(Math.abs(z) / 0.7, 6) * 0.06;
  const pts: P2[] = [
    [0.7, 0.4],
    [0.56, 0.412],
    [0.42, 0.4 + 0.02 * pod],
    [0.325 + 0.03 * pod, 0.372 + 0.02 * pod],
    [0.29 + 0.085 * pod - 0.012 * mid, 0.335 + 0.03 * pod],
    [0.295 + 0.09 * pod - 0.018 * mid, 0.27 + 0.02 * pod],
    [0.3 + 0.075 * pod - 0.02 * mid, 0.205 + 0.005 * pod],
    [0.312 + 0.02 * pod - 0.015 * mid, 0.165 - 0.015 * pod],
    [0.35 + 0.02 * pod - 0.03 * mid, 0.1],
    [0.42 + 0.02 * pod - 0.05 * mid, 0.045 + 0.02 * pod],
    [0.56, 0.02],
    [0.66, 0.02],
  ];
  return pts.map(([x, y]) => [x + end, y]);
}

/** Surface tendue sur les coupes, entre deux fractions du profil. */
function dashSkin(u0: number, u1: number, nu: number, nz: number, out = 0): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= nz; i++) {
    const z = -0.7 + (1.4 * i) / nz;
    const c = new THREE.CatmullRomCurve3(dashSection(z).map(([x, y]) => v3(x, y, 0)), false, 'centripetal');
    for (let k = 0; k <= nu; k++) {
      const u = u0 + ((u1 - u0) * k) / nu;
      const p = c.getPoint(u);
      const t = c.getTangent(u);
      pos.push(p.x + t.y * out, p.y - t.x * out, z); // normale sortante : tangente tournée d'un quart de tour
      uv.push(z * 4, u * 4);
      if (i < nz && k < nu) {
        const a = i * (nu + 1) + k;
        const b = a + nu + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Rapport affiché : chiffre, ou lettre d'un sélecteur. */
export function gearLetter(v: Vehicle): string {
  const g = v.gearbox;
  if (g.gear === 0 && !g.isShifting) return 'N';
  if (g.targetGear < 0) return 'R';
  if (g.kind === 'reducteur' || g.kind === 'cvt') return 'D';
  if (g.isShifting && !g.powershift) return '·';
  return g.kind === 'automatique' || (g.kind === 'double' && v.assisted) ? `D${g.targetGear}` : `${g.gear}`;
}

interface Dial {
  /** Centre et rayon du cadran, dans le bloc des compteurs. */
  x: number;
  y: number;
  r: number;
  value: number;
  /** Lecture (0..1 du cadran) d'après la voiture, et rapidité de l'aiguille (1/s). */
  read: (v: Vehicle) => number;
  rate: number;
}

interface Lamp extends Light {
  ink: THREE.Color;
  on: (v: Vehicle) => boolean;
  /** Dernier état affiché. */
  lit: boolean | null;
}

/**
 * Poste de conduite. Rien n'est décoratif : le volant tourne du même angle que la colonne calculée, les pédales suivent leur course réelle,
 * chaque aiguille lit un capteur de la voiture, et tout s'éteint si le fusible du tableau de bord est retiré.
 */
export class Cockpit {
  readonly group = new THREE.Group();
  /** Garnitures (planche, console, cache de colonne) : s'effacent quand on regarde à travers. */
  readonly trim = new THREE.Group();
  /** Commandes : toujours visibles, dans les deux vues. */
  readonly controls = new THREE.Group();
  /** Pédales, levier, compteurs, voyants : les petites pièces des commandes. */
  readonly fine = new THREE.Group();
  /** Compteurs et écran : toujours là vus du siège, quelle que soit la qualité. */
  readonly dash = new THREE.Group();
  readonly wheel = new THREE.Group();
  readonly wheelSpin = new THREE.Group();
  readonly pedals: THREE.Group[] = [];
  readonly lever = new THREE.Group();
  readonly handbrake = new THREE.Group();
  readonly eye: THREE.Vector3;
  /** Les deux jeux de compteurs : cadrans à aiguilles, ou écran numérique. Un seul est montré. */
  private readonly needled = new THREE.Group();
  private readonly figures: DigitalCluster;
  /** Hybride ou électrique. */
  private readonly wired: boolean;
  private readonly lights: Light[] = [];
  /** Vu du siège : l'écran numérique est redessiné plus souvent. */
  close = false;
  /** Au garage, onglet Intérieur : les compteurs s'allument même contact coupé, pour voir ce que l'on choisit. */
  preview = false;
  /** Régime, vitesse et réserve affichés à fond de cadran. */
  private readonly top: { rpm: number; speed: number; kW: number };
  private readonly dials: Dial[] = [];
  /** Toutes les aiguilles, en un seul dessin. */
  private needles!: THREE.InstancedMesh;
  private readonly lamps: Lamp[] = [];
  /** Couleur de chaque voyant : quatre coins par pictogramme, tous dans le même maillage. */
  private lampInk!: THREE.BufferAttribute;
  /** Les cadrans partagent une seule image. */
  private readonly face: THREE.MeshStandardMaterial;
  private readonly lcd: { c: CanvasRenderingContext2D; t: THREE.CanvasTexture; m: THREE.MeshBasicMaterial };
  readonly screen: { c: CanvasRenderingContext2D; t: THREE.CanvasTexture; m: THREE.MeshBasicMaterial };
  private readonly stalkL = new THREE.Group();
  private readonly lightKnob = new THREE.Group();
  private readonly startMat: THREE.MeshStandardMaterial;
  private readonly hazardMat: THREE.MeshStandardMaterial;
  private acc = 1;
  private t = 0;
  odometer = 0;
  /** Écran central tactile, et la dalle où il est dessiné. */
  readonly tablet = new CarScreen();
  panel!: THREE.Mesh;
  /** La dalle elle-même, horizontale ou verticale, et l'image de sa partie basse. */
  centre!: CentreScreen;
  readonly below: { c: CanvasRenderingContext2D; t: THREE.CanvasTexture; m: THREE.MeshBasicMaterial };
  /** Ce qui entoure les pages du jeu : options de la voiture, onglets en haut et partie basse d'un écran vertical, caméra de recul. */
  deck: { draw(c: CanvasRenderingContext2D, pages: CarScreen, v: Vehicle, power: number, dt: number, tall: boolean): void; below(c: CanvasRenderingContext2D, v: Vehicle, power: number): void; readonly live: boolean } | null = null;
  private belowAcc = 1;
  /** Images par seconde de l'écran : davantage quand on le regarde. */
  screenRate = 6;
  private screenAcc = 1;
  private readonly shiftLeds: THREE.MeshBasicMaterial[] = [];
  private readonly dyes: { soft: THREE.MeshStandardMaterial; tan: THREE.MeshStandardMaterial; stitch: THREE.MeshStandardMaterial };

  /** @param look cuirs, volant et coutures choisis au garage ; `null` : ceux d'origine. @param strip matière des filets de LED. */
  constructor(m: Materials, v: Vehicle, desk: Station, look: CarConfig | null = null, strip: THREE.Material | null = null) {
    this.eye = desk.eye.clone();
    const thermal = v.thermal;
    const p = v.power;
    this.wired = !!p;
    const lim = v.spec.engine.limiterRpm;
    const maxRpm = v.spec.layout ? Math.max(5, Math.ceil((lim + 500) / 1000)) : 9;
    const kW = (thermal ? 0 : 1) * Math.ceil((p?.units.reduce((s, u) => s + u.motors.length * u.motors[0].spec.power, 0) ?? 0) / 5e4) * 50;
    const watts = Math.max(...v.spec.engine.torqueCurve.map(([r, t]) => (r * t * Math.PI) / 30)) * (thermal ? 1 : 0) + (p ? Math.min(p.battery.spec.power, p.units.reduce((s, u) => s + u.motors.length * u.motors[0].spec.power, 0)) : 0);
    const vMax = 3.6 * Math.cbrt((2 * 0.85 * watts) / (1.2 * v.spec.aero.cdA));
    const speed = !v.spec.layout || vMax < 270 ? 280 : vMax < 350 ? 360 : 440;
    this.top = { rpm: maxRpm * 1000, speed, kW };
    // cuir : le grain vient du relief, la couleur est unie
    const hide = (color: number): THREE.MeshStandardMaterial => Object.assign(m.leather.clone(), { map: null, color: new THREE.Color(color), side: THREE.DoubleSide });
    const soft = hide(look ? new THREE.Color(look.leather).lerp(new THREE.Color(0x1c1d21), 0.45).getHex() : 0x26272b);
    const tan = hide(look ? new THREE.Color(look.accent).getHex() : 0x8a4f2c);
    const stitch = new THREE.MeshStandardMaterial({ color: look?.stitch || '#3a3c42', roughness: 0.7 });
    this.dyes = { soft, tan, stitch };
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide });
    const piano = new THREE.MeshPhysicalMaterial({ color: 0x07080a, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05 });
    const alu = m.steel.clone();
    alu.color.set(0xc3c8cf);
    alu.metalness = 0.75;
    const put = (g: THREE.BufferGeometry, mat: THREE.Material, to: THREE.Object3D, cast = false): THREE.Mesh => {
      const q = new THREE.Mesh(g, mat);
      q.receiveShadow = true;
      q.castShadow = cast;
      to.add(q);
      return q;
    };
    this.group.add(this.trim, this.controls);

    // ------------------------------------------------------------ planche de bord
    const nz = 84;
    put(dashSkin(0, 0.53, 16, nz), soft, this.trim);
    put(dashSkin(0.53, 0.64, 5, nz), tan, this.trim);
    put(dashSkin(0.64, 1, 12, nz), soft, this.trim);
    put(dashSkin(0.522, 0.534, 1, nz, -0.0025), alu, this.trim); // jonc
    put(dashSkin(0.636, 0.648, 1, nz, -0.0025), alu, this.trim);
    put(dashSkin(0.508, 0.5105, 1, nz, -0.0016), stitch, this.trim);
    // filet de LED sous le jonc, d'une portière à l'autre
    if (strip && look && (look.glow === 'habitacle' || look.glow === 'tout')) put(dashSkin(0.652, 0.6575, 1, nz, -0.0034), strip, this.trim);
    // boîte à gants
    const glove = put(setUV(roundedBox(0.36, 0.12, 0.012, 0.012), 4), soft, this.trim);
    facing(glove, v3(0.343, 0.118, 0.44), -0.5);
    put(setUV(roundedBox(0.05, 0.012, 0.012, 0.004), 6), alu, glove).position.set(0, 0.046, 0.008);

    // aérateurs : lamelles dans un cadre, orientées comme celles d'une vraie bouche
    for (const [z, w] of [[-0.62, 0.075], [-0.075, 0.1], [0.075, 0.1], [0.62, 0.075]] as const) {
      const g = new THREE.Group();
      const x = Math.abs(z) > 0.3 ? 0.318 : 0.262;
      facing(g, v3(x, Math.abs(z) > 0.3 ? 0.292 : 0.212, z), 0.12, Math.abs(z) > 0.3 ? -Math.sign(z) * 0.35 : 0);
      const h = Math.abs(z) > 0.3 ? 0.06 : 0.036;
      put(merge([box(w + 0.01, 0.005, 0.03, 0, h / 2 + 0.002, -0.008), box(w + 0.01, 0.005, 0.03, 0, -h / 2 - 0.002, -0.008), box(0.005, h, 0.03, w / 2 + 0.002, 0, -0.008), box(0.005, h, 0.03, -w / 2 - 0.002, 0, -0.008)]), alu, g);
      put(box(w, h, 0.004, 0, 0, -0.024), dark, g);
      const n = Math.abs(z) > 0.3 ? 5 : 3;
      put(merge(Array.from({ length: n }, (_, i) => box(w, 0.0022, 0.02, 0, (i - (n - 1) / 2) * (h / n), 0).rotateX(0.0).translate(0, 0, -0.008))), piano, g);
      this.trim.add(g);
    }

    // console centrale, levier, accoudoir
    const con = new THREE.Shape();
    const cs: P2[] = [[0.42, 0.06], [0.3, 0.035], [0.2, -0.045], [0.06, -0.066], [-0.2, -0.072], [-0.32, -0.06], [-0.34, 0.0], [-0.62, 0.0], [-0.64, -0.3], [0.42, -0.3]];
    cs.forEach(([x, y], i) => (i ? con.lineTo(x, y) : con.moveTo(x, y)));
    const conG = new THREE.ExtrudeGeometry(con, { depth: 0.19, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 3 }).translate(0, 0, -0.095);
    put(setUV(conG, 4), soft, this.trim, true);
    put(setUV(roundedBox(0.27, 0.03, 0.2, 0.014).translate(-0.48, 0.016, 0), 4), tan, this.trim);
    put(roundedBox(0.36, 0.006, 0.15, 0.003).rotateZ(0.03).translate(-0.02, -0.062, 0), piano, this.trim);
    const gate = canvasTex(256, 256, (c) => {
      c.fillStyle = '#c9ced6';
      c.fillRect(0, 0, 256, 256);
      c.strokeStyle = '#22262c';
      c.lineWidth = 12;
      c.lineCap = 'round';
      c.beginPath();
      for (const x of [64, 128, 192]) {
        c.moveTo(x, 70);
        c.lineTo(x, 186);
      }
      c.moveTo(24, 128);
      c.lineTo(192, 128);
      c.moveTo(24, 128);
      c.lineTo(24, 70);
      c.stroke();
      c.fillStyle = '#22262c';
      c.font = `700 34px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      [['1', 64, 36], ['3', 128, 36], ['5', 192, 36], ['2', 64, 222], ['4', 128, 222], ['6', 192, 222], ['R', 26, 36]].forEach(([t, x, y]) => c.fillText(t as string, x as number, y as number));
    });
    // plaque : le haut du dessin est vers l'avant de la voiture, la droite vers la droite
    const plate = put(new THREE.PlaneGeometry(0.09, 0.09), new THREE.MeshStandardMaterial({ map: gate, roughness: 0.35, metalness: 0.6 }), this.controls);
    plate.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(v3(0, 0, 1), v3(1, -0.03, 0).normalize(), v3(0, 1, 0)));
    plate.position.copy(LEVER_BASE).add(v3(0, 0.0185, 0));
    this.lever.position.set(LEVER_BASE.x, SHIFT_PIVOT, 0);
    put(cyl(0.0055, 0.23, 'y', 16).translate(0, 0.115, 0), m.chrome, this.lever, true);
    put(new THREE.SphereGeometry(0.024, 28, 20).scale(1, 0.92, 1).translate(0, 0.252, 0), piano, this.lever, true);
    put(new THREE.SphereGeometry(0.0125, 16, 12), m.steel, this.lever);
    put(new THREE.SphereGeometry(0.0085, 14, 10).translate(0, SHIFT_ARM, 0), m.steel, this.lever);
    this.controls.add(this.lever);

    // frein à main
    this.handbrake.position.copy(HANDBRAKE);
    put(roundedBox(0.2, 0.024, 0.024, 0.011).translate(0.1, 0.012, 0), tan, this.handbrake, true);
    put(cyl(0.009, 0.014, 'x', 14).translate(0.206, 0.012, 0), m.chrome, this.handbrake);
    put(box(0.03, 0.05, 0.012, 0, -0.01, 0), alu, this.handbrake);
    this.controls.add(this.handbrake);

    // ------------------------------------------------------------ compteurs
    const pod = new THREE.Group();
    facing(pod, v3(0.345, 0.286, -0.36), 0.24);
    this.controls.add(pod);
    this.figures = new DigitalCluster(v, { rpm: maxRpm * 1000, red: v.spec.layout ? lim - 250 : 7300 });
    this.figures.mesh.position.set(0, 0.006, 0);
    pod.add(this.needled, this.figures.mesh);
    this.gauges = dialsOf(look?.id ?? '');
    // casquette : arche rigide qui coupe les reflets
    const arch = new THREE.Shape();
    const rr = (s: THREE.Shape | THREE.Path, w: number, h: number, r: number, y0: number): void => {
      s.moveTo(-w, y0);
      s.lineTo(-w, h - r);
      s.quadraticCurveTo(-w, h, -w + r, h);
      s.lineTo(w - r, h);
      s.quadraticCurveTo(w, h, w, h - r);
      s.lineTo(w, y0);
    };
    rr(arch, 0.212, 0.088, 0.07, -0.07);
    const back: P2[] = [[0.202, -0.07], [0.202, 0.02], [0.19, 0.055], [0.145, 0.077], [-0.145, 0.077], [-0.19, 0.055], [-0.202, 0.02], [-0.202, -0.07]];
    back.forEach(([x, y]) => arch.lineTo(x, y));
    put(setUV(new THREE.ExtrudeGeometry(arch, { depth: 0.115, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 14 }).translate(0, 0, -0.035), 5), soft, pod);
    put(new THREE.PlaneGeometry(0.405, 0.15).translate(0, 0.004, -0.004), dark, pod);
    // une seule image pour tous les cadrans : deux grands en haut, quatre petits en dessous
    const sheet = document.createElement('canvas');
    sheet.width = 1024;
    sheet.height = 768;
    const plan = sheet.getContext('2d')!;
    const dialsMap = new THREE.CanvasTexture(sheet);
    dialsMap.colorSpace = THREE.SRGBColorSpace;
    dialsMap.anisotropy = 8;
    this.face = new THREE.MeshStandardMaterial({ map: dialsMap, emissive: 0xffffff, emissiveMap: dialsMap, emissiveIntensity: 0.1, roughness: 0.6 });
    const slots = { big: 0, small: 0 };
    const discs: THREE.BufferGeometry[] = [];
    const dial = (x: number, y: number, r: number, drawn: THREE.CanvasTexture, read: (v: Vehicle) => number, rate: number): void => {
      const img = drawn.image as HTMLCanvasElement;
      const S = img.width;
      const [px, py] = S > 256 ? [slots.big++ * 512, 0] : [slots.small++ * 256, 512];
      plan.drawImage(img, px, py);
      drawn.dispose();
      const g = new THREE.CircleGeometry(r, 56);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (px + uv.getX(i) * S) / 1024, 1 - (py + (1 - uv.getY(i)) * S) / 768);
      discs.push(g.translate(x, y, 0));
      put(new THREE.TorusGeometry(r + 0.0012, 0.0022, 10, 64).translate(x, y, 0.0015), m.chrome, this.needled);
      put(cyl(r * 0.13, 0.004, 'z', 24).translate(x, y, 0.004), piano, this.needled); // moyeu : rond, il n'a pas besoin de tourner
      this.dials.push({ x, y, r, value: 0, read, rate });
    };
    const fr = (x: number): string => `${Math.round(x)}`;
    if (thermal) dial(0, 0, 0.066, dialFace(512, { max: maxRpm, major: 1, minor: 0.25, red: v.spec.layout ? (lim - 250) / 1000 : 7.3, text: fr, title: 'tr/min × 1000' }), (q) => (q.engine.ignition ? q.rpm / this.top.rpm : 0), 22);
    else dial(0, 0, 0.066, dialFace(512, { max: kW, major: kW > 400 ? 100 : 50, minor: kW > 400 ? 25 : 10, text: fr, title: 'kW' }), (q) => (q.power ? Math.abs(q.power.power) / 1000 / Math.max(this.top.kW, 1) : 0), 12);
    dial(-0.127, -0.004, 0.054, dialFace(512, { max: speed, major: 40, minor: 10, text: fr, title: 'km/h' }), (q) => (Math.abs(q.drivenWheelSpeed) * 3.6) / this.top.speed, 9);
    dial(0.096, 0.032, 0.027, dialFace(256, { max: 1, major: 0.5, minor: 0.25, text: (x) => (x === 0 ? '0' : x === 1 ? '1' : '½'), title: !thermal ? 'BATTERIE' : v.spec.engine.diesel ? 'GAZOLE' : 'ESSENCE', small: true }), (q) => (thermal ? this.fuelSender(q) : q.power!.battery.soc), 0.35);
    dial(0.152, 0.032, 0.027, dialFace(256, { max: 90, major: 30, minor: 15, red: 70, text: (x) => `${x + 40}`, title: 'EAU °C', small: true }), (q) => (q.cooling.water - 40) / 90, 1.5);
    if (thermal) dial(0.096, -0.034, 0.027, dialFace(256, { max: 6, major: 2, minor: 1, text: fr, title: 'HUILE bar', small: true }), (q) => q.cooling.oilBar / 6, 5);
    else dial(0.096, -0.034, 0.027, dialFace(256, { max: 160, major: 80, minor: 40, red: 140, text: fr, title: 'MOTEUR °C', small: true }), (q) => q.power!.units[0].motors[0].winding / 160, 1.5);
    if (thermal && p) dial(0.152, -0.034, 0.027, dialFace(256, { max: 100, major: 50, minor: 25, text: fr, title: 'BATTERIE %', small: true }), (q) => q.power!.battery.soc, 1);
    else dial(0.152, -0.034, 0.027, dialFace(256, { max: 8, major: 4, minor: 1, text: (x) => `${x + 8}`, title: 'VOLTS', small: true }), (q) => (q.electrical.voltage - 8) / 8, 6);

    const paper = (w: number, h: number): { c: CanvasRenderingContext2D; t: THREE.CanvasTexture; m: THREE.MeshBasicMaterial } => {
      let c!: CanvasRenderingContext2D;
      const t = canvasTex(w, h, (k) => (c = k));
      t.userData.live = true; // redessiné en conduisant : les packs de textures n'y touchent pas
      return { c, t, m: new THREE.MeshBasicMaterial({ map: t, toneMapped: false }) };
    };
    this.lcd = paper(320, 112);
    put(new THREE.PlaneGeometry(0.05, 0.0175).translate(0, -0.036, 0.0022), this.lcd.m, this.needled);

    // aiguille de cadran unité : sa taille et son angle viennent de sa matrice
    const hand = new THREE.Shape([new THREE.Vector2(-0.035, -0.2), new THREE.Vector2(0.035, -0.2), new THREE.Vector2(0.012, 0.86), new THREE.Vector2(-0.012, 0.86)]);
    this.needles = new THREE.InstancedMesh(new THREE.ShapeGeometry(hand), new THREE.MeshBasicMaterial({ color: 0xff4a1c, toneMapped: false }), this.dials.length);
    this.needles.frustumCulled = false;
    this.needled.add(this.needles);
    put(merge(discs), this.face, this.needled);

    // voyants : pictogrammes rangés dans une seule image, dessinés d'un coup
    const signs = document.createElement('canvas');
    signs.width = 1024;
    signs.height = 64;
    const ink = signs.getContext('2d')!;
    const plates: THREE.BufferGeometry[] = [];
    const lamp = (icon: string, x: number, y: number, color: number, on: (v: Vehicle) => boolean): void => {
      const n = this.lamps.length;
      ink.save();
      ink.translate(n * 64, 0);
      ink.strokeStyle = ink.fillStyle = '#fff';
      ink.lineWidth = 4.5;
      ink.lineJoin = 'round';
      ICONS[icon](ink);
      ink.restore();
      const g = new THREE.PlaneGeometry(0.0125, 0.0125).translate(x, y, 0.003);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, (n + 0.02 + 0.96 * uv.getX(i)) / 16);
      plates.push(g);
      this.lamps.push({ icon, color: `#${color.toString(16).padStart(6, '0')}`, ink: new THREE.Color(color), on, lit: null });
    };
    const R = 0xff2a1c;
    const O = 0xffa31a;
    const G = 0x2fe07a;
    const run = (q: Vehicle): boolean => q.engine.ignition;
    lamp('gauche', -0.052, 0.062, G, (q) => q.harness.relay && (q.harness.leftOn || q.harness.hazard));
    lamp('droite', 0.052, 0.062, G, (q) => q.harness.relay && (q.harness.rightOn || q.harness.hazard));
    lamp('phares', -0.18, 0.05, G, (q) => q.harness.get('phareD').I > 0.5);
    lamp('batterie', -0.184, -0.056, R, (q) => run(q) && q.electrical.chargeWarning);
    lamp('huile', -0.062, -0.058, R, (q) => run(q) && thermal && q.cooling.oilBar < 0.4 && (!q.power || q.engine.running));
    lamp('moteur', -0.046, -0.058, O, (q) => run(q) && thermal && (q.damage.engine < 0.85 || q.engine.plugs.some((x) => !x) || (!q.engine.running && !q.power)));
    lamp('eau', 0.046, -0.058, R, (q) => run(q) && q.cooling.water > 112);
    lamp('essence', 0.062, -0.058, O, (q) => run(q) && (thermal ? q.fuel.volumeL < 7 : q.power!.battery.soc < 0.1));
    lamp('abs', 0.124, 0.0, O, (q) => run(q) && (!q.brakes.absEnabled || !q.brakes.absPowered || (q.brakes.absActive.some(Boolean) && this.t % 0.2 < 0.1)));
    lamp('frein', 0.108, 0.0, R, (q) => run(q) && (q.handbrakeEff > 0.05 || q.brakes.failFront || q.brakes.failRear));
    lamp('pneu', 0.14, 0.0, O, (q) => run(q) && q.tires.some((p) => p.pressureBar < 1.7));
    lamp('direction', 0.156, 0.0, O, (q) => run(q) && q.harness.supply('direction', q.electrical.voltage) < 9);
    lamp('porte', -0.19, 0.03, R, (q) => q.panels.some((p) => p.isOpen));
    const signsMap = new THREE.CanvasTexture(signs);
    signsMap.colorSpace = THREE.SRGBColorSpace;
    signsMap.anisotropy = 8;
    const row = merge(plates);
    this.lampInk = new THREE.BufferAttribute(new Float32Array(row.getAttribute('position').count * 4), 4).setUsage(THREE.DynamicDrawUsage);
    row.setAttribute('color', this.lampInk);
    put(row, new THREE.MeshBasicMaterial({ map: signsMap, vertexColors: true, transparent: true, toneMapped: false, depthWrite: false }), this.needled);

    // ------------------------------------------------------------ écran central et boutons
    this.screen = paper(SCREEN.w * SCREEN.k, SCREEN.h * SCREEN.k);
    this.below = paper(LOWER.w, LOWER.h);
    // grande dalle tournée vers le conducteur : 38 cm de diagonale au départ, son sens et sa taille se choisissent au garage
    this.centre = new CentreScreen(this.screen.m, this.below.m, piano.clone());
    const sg = this.centre.group;
    facing(sg, v3(0.234, 0.326, 0.064), 0.16, -0.22);
    this.panel = this.centre.panel;
    this.controls.add(sg);
    const knob = (p: THREE.Vector3, r: number, tilt = 0.12): THREE.Group => {
      const g = new THREE.Group();
      facing(g, p, tilt);
      const k = new THREE.Group();
      put(cyl(r, 0.02, 'z', 32), alu, k);
      put(box(0.002, r * 0.9, 0.002, 0, r * 0.45, 0.0105), piano, k);
      g.add(k);
      this.controls.add(g);
      g.userData.k = k;
      return g;
    };
    for (const z of [-0.06, 0, 0.06]) knob(v3(0.262, 0.158, z), 0.0165);
    this.lightKnob = knob(v3(0.335, 0.2, -0.585), 0.018, 0.1);
    this.startMat = new THREE.MeshStandardMaterial({ color: 0xb01810, roughness: 0.4, emissive: 0xff2a1a, emissiveIntensity: 0.15 });
    this.hazardMat = new THREE.MeshStandardMaterial({ color: 0x8d1510, roughness: 0.5, emissive: 0xff2a1a, emissiveIntensity: 0 });
    const sb = new THREE.Group();
    facing(sb, v3(0.318, 0.19, -0.165), 0.1);
    put(cyl(0.018, 0.012, 'z', 36), alu, sb);
    put(cyl(0.0145, 0.016, 'z', 36), this.startMat, sb);
    this.controls.add(sb);
    const hz = new THREE.Group();
    facing(hz, v3(0.264, 0.186, 0), 0.12);
    put(roundedBox(0.032, 0.014, 0.008, 0.003), piano, hz);
    const tri = new THREE.Shape([new THREE.Vector2(-0.006, -0.0045), new THREE.Vector2(0.006, -0.0045), new THREE.Vector2(0, 0.0055)]);
    put(new THREE.ShapeGeometry(tri).translate(0, 0, 0.0046), this.hazardMat, hz);
    this.controls.add(hz);

    // ------------------------------------------------------------ volant et commodos
    facing(this.wheel, WHEEL.hub, WHEEL.tilt);
    this.wheel.add(this.wheelSpin);
    const Rw = WHEEL.radius;
    const style = look?.wheel ?? 'rond';
    const wood = style === 'bois' ? new THREE.MeshPhysicalMaterial({ color: 0x6d3d1c, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 }) : null;
    // jante : ronde, à méplat, ou volant de course aplati en haut et en bas
    const cut = style === 'meplat' ? [-0.8, 2] : style === 'course' ? [-0.7, 0.74] : null;
    let rim: THREE.BufferGeometry;
    if (cut) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < 96; i++) {
        const a = (i / 96) * 2 * Math.PI;
        const s = Math.sin(a);
        const soften = (y: number, lim: number, sign: number): number => (sign * y > sign * lim ? lim + (y - lim) * 0.12 : y);
        pts.push(v3(Math.cos(a) * Rw, soften(soften(s, cut[0], -1), cut[1], 1) * Rw, 0));
      }
      rim = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 160, style === 'course' ? 0.0172 : 0.0158, 18, true);
    } else rim = new THREE.TorusGeometry(Rw, wood ? 0.0128 : 0.0152, 20, 110);
    put(setUV(rim, 9), wood ?? soft, this.wheelSpin, true);
    // méplats de cuir perforé et repère à midi
    const grip = (a: number, span: number, mat: THREE.Material, r = 0.0158): void => {
      put(setUV(new THREE.TorusGeometry(Rw, r, 18, 26, span).rotateZ(a - span / 2), 9), mat, this.wheelSpin);
    };
    if (!wood) {
      if (style !== 'course') grip(Math.PI / 2, 0.09, new THREE.MeshStandardMaterial({ color: 0xd9291c, roughness: 0.6 }));
      grip(0.1, 0.55, tan, style === 'course' ? 0.0181 : 0.0163);
      grip(Math.PI - 0.1, 0.55, tan, style === 'course' ? 0.0181 : 0.0163);
      // couture intérieure de la jante
      for (const a of [-0.2, Math.PI - 0.38]) put(new THREE.TorusGeometry(Rw - 0.0158, 0.0011, 6, 30, 0.6).rotateZ(a).translate(0, 0, 0.003), stitch, this.wheelSpin);
    }
    if (style === 'course') {
      // boutons de couleur et rampe de diodes qui annonce le changement de rapport
      [[-0.052, 0.034, 0xe0301e], [0.052, 0.034, 0x2a7bff], [-0.056, 0.004, 0xe8b400], [0.056, 0.004, 0x2e9e4f], [-0.05, -0.027, 0xf0f0ee], [0.05, -0.027, 0xe2661a]].forEach(([x, y, hex]) => put(cyl(0.0068, 0.008, 'z', 18).translate(x, y, 0.014), new THREE.MeshStandardMaterial({ color: hex, roughness: 0.4 }), this.wheelSpin));
      put(roundedBox(0.112, 0.014, 0.012, 0.004).translate(0, 0.058, 0.006), dark, this.wheelSpin);
      for (let i = 0; i < 9; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: 0x111111, toneMapped: false });
        this.shiftLeds.push(mat);
        put(new THREE.CircleGeometry(0.0036, 14).translate(-0.048 + i * 0.012, 0.058, 0.0125), mat, this.wheelSpin);
      }
    }
    const spoke = (a: number, w0: number, w1: number): THREE.BufferGeometry => {
      const s = new THREE.Shape([new THREE.Vector2(0.03, -w0), new THREE.Vector2(Rw - 0.008, -w1), new THREE.Vector2(Rw - 0.008, w1), new THREE.Vector2(0.03, w0)]);
      const h = new THREE.Path([new THREE.Vector2(0.075, -w1 * 0.45), new THREE.Vector2(0.135, -w1 * 0.4), new THREE.Vector2(0.135, w1 * 0.4), new THREE.Vector2(0.075, w1 * 0.45)]);
      s.holes.push(h);
      return new THREE.ExtrudeGeometry(s, { depth: 0.006, bevelEnabled: true, bevelSize: 0.0015, bevelThickness: 0.0015, bevelSegments: 2 }).rotateZ(a).translate(0, 0, -0.014);
    };
    put(setUV(merge([spoke(0.06, 0.022, 0.013), spoke(Math.PI - 0.06, 0.022, 0.013), spoke(-Math.PI / 2, 0.026, 0.016)]), 8), alu, this.wheelSpin, true);
    put(setUV(roundedBox(0.1, 0.088, 0.036, 0.022).translate(0, 0.002, -0.006), 5), soft, this.wheelSpin, true);
    const logo = canvasTex(256, 256, (c) => {
      c.fillStyle = '#15171b';
      c.beginPath();
      c.arc(128, 128, 126, 0, 7);
      c.fill();
      c.strokeStyle = '#c9ced6';
      c.lineWidth = 9;
      c.beginPath();
      c.arc(128, 128, 118, 0, 7);
      c.stroke();
      c.fillStyle = '#ffb020';
      c.font = `italic 900 150px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('D', 122, 138);
    });
    put(new THREE.CircleGeometry(0.02, 40).translate(0, 0.003, 0.0125), new THREE.MeshStandardMaterial({ map: logo, roughness: 0.4, metalness: 0.3 }), this.wheelSpin);
    this.controls.add(this.wheel);
    const shroud = new THREE.Group();
    facing(shroud, WHEEL.hub, WHEEL.tilt);
    put(setUV(roundedBox(0.092, 0.086, 0.15, 0.024).translate(0, -0.004, -0.11), 6), soft, shroud);
    this.trim.add(shroud);
    const stalk = (side: number, g: THREE.Group): void => {
      const hub = new THREE.Group();
      facing(hub, WHEEL.hub, WHEEL.tilt);
      g.position.set(0.04 * side, 0.006, -0.062);
      put(merge([tubeBetween(v3(0, 0, 0), v3(0.075 * side, 0.004, 0.012), 0.0045, 12, 0.006), roundedBox(0.04, 0.013, 0.013, 0.006).translate(0.09 * side, 0.005, 0.014)]), dark, g);
      hub.add(g);
      this.controls.add(hub);
    };
    stalk(-1, this.stalkL);
    stalk(1, new THREE.Group());

    // ------------------------------------------------------------ pédales
    const pedal = (z: number, pivot: number, w: number, h: number, bottom = false): void => {
      const g = new THREE.Group();
      g.position.set(PEDAL.x, pivot, z);
      const L = pivot - PEDAL.pad;
      put(setUV(merge([box(0.009, L - 0.02, 0.022, 0, -(L - 0.02) / 2, 0), cyl(0.013, 0.034, 'z', 20)]), 6), alu, g, true);
      const pad = roundedBox(w, h, 0.008, 0.006);
      pad.rotateY(-Math.PI / 2).rotateZ(bottom ? 0.1 : 0.16).translate(-0.01, -L + (bottom ? 0.03 : 0.012), 0);
      put(setUV(pad, 8), alu, g, true);
      const studs = merge(Array.from({ length: bottom ? 10 : 6 }, (_, i) => cyl(0.0045, 0.004, 'x', 12).translate(-0.017 - (bottom ? 0.0 : 0), -L + (bottom ? -0.02 + 0.021 * (i % 5) : 0.001 + 0.022 * (i % 2)) + 0.004, (bottom ? 0.02 * (Math.floor(i / 5) - 0.5) : 0.021 * (Math.floor(i / 2) - 1)))));
      put(studs, m.rubber, g);
      this.pedals.push(g);
      this.controls.add(g);
    };
    pedal(PEDAL.clutchZ, PEDAL.pivot, 0.068, 0.052);
    this.pedals[0].visible = v.gearbox.hasPedal;
    pedal(PEDAL.brakeZ, PEDAL.pivot, 0.072, 0.052);
    pedal(PEDAL.gasZ, PEDAL.gasPivot, 0.048, 0.12, true);
    put(cyl(0.007, 0.16, 'z', 16).translate(PEDAL.x, PEDAL.pivot, -0.442), m.steel, this.controls);
    // habitacle plus ou moins large que celui d'origine : planche à ses cotes, commandes du conducteur devant son siège
    this.group.position.set(desk.cab.dx, desk.cab.dy, 0);
    this.trim.scale.z = desk.cab.k;
    for (const o of this.controls.children) if (o.position.z < -0.1 || (o as THREE.Mesh).isMesh) o.position.z += desk.dz;
    // tout sauf le volant : inutile de le dessiner vu du dehors, à travers les vitres teintées
    for (const o of [...this.controls.children]) if (o !== this.wheel) (o === pod || o === sg || o === sb ? this.dash : this.fine).add(o);
    this.controls.add(this.fine, this.dash);
    // les garnitures seront découpées par la coupe « voir à travers », pas les commandes : chacune ses matières
    const own = new Map<THREE.Material, THREE.Material>();
    this.trim.traverse((o) => {
      const q = o as THREE.Mesh;
      if (!q.isMesh) return;
      const mat = q.material as THREE.Material;
      if (!own.has(mat)) own.set(mat, mat.clone());
      q.material = own.get(mat)!;
    });
    // une centaine de petites pièces fixes, fondues par matière ; ce qui bouge garde son repère
    this.lever.updateMatrix();
    fuse(this.group, [this.trim, this.controls, this.fine, this.dash, this.wheel, this.wheelSpin, this.lever, this.handbrake, this.stalkL, this.needled, this.lightKnob.userData.k as THREE.Group, this.centre.group, ...this.pedals]);
    this.centre.settle();
    this.display = look ? displayOf(look.id) : { form: 'horizontal', size: 'normal' };
  }

  /** Jauge à flotteur : lit la hauteur de liquide là où elle est posée, donc elle bouge un peu en virage, comme une vraie. */
  private fuelSender(v: Vehicle): number {
    return clamp(v.fuel.depthAt(0.05, 0.05) / (v.fuel.spec.tank.ly * 0.87), 0, 1);
  }

  /** @param shift levier et tringles de boîte (colonne, rangée) : la même position pour le pommeau et pour les baladeurs. */
  update(dt: number, v: Vehicle, night: boolean, shift: { col: number; row: number }): void {
    this.t += dt;
    const e = v.engine;
    const feed = v.harness.get('bord');
    const live = e.ignition && !feed.blown && !feed.cut ? clamp((v.electrical.voltage - 6.5) / 3, 0, 1) : 0;
    const show = this.preview && live === 0;
    const power = show ? 1 : live;
    const back = power * (v.electrical.headlights || night ? 0.75 : 0.32);
    this.face.emissiveIntensity = 0.02 + back;
    // vus du dehors, les compteurs sont cachés : seules leurs valeurs continuent
    const seen = this.dash.visible;
    const needles = seen && this.needled.visible;
    this.dials.forEach((d, i) => {
      const to = power > 0 ? clamp(d.read(v), 0, 1.02) : 0;
      d.value += (to - d.value) * (1 - Math.exp(-dt * d.rate));
      if (!needles) return;
      const a = DIAL_START - DIAL_SWEEP * d.value - Math.PI / 2;
      const [c, n] = [Math.cos(a) * d.r, Math.sin(a) * d.r];
      this.needles.setMatrixAt(i, HAND.set(c, -n, 0, d.x, n, c, 0, d.y, 0, 0, 1, 0.004, 0, 0, 0, 1));
    });
    if (needles) this.needles.instanceMatrix.needsUpdate = true;
    const check = e.ignition && this.selfTest < 1.4; // au contact, tous les voyants s'allument un instant (test des ampoules)
    this.selfTest = e.ignition ? this.selfTest + dt : 0;
    this.lamps.forEach((l, i) => {
      const on = power > 0 && (check || l.on(v));
      if (on === l.lit) return;
      l.lit = on;
      const k = on ? 1.5 : 0.05;
      const n = this.lampInk.count / this.lamps.length;
      for (let c = 0; c < n; c++) this.lampInk.setXYZW(i * n + c, l.ink.r * k, l.ink.g * k, l.ink.b * k, on ? 1 : 0.35);
      this.lampInk.needsUpdate = true;
    });
    this.startMat.emissiveIntensity = e.running ? 1.3 : e.ignition ? 0.6 + 0.5 * Math.sin(this.t * 6) : 0.12;
    this.hazardMat.emissiveIntensity = v.harness.hazard && v.harness.relay ? 2.2 : 0;

    // volant, pédales, levier, frein à main
    this.wheelSpin.rotation.z = v.steering.wheel;
    this.stalkL.rotation.z = v.harness.leftOn ? 0.16 : v.harness.rightOn ? -0.16 : 0;
    (this.lightKnob.userData.k as THREE.Group).rotation.z = v.electrical.headlights ? -1.05 : 0;
    const arm = PEDAL.pivot - PEDAL.pad;
    this.pedals[0].rotation.z = Math.asin(clamp((0.13 * v.clutch.pedal) / arm, 0, 0.8)); // débattement d'embrayage : 13 cm
    this.pedals[1].rotation.z = Math.asin(clamp(v.brakes.pedalTravel / arm, 0, 0.8));
    this.pedals[2].rotation.z = 0.32 * v.throttleEff;
    this.lever.rotation.set(Math.asin((SHIFT_Z * shift.col) / SHIFT_ARM), 0, -Math.asin((SHIFT_TRAVEL * shift.row) / SHIFT_ARM));
    this.handbrake.rotation.z = 0.06 + 0.5 * v.handbrakeEff;

    const top = v.spec.engine.limiterRpm;
    const lit = power > 0 && v.thermal ? clamp((v.rpm / top - 0.62) / 0.35, 0, 1) * this.shiftLeds.length : 0;
    this.shiftLeds.forEach((q, i) => q.color.setHex(i < 4 ? 0x20e060 : i < 7 ? 0xffb020 : 0xff2a1c).multiplyScalar(i < lit ? (lit >= this.shiftLeds.length && this.t % 0.12 < 0.05 ? 0.2 : 2.2) : 0.03));

    this.odometer += Math.abs(v.speed) * dt;
    if (this.figures.mesh.visible) {
      this.lights.length = 0;
      for (const l of this.lamps) if (l.lit) this.lights.push(l);
      this.figures.mesh.material.color.setScalar(night ? 0.72 : 1);
      this.figures.demo = show;
      this.figures.update(dt, v, show ? 9 : this.selfTest, seen);
    }
    this.acc += dt;
    this.screenAcc += dt;
    // l'écran central ne se redessine que si quelqu'un peut le voir : à sa place, ou agrandi devant le joueur
    const watched = seen || this.screenRate > 12;
    const tablet = this.tablet.dirty ? 99 : watched ? this.screenAcc * Math.max(this.screenRate, this.close && this.deck?.live ? (this.lean ? 9 : 15) : 0) : 0;
    const figures = this.figures.mesh.visible && seen ? this.figures.stale * (this.close ? (this.lean ? 15 : 30) : this.lean ? 2 : 6) : 0;
    const lcd = this.needled.visible && seen ? this.acc / 0.125 : 0;
    this.belowAcc += dt;
    // la carte et les options n'ont pas besoin d'aller vite : trois images par seconde, davantage quand le pilote conduit
    const below = this.centre.tall && watched && this.deck ? this.belowAcc * (this.close || this.screenRate > 12 ? (this.deck.live ? 12 : 3) : 0.7) * (this.lean ? 0.5 : 1) + (this.freshDeck ? 99 : 0) : 0;
    // un seul écran redessiné et envoyé à la fois, et seulement à son tour
    const most = Math.max(tablet, figures, lcd, below);
    if (most < 1 || (!this.turn && most < 99)) return;
    if (most === tablet) {
      const since = Math.min(this.screenAcc, 0.4);
      if (this.deck) this.deck.draw(this.screen.c, this.tablet, v, live, since, this.centre.tall);
      else this.tablet.draw(this.screen.c, v, live, since);
      this.screenAcc = 0;
      this.screen.t.needsUpdate = true;
      this.onDraw?.();
    } else if (most === below) {
      this.belowAcc = 0;
      this.freshDeck = false;
      this.deck?.below(this.below.c, v, live);
      this.below.t.needsUpdate = true;
      this.onDraw?.();
    } else if (most === figures) this.figures.draw(v, power, this.lights, gearLetter(v), this.odometer);
    else {
      this.acc = 0;
      this.drawLcd(v, power);
    }
  }
  /** Cette image a la place de redessiner un écran (voir `Turns`). */
  turn = true;
  /** Prévenu à chaque nouveau dessin (copie agrandie de l'écran). */
  onDraw: (() => void) | null = null;

  /** Écran central choisi au garage : son sens et sa taille. */
  set display(d: Display) {
    this.centre.set(d);
    this.refreshDeck();
  }
  /** Une option vient de changer : tout ce qui la montre est redessiné sans attendre. */
  refreshDeck(): void {
    this.freshDeck = true;
    this.tablet.dirty = true;
  }
  private freshDeck = false;

  /** Cuirs et coutures changés au garage, sans rien reconstruire. */
  dress(c: CarConfig): void {
    this.dyes.soft.color.set(c.leather).lerp(new THREE.Color(0x1c1d21), 0.45);
    this.dyes.tan.color.set(c.accent);
    this.dyes.stitch.color.set(c.stitch || '#3a3c42');
  }
  /** Compteurs choisis : aiguilles ou écran numérique, et ce que montre cet écran. S'applique sans reconstruire la voiture. */
  set gauges(d: Dials) {
    const on = isDigital(d.kind, this.wired);
    this.figures.mesh.visible = on;
    this.figures.face = d.face;
    this.needled.visible = !on;
  }
  get digital(): boolean {
    return this.figures.mesh.visible;
  }
  /** Qualités basses : écran numérique dessiné en plus petit, et moins souvent. */
  set light(on: boolean) {
    this.lean = on;
    this.figures.fine = on ? 0.6 : 1;
  }
  private lean = false;
  private selfTest = 0;

  private drawLcd(v: Vehicle, power: number): void {
    const { c, t } = this.lcd;
    c.fillStyle = power ? '#0c1512' : '#050607';
    c.fillRect(0, 0, 320, 112);
    if (power) {
      const g = v.gearbox;
      c.fillStyle = '#8df5c4';
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      c.font = `800 82px ${FONT}`;
      c.fillText(gearLetter(v), 16, 60);
      void g;
      c.font = `600 34px ${FONT}`;
      c.textAlign = 'right';
      c.fillText(`${(this.odometer / 1000).toFixed(1).replace('.', ',')} km`, 306, 34);
      c.fillText(`${Math.round(Math.abs(v.speed) * 3.6)} km/h`, 306, 82);
    }
    t.needsUpdate = true;
  }
}
