import * as THREE from 'three';
import { Kit } from '../city/kit';
import { GLOW } from '../render/hdr';
import { fbm, makePBR } from '../render/materials';
import { WET } from '../render/wet';
import type { PhysicsWorld } from '../sim/world';
import { CARS, PAINTS, carGeometry } from '../city/carShapes';
import { FLOORS, LIGHTS, WALLS, accentColor, floorCanvas, type Decor } from './decor';
import { SectionalDoor, signTexture } from './site';

/** Dimensions intérieures (demi-longueur, demi-largeur, hauteur) et place dans le monde : très loin de la ville, donc jamais visible d'elle. */
const HX = 30;
const HZ = 18;
const H = 9.2;
export const ROOM = { x: 3000, y: 400, z: 3000 };
/** Rayon du plateau tournant. */
const PLATE = 4.15;
const LAMP_Y = 4.62;

/** Zones de lumière au plafond (x, hauteur, z, rangée qui les allume, force) : la ruche au-dessus du plateau, puis les rampes du reste du hall. */
const SPOTS: [number, number, number, number, number][] = [
  ...[-4.4, 0, 4.4].flatMap((x, i) => [-1.7, 1.7].map((z): [number, number, number, number, number] => [x, LAMP_Y, z, i, 11.5])),
  ...[-22, 0, 22].flatMap((x, i) => [-12, 12].map((z): [number, number, number, number, number] => [x, 7.6, z, i, 34])),
  [-21, 7.6, 0, 0, 30],
  [21, 7.6, 0, 2, 30],
];
const LAMPS = { value: SPOTS.map(([x, y, z]) => new THREE.Vector4(ROOM.x + x, ROOM.y + y, ROOM.z + z, 0)) };
const FILL = { value: 0 };
/** Teinte des néons (réglage de l'ambiance). */
const LAMP_C = { value: new THREE.Color(1, 0.972, 0.93) };

const HALL_GLSL = /* glsl */ `
uniform vec4 uLamps[${SPOTS.length}]; uniform float uFill; uniform vec3 uLampC; varying vec3 vHall;
/** Lumière des dalles de néons : chaque zone éclaire vers le bas, d'autant moins qu'on en est loin. */
vec3 hallLight(vec3 p, vec3 n) {
  float e = 0.0;
  for (int i = 0; i < ${SPOTS.length}; i++) { vec3 d = uLamps[i].xyz - p; float q = dot(d, d); vec3 l = d * inversesqrt(q); e += uLamps[i].w * max(dot(n, l) * 0.82 + 0.18, 0.0) * (0.12 + 0.88 * max(l.y, 0.0)) / (q + 2.2); }
  // lumière renvoyée par le sol et les murs
  float up = 0.5 + 0.5 * n.y;
  return uLampC * e + uFill * uLampC * mix(vec3(0.075, 0.07, 0.065), vec3(0.05, 0.055, 0.065), up);
}`;

/** Matière du décor : couleur, métal, rugosité et éclat propre lus sur les sommets, lumière des néons calculée sur place. */
function hallMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  m.customProgramCacheKey = () => 'atelier-decor';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLamps = LAMPS;
    sh.uniforms.uFill = FILL;
    sh.uniforms.uLampC = LAMP_C;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aMat; varying vec3 vMat; varying vec3 vHall;').replace('#include <project_vertex>', '#include <project_vertex>\n vMat = aMat; vHall = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vMat;\n${HALL_GLSL}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMat.y;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.x;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * (1.0 - 0.75 * metalnessFactor) * hallLight(vHall, inverseTransformDirection(normal, viewMatrix)) + vColor.rgb * vMat.z * uFill;');
  };
  return m;
}

/** Sol en béton ciré : il renvoie l'image nette de ce qui est posé dessus, un peu plus floue en s'éloignant. */
function floorMaterial(aniso: number): THREE.MeshStandardMaterial {
  const p = makePBR(512, (u, v, o) => {
    const a = fbm(u, v, 5, 5, 3);
    const b = fbm(u, v, 40, 3, 9);
    const w = fbm(u, v, 14, 3, 21);
    const s = 0.17 + 0.075 * (a - 0.5) + 0.022 * (b - 0.5);
    o[0] = s * 1.0;
    o[1] = s * 1.02;
    o[2] = s * 1.06;
    o[3] = 0.2 + 0.22 * w * a;
    o[4] = 0;
    o[5] = 0.4 * b;
  }, 0.35);
  for (const t of [p.map, p.normalMap, p.orm]) {
    t.repeat.set((2 * HX) / 5, (2 * HZ) / 5);
    t.anisotropy = aniso;
  }
  const m = new THREE.MeshStandardMaterial({ map: p.map, normalMap: p.normalMap, roughnessMap: p.orm, metalness: 0 });
  m.customProgramCacheKey = () => 'atelier-sol';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uLamps: LAMPS, uFill: FILL, uLampC: LAMP_C, uPlanar: WET.uPlanar, uPlanarM: WET.uPlanarM, uPlanarOn: WET.uPlanarOn });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHall;').replace('#include <project_vertex>', '#include <project_vertex>\n vHall = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D uPlanar; uniform mat4 uPlanarM; uniform float uPlanarOn;\n${HALL_GLSL}`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * hallLight(vHall, inverseTransformDirection(normal, viewMatrix));')
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        { vec4 q = uPlanarM * vec4(vHall, 1.0); vec3 V = normalize(vViewPosition); float F = 0.035 + 0.6 * pow(1.0 - clamp(dot(normal, V), 0.0, 1.0), 4.0);
          if (uPlanarOn > 0.5 && q.w > 0.0) {
            vec2 uv = q.xy / q.w + (normal.xy - normalize(vNormal).xy) * 0.035; float r = roughnessFactor * 5.5; vec3 c = vec3(0.0);
            for (int i = -1; i <= 1; i++) c += textureLod(uPlanar, clamp(uv + vec2(0.0, float(i) * 0.006 * (1.0 + r)), 0.002, 0.998), r).rgb * (i == 0 ? 0.5 : 0.25);
            reflectedLight.indirectSpecular = c * F;
          } }`,
      );
  };
  return m;
}

/** Dessin d'un hexagone de néons : segments du contour, sans doubler ceux des voisins. */
function hexGrid(cols: number, rows: number, a: number): { x: number; z: number; r: number }[][] {
  const out: { x: number; z: number; r: number }[][] = [[], [], []];
  const seen = new Set<string>();
  const w = Math.sqrt(3) * a;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols - (j % 2); i++) {
      const cx = (i - (cols - 1) / 2 + (j % 2) * 0.5) * w;
      const cz = (j - (rows - 1) / 2) * 1.5 * a;
      const zone = cx < -w * 0.9 ? 0 : cx > w * 0.9 ? 2 : 1;
      for (let k = 0; k < 6; k++) {
        const t = (k * Math.PI) / 3;
        const [x, z] = [cx + Math.cos(t) * (w / 2), cz + Math.sin(t) * (w / 2)];
        const id = `${Math.round(x * 50)} ${Math.round(z * 50)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out[zone].push({ x, z, r: -t + Math.PI / 2 });
      }
    }
  return out;
}

/** Le grand atelier : plateau, plafond de néons en nid d'abeille, outillage, pneus, pont élévateur, verrière. */
export class GarageRoom {
  readonly group = new THREE.Group();
  /** Porte d'entrée, derrière la voiture, et porte de sortie, devant elle. */
  readonly door: SectionalDoor;
  readonly exit: SectionalDoor;
  /** Reflets de l'atelier, pour la peinture de la voiture. */
  env: THREE.Texture | null = null;
  /** Lumière d'ambiance simple, pour le décor lui-même. */
  readonly base: THREE.Texture;
  /** Zone où la caméra peut se promener. */
  readonly bounds = new THREE.Box3(new THREE.Vector3(ROOM.x - 14.5, ROOM.y + 0.12, ROOM.z - 11.5), new THREE.Vector3(ROOM.x + 14.5, ROOM.y + H - 1.6, ROOM.z + 11.5));
  readonly floor = new THREE.Vector3(ROOM.x, ROOM.y, ROOM.z);
  private readonly tubes: THREE.MeshBasicMaterial[] = [];
  /** Lumières d'accent ; `mood` : prend la couleur d'ambiance choisie. */
  private readonly accents: { m: THREE.MeshBasicMaterial; hex: number; k: number; mood?: boolean }[] = [];
  private readonly skin: THREE.MeshStandardMaterial;
  private readonly soil: THREE.MeshStandardMaterial;
  private readonly concrete: THREE.Texture;
  private readonly walls: THREE.MeshBasicMaterial[] = [];
  private readonly lit = [0, 0, 0];
  private readonly want = [0, 0, 0];
  /** Secondes avant que chaque rangée s'allume. */
  private readonly wait = [0, 0, 0];
  /** Secondes depuis l'allumage de chaque rangée. */
  private readonly since = [0, 0, 0];
  private neon!: THREE.MeshBasicMaterial;
  private accent = 0;
  private dimmed = 1;
  private readonly cube: THREE.WebGLCubeRenderTarget;
  private readonly pmrem: THREE.PMREMGenerator;
  private out: THREE.WebGLRenderTarget | null = null;
  /** Appelé quand une rangée de néons s'allume (son). */
  onLamp: (row: number) => void = () => undefined;

  constructor(private readonly r: THREE.WebGLRenderer, physics: PhysicsWorld) {
    this.group.position.set(ROOM.x, ROOM.y, ROOM.z);
    this.group.visible = false;
    const mat = hallMaterial();
    const k = new Kit();
    // `mt(couleur, rugosité, métal, éclat)`
    const wall = 0x3a4048;
    const dark = 0x15181c;
    const plaster = 0x8d949c;

    // ---------------------------------------------------------------- murs, plafond
    const face = (w: number, h: number, x: number, y: number, z: number, ry: number, hex: number, rough: number): void => void k.move(x, y, z, 0, ry).mt(hex, rough).add(new THREE.PlaneGeometry(w, h)).move();
    const skin = new Kit();
    for (const [w, x, z, ry] of [[2 * HX, 0, -HZ, 0], [2 * HX, 0, HZ, Math.PI], [2 * HZ, -HX, 0, Math.PI / 2], [2 * HZ, HX, 0, -Math.PI / 2]] as const) {
      face(w, 1.25, x, 0.625, z, ry, 0x1d2126, 0.45);
      // le haut des murs a sa propre matière : sa couleur se choisit
      skin.move(x, 1.25 + (H - 1.25) / 2, z, 0, ry).mt(0xffffff, 0.85).add(new THREE.PlaneGeometry(w, H - 1.25)).move();
    }
    void plaster;
    k.move(0, H, 0, Math.PI / 2).mt(0x101216, 0.95).add(new THREE.PlaneGeometry(2 * HX, 2 * HZ)).move();
    // liseré jaune et plinthe
    for (const [w, d, x, z] of [[2 * HX, 0.03, 0, -HZ + 0.015], [2 * HX, 0.03, 0, HZ - 0.015], [0.03, 2 * HZ, -HX + 0.015, 0], [0.03, 2 * HZ, HX - 0.015, 0]] as const) {
      k.mt(0xe9a81d, 0.5).box(w, 0.045, d, x, 1.26, z);
      k.mt(dark, 0.6).box(w + (w < 1 ? 0.02 : 0), 0.14, d + (d < 1 ? 0.02 : 0), x, 0.07, z);
    }
    // poteaux d'acier et poutres treillis
    for (const x of [-HX + 0.2, -18, -6.3, 6.3, 18, HX - 0.2]) {
      for (const s of [-1, 1]) {
        k.mt(wall, 0.5, 0.4).box(0.24, H, 0.05, x, H / 2, s * (HZ - 0.06)).box(0.24, H, 0.05, x, H / 2, s * (HZ - 0.3)).box(0.05, H, 0.24, x, H / 2, s * (HZ - 0.18));
        k.mt(0xe9a81d, 0.5).box(0.26, 0.5, 0.3, x, 0.36, s * (HZ - 0.18));
      }
      k.mt(0x23272d, 0.5, 0.5).box(0.12, 0.1, 2 * HZ, x, H - 0.12, 0).box(0.12, 0.08, 2 * HZ, x, H - 0.66, 0);
      for (let i = 0; i < 39; i++) k.move(x, H - 0.39, -HZ + 0.46 + i * 0.923, i % 2 ? 0.72 : -0.72).mt(0x23272d, 0.5, 0.5).box(0.05, 0.72, 0.05).move();
    }
    // gaines de ventilation
    k.move(0, H - 0.62, -HZ + 1.05, 0, 0, Math.PI / 2).mt(0x9ba3ab, 0.32, 0.9).add(new THREE.CylinderGeometry(0.3, 0.3, 2 * HX - 1, 24)).move();
    for (let i = 0; i < 21; i++) k.move(-HX + 1.4 + i * 2.86, H - 0.62, -HZ + 1.05, 0, 0, Math.PI / 2).mt(0x838b93, 0.35, 0.9).add(new THREE.CylinderGeometry(0.325, 0.325, 0.06, 24)).move();

    // ---------------------------------------------------------------- mur du fond (−z) : établi, armoires, panneau d'outils
    const zW = -HZ;
    for (let i = 0; i < 7; i++) {
      const x = -4.9 + i * 1.16;
      k.mt(0xa8131c, 0.28, 0.1).box(1.12, 0.92, 0.62, x, 0.5, zW + 0.36);
      for (let q = 0; q < 4; q++) {
        k.mt(0xc01a24, 0.25, 0.1).box(1.04, 0.19, 0.02, x, 0.17 + q * 0.215, zW + 0.68);
        k.mt(0xc9ced4, 0.25, 1).box(0.62, 0.022, 0.03, x, 0.235 + q * 0.215, zW + 0.7);
      }
      k.mt(dark, 0.7).cyl(0.05, 0.05, 0.06, 12, x - 0.45, 0, zW + 0.55).cyl(0.05, 0.05, 0.06, 12, x + 0.45, 0, zW + 0.55);
    }
    k.mt(0x8a5a34, 0.5).box(8.2, 0.055, 0.72, -1.42, 0.99, zW + 0.38);
    k.mt(0x2b3037, 0.6).box(8.2, 1.35, 0.04, -1.42, 1.95, zW + 0.03);
    for (let i = 0; i < 40; i++) for (let j = 0; j < 6; j++) k.mt(0x14171b, 0.9).box(0.02, 0.02, 0.006, -5.36 + i * 0.202, 1.42 + j * 0.21, zW + 0.053);
    // clés plates, marteaux, tournevis, pinces
    for (let i = 0; i < 12; i++) {
      const [x, l] = [-5.1 + i * 0.17, 0.44 - i * 0.022];
      k.mt(0xd5dae0, 0.18, 1).box(0.032, l, 0.012, x, 2.3 - l / 2, zW + 0.07).cyl(0.034, 0.034, 0.014, 12, x, 2.3, zW + 0.065);
      k.move(x, 2.3, zW + 0.07, Math.PI / 2).add(new THREE.TorusGeometry(0.03, 0.011, 8, 16).rotateX(Math.PI / 2)).move();
    }
    for (let i = 0; i < 9; i++) k.mt([0xd6341f, 0x1f63c0, 0xe9a81d][i % 3], 0.4).cyl(0.019, 0.019, 0.13, 10, -2.85 + i * 0.12, 2.18, zW + 0.08).mt(0xd5dae0, 0.2, 1).cyl(0.006, 0.006, 0.2, 8, -2.85 + i * 0.12, 1.98, zW + 0.08);
    for (let i = 0; i < 4; i++) k.mt(0x7a4d28, 0.6).box(0.03, 0.34, 0.03, -1.5 + i * 0.24, 2.12, zW + 0.08).mt(0x9aa2ab, 0.3, 1).box(0.15, 0.05, 0.05, -1.5 + i * 0.24, 2.31, zW + 0.08);
    for (let i = 0; i < 5; i++) k.move(-0.4 + i * 0.2, 2.24, zW + 0.08, 0, 0, 0.12).mt(0xc01a24, 0.45).box(0.022, 0.2, 0.02, -0.02, -0.1).box(0.022, 0.2, 0.02, 0.03, -0.1).mt(0x8b939b, 0.3, 1).box(0.05, 0.09, 0.02, 0.005, 0.03).move();
    for (let i = 0; i < 8; i++) k.mt(0xb9c0c8, 0.2, 1).cyl(0.03 + i * 0.004, 0.03 + i * 0.004, 0.07, 14, 1.0 + i * 0.115, 1.52, zW + 0.1);
    k.mt(0x23272d, 0.5).box(1.0, 0.03, 0.12, 1.4, 1.5, zW + 0.1);
    // étau, bidons, perceuse sur l'établi
    k.mt(0x1f63c0, 0.35, 0.2).box(0.24, 0.16, 0.3, 1.95, 1.1, zW + 0.5).box(0.1, 0.12, 0.34, 1.95, 1.22, zW + 0.55).mt(0xc9ced4, 0.25, 1).cyl(0.016, 0.016, 0.3, 10, 1.95, 1.0, zW + 0.78);
    for (let i = 0; i < 4; i++) k.mt([0xe9a81d, 0x2b3037, 0xd6341f, 0x2f8a4c][i], 0.35).box(0.17, 0.27, 0.1, -4.9 + i * 0.22, 1.155, zW + 0.24).mt(dark, 0.5).cyl(0.025, 0.025, 0.04, 10, -4.95 + i * 0.22, 1.29, zW + 0.24);
    // extincteur, compresseur d'air rouge
    k.mt(0xc01a24, 0.3).cyl(0.085, 0.085, 0.5, 18, 3.35, 0.9, zW + 0.16).mt(dark, 0.4).cyl(0.03, 0.03, 0.1, 10, 3.35, 1.4, zW + 0.16);
    k.move(4.9, 0.5, zW + 0.6, 0, 0, Math.PI / 2).mt(0xc01a24, 0.32).add(new THREE.CylinderGeometry(0.27, 0.27, 1.15, 26)).add(new THREE.SphereGeometry(0.27, 26, 10, 0, 6.283, 0, 1.571).translate(0, 0.575, 0)).add(new THREE.SphereGeometry(0.27, 26, 10, 0, 6.283, 1.571, 1.571).translate(0, -0.575, 0)).move();
    k.mt(0x23272d, 0.5, 0.4).box(0.5, 0.3, 0.3, 4.7, 0.95, zW + 0.6).mt(0x9aa2ab, 0.3, 1).cyl(0.13, 0.13, 0.24, 20, 5.15, 0.82, zW + 0.6);

    // ---------------------------------------------------------------- mur de la porte (−x) : râteliers de pneus
    const tyre = (x: number, y: number, z: number, R = 0.33, w = 0.12): void => {
      k.move(x, y, z).mt(0x17181a, 0.92).add(new THREE.TorusGeometry(R - w * 0.82, w, 12, 30)).move();
    };
    for (const s of [-1, 1]) {
      const zc = s * 7.2;
      for (const e of [-1, 1]) for (const dx of [0.12, 0.62]) k.mt(0xe9a81d, 0.45, 0.3).box(0.06, 2.9, 0.06, -HX + dx, 1.45, zc + e * 1.95);
      for (let q = 0; q < 3; q++) {
        for (const dx of [0.17, 0.57]) k.mt(0x4a5059, 0.45, 0.5).box(0.05, 0.05, 3.9, -HX + dx, 0.36 + q * 0.92, zc);
        for (let i = 0; i < 13; i++) tyre(-HX + 0.37, 0.72 + q * 0.92, zc - 1.72 + i * 0.287);
      }
    }
    // ---------------------------------------------------------------- mur opposé (+x) : étagères de pièces et jantes accrochées
    for (const zc of [-11.6, -7.2, 7.2]) {
      for (let q = 0; q < 5; q++) k.mt(0x4a5059, 0.45, 0.5).box(0.6, 0.035, 3.8, HX - 0.34, 0.1 + q * 0.62, zc);
      for (const e of [-1, 0, 1]) for (const dx of [0.06, 0.62]) k.mt(0x2b3037, 0.5, 0.5).box(0.045, 2.62, 0.045, HX - dx, 1.31, zc + e * 1.88);
      const tones = [0x9c7b52, 0x2f5f9e, 0x40464e, 0xa8131c, 0xb8bec5, 0x7c8f6a];
      let n = zc > 0 ? 3 : 11;
      for (let q = 0; q < 4; q++)
        for (let z = -1.75; z < 1.55; ) {
          n = (n * 16807) % 2147483647;
          const [w, h, d] = [0.26 + (n % 7) * 0.05, 0.2 + (n % 5) * 0.06, 0.34 + (n % 4) * 0.05];
          k.mt(tones[n % 6], 0.7).box(d, h, w, HX - 0.34, 0.12 + q * 0.62 + h / 2, zc + z + w / 2);
          if (n % 3 === 0) k.mt(0xe8eaec, 0.8).box(0.004, h * 0.4, w * 0.5, HX - 0.34 - d / 2 - 0.003, 0.12 + q * 0.62 + h / 2, zc + z + w / 2);
          z += w + 0.05 + (n % 3) * 0.04;
        }
    }
    for (let i = 0; i < 6; i++) {
      const z = [-12.6, -9.4, -6.2, 5.8, 7.2, 8.6][i];
      const rimTone = [0xc9ced4, 0x2b3037, 0xb0813c, 0xc9ced4, 0x7f858c, 0x2b3037][i];
      k.move(HX - 0.1, 3.55, z, 0, -Math.PI / 2);
      k.mt(rimTone, 0.22, 1).add(new THREE.TorusGeometry(0.43, 0.035, 10, 44)).add(new THREE.TorusGeometry(0.39, 0.02, 8, 44).translate(0, 0, -0.03));
      const arms = [5, 10, 7, 6, 12, 9][i];
      for (let a = 0; a < arms; a++) k.add(new THREE.BoxGeometry(0.34, 0.24 / arms + 0.022, 0.035).translate(0.23, 0, 0).rotateZ((a * 2 * Math.PI) / arms));
      k.add(new THREE.CylinderGeometry(0.075, 0.09, 0.06, 24).rotateX(Math.PI / 2)).move();
    }
    // ---------------------------------------------------------------- côté vitré (+z) : verrière, canapé, pont élévateur
    const bays = [-11.2, -8.4, -5.6, -2.8, 0, 2.8, 5.6, 8.4, 11.2];
    for (const x of bays) for (let j = 0; j < 3; j++) k.mt(dark, 0.5, 0.3).box(2.66, 1.92, 0.06, x, 2.5 + j * 1.98, HZ - 0.04);
    // ponts élévateurs à deux colonnes ; une voiture est levée sur chacun
    const lifts: [number, number][] = [[-19, -9.5], [19, -9.5]];
    for (const [lx, lz] of lifts) {
      for (const s of [-1, 1]) {
        const x = lx + s * 1.5;
        k.mt(0x1f63c0, 0.35, 0.2).box(0.34, 3.9, 0.3, x, 1.95, lz).mt(0x14171b, 0.6).box(0.5, 0.05, 0.6, x, 0.025, lz);
        for (const e of [-1, 1]) k.move(x - s * 0.1, 1.72, lz, 0, e * s * 0.55).mt(0xe9a81d, 0.45, 0.2).box(1.05, 0.1, 0.13, -s * 0.52).mt(0x14171b, 0.9).cyl(0.07, 0.07, 0.07, 14, -s * 1.0, 0.04).move();
      }
      k.mt(0x1f63c0, 0.35, 0.2).box(3.34, 0.16, 0.22, lx, 3.82, lz);
    }
    k.mt(0x2b1d17, 0.6).box(2.3, 0.4, 0.86, -8.4, 0.3, HZ - 0.8).box(2.3, 0.5, 0.2, -8.4, 0.66, HZ - 0.44).box(0.22, 0.32, 0.86, -9.5, 0.62, HZ - 0.8).box(0.22, 0.32, 0.86, -7.3, 0.62, HZ - 0.8);
    k.mt(0x8a5a34, 0.5).box(1.0, 0.05, 0.55, -8.4, 0.42, HZ - 1.75).mt(dark, 0.5).box(0.9, 0.38, 0.45, -8.4, 0.2, HZ - 1.75);
    furnish(k, HX, HZ, H);
    // fûts
    for (let i = 0; i < 3; i++) k.mt([0x1f63c0, 0xe9a81d, 0x2f8a4c][i], 0.4, 0.2).cyl(0.29, 0.29, 0.88, 26, 5.6 + i * 0.66, 0, -HZ + 0.5 + (i % 2) * 0.05).mt(0x14171b, 0.5, 0.4).cyl(0.297, 0.297, 0.03, 26, 5.6 + i * 0.66, 0.29, -HZ + 0.5 + (i % 2) * 0.05).cyl(0.297, 0.297, 0.03, 26, 5.6 + i * 0.66, 0.58, -HZ + 0.5 + (i % 2) * 0.05);
    // support de moteur : bloc, culasse, volant
    k.move(8.3, 0, -HZ + 1.6, 0, 0.5);
    k.mt(0xd6341f, 0.4, 0.2).box(0.09, 0.95, 0.09, 0.62, 0.48, 0).box(0.95, 0.08, 0.08, 0.2, 0.06, 0.3).box(0.95, 0.08, 0.08, 0.2, 0.06, -0.3).box(0.08, 0.08, 0.68, 0.62, 0.06, 0);
    k.mt(0x9aa2ab, 0.38, 0.9).box(0.62, 0.3, 0.36, 0.08, 0.92, 0).mt(0x2b3037, 0.5, 0.3).box(0.6, 0.12, 0.24, 0.08, 1.13, 0).mt(0xb9c0c8, 0.25, 1);
    k.add(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 28).rotateZ(Math.PI / 2).translate(-0.27, 0.84, 0));
    for (let i = 0; i < 4; i++) k.mt(0x7a4d28, 0.35, 0.9).add(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 12).rotateX(1.1).translate(-0.14 + i * 0.15, 0.97, 0.25));
    k.move();

    // ---------------------------------------------------------------- plateau tournant : disque strié, bord poli
    k.mt(0x565e67, 0.34, 0.55).add(new THREE.CylinderGeometry(PLATE, PLATE, 0.02, 128).translate(0, 0.006, 0));
    for (let i = 1; i < 7; i++) k.mt(0x8a929b, 0.25, 0.9).add(new THREE.RingGeometry(i * 0.62 - 0.008, i * 0.62 + 0.008, 110).rotateX(-Math.PI / 2).translate(0, 0.0175, 0));
    k.mt(0xb9c0c8, 0.2, 1).add(new THREE.RingGeometry(PLATE - 0.09, PLATE + 0.05, 128).rotateX(-Math.PI / 2).translate(0, 0.0185, 0));
    this.skin = hallMaterial();
    this.group.add(new THREE.Mesh(skin.build(), this.skin));
    // places de stationnement et voitures exposées
    const stalls: [number, number, number][] = [[-23, 11.5, Math.PI / 2 - 0.35], [-17.5, 11.5, Math.PI / 2 - 0.35], [17.5, 11.5, Math.PI / 2 + 0.35], [23, 11.5, Math.PI / 2 + 0.35]];
    for (const [x, z, a] of stalls) {
      k.move(x, 0, z, 0, a).mt(0xe9b21d, 0.5);
      for (const e of [-1, 1]) k.box(5.4, 0.006, 0.08, 0, 0.004, e * 1.5);
      k.box(0.08, 0.006, 3, -2.7, 0.004, 0).move();
    }
    [...stalls.map((q) => [...q, 0.01]), ...lifts.map(([x, z]) => [x, z, Math.PI / 2, 1.42])].forEach(([x, z, a, y], i) => {
      const m = new THREE.Mesh(shown(i % 4, PAINTS[(i * 5 + 2) % PAINTS.length]), mat);
      m.position.set(x, y, z);
      m.rotation.y = a;
      this.group.add(m);
    });
    const deco = new THREE.Mesh(k.build(), mat);
    deco.castShadow = false;
    deco.receiveShadow = true;
    this.group.add(deco);

    // ---------------------------------------------------------------- sol
    this.soil = floorMaterial(r.capabilities.getMaxAnisotropy());
    this.concrete = this.soil.map!;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(2 * HX, 2 * HZ).rotateX(-Math.PI / 2), this.soil);
    ground.receiveShadow = true;
    this.group.add(ground);

    // ---------------------------------------------------------------- lumières visibles
    const a = 0.98;
    // la ruche est suspendue par des câbles ; ailleurs, de longues rampes courent sous le plafond
    const wires = new Kit().mt(0x2b3037, 0.6, 0.5);
    for (const x of [-4.2, -1.4, 1.4, 4.2]) for (const z of [-2.3, 2.3]) wires.box(0.012, H - LAMP_Y, 0.012, x, (H + LAMP_Y) / 2, z);
    this.group.add(new THREE.Mesh(wires.build(), mat));
    hexGrid(5, 3, a).forEach((zone, i) => {
      const q = new Kit();
      for (const s of zone) q.move(s.x, LAMP_Y, s.z, 0, s.r).box(a - 0.1, 0.05, 0.05).move();
      for (const x of [[-26, -20.5, -15], [-9, 0, 9], [15, 20.5, 26]][i]) for (const z of [-13.5, -8.5, 8.5, 13.5]) q.box(4.4, 0.05, 0.12, x, H - 0.95, z);
      for (const z of i === 1 ? [] : [-3.5, 3.5]) q.box(9, 0.05, 0.12, (i - 1) * 20.5, H - 0.95, z);
      const m = new THREE.MeshBasicMaterial({ color: 0x000000 });
      this.tubes.push(m);
      this.group.add(new THREE.Mesh(q.build(), m));
    });
    const glowing = (g: THREE.BufferGeometry, hex: number, power: number, mood = false): void => {
      const m = new THREE.MeshBasicMaterial({ color: 0 });
      this.accents.push({ m, hex, k: power, mood });
      this.group.add(new THREE.Mesh(g, m));
    };
    // verrière : ciel laiteux ; anneau du plateau ; liserés sous l'établi et derrière les râteliers
    const panes = new Kit();
    for (const x of bays) for (let j = 0; j < 3; j++) for (const [dx, dy] of [[-0.64, -0.46], [0.64, -0.46], [-0.64, 0.46], [0.64, 0.46]]) panes.move(x + dx, 2.5 + j * 1.98 + dy, HZ - 0.075, 0, Math.PI).add(new THREE.PlaneGeometry(1.2, 0.86)).move();
    glowing(panes.build(), 0xcfe2f5, 1.5);
    glowing(new THREE.RingGeometry(PLATE + 0.06, PLATE + 0.095, 128).rotateX(-Math.PI / 2).translate(0, 0.012, 0), 0xffb020, 4.5, true);
    const strips = new Kit();
    strips.box(8.1, 0.025, 0.03, -1.42, 2.66, zW + 0.09);
    for (const s of [-1, 1]) strips.box(0.03, 0.03, 3.8, -HX + 0.05, 3.05, s * 7.2);
    for (const z of [-11.6, -7.2, 7.2]) strips.box(0.03, 0.03, 3.7, HX - 0.05, 2.78, z);
    glowing(strips.build(), 0xfff0d8, 7);
    // ligne d'ambiance tout autour du hall, au ras du sol et sous le plafond : c'est elle qui prend la couleur choisie
    const mood = new Kit();
    for (const y of [1.34, H - 1.35]) {
      for (const z of [-1, 1]) mood.box(2 * HX - 0.2, 0.035, 0.03, 0, y, z * (HZ - 0.03));
      for (const x of [-1, 1]) mood.box(0.03, 0.035, 2 * HZ - 0.2, x * (HX - 0.03), y, 0);
    }
    glowing(mood.build(), 0xffb020, 5.5, true);
    // cadres : les voitures enregistrées du joueur
    const frames = new Kit().mt(0x14171b, 0.4);
    for (const s of [-1, 1])
      for (let i = 0; i < 4; i++) {
        const [x, y] = [s * (9 + (i % 2) * 4.3), 3.15 + Math.floor(i / 2) * 2.6];
        frames.box(4, 2.3, 0.05, x, y, -HZ + 0.05);
        const m = new THREE.MeshBasicMaterial({ color: 0 });
        this.walls.push(m);
        const pic = new THREE.Mesh(new THREE.PlaneGeometry(3.76, 2.06), m);
        pic.position.set(x, y, -HZ + 0.08);
        this.group.add(pic);
      }
    this.group.add(new THREE.Mesh(frames.build(), mat));
    // enseigne au néon
    const sign = new THREE.MeshBasicMaterial({ map: neon('DRIFTLAB'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(12, 3), sign);
    plate.position.set(0, 5.6, -HZ + 0.07);
    this.neon = sign;
    this.accents.push({ m: sign, hex: 0xffffff, k: 5 });
    this.group.add(plate);
    for (const s of [-1, 1]) {
      const board = new THREE.MeshBasicMaterial({ map: signTexture(s < 0 ? 'ENTRÉE' : 'SORTIE', '', 512, 128) });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(3, 0.75).rotateY((-s * Math.PI) / 2), board);
      m.position.set(s * (HX - 0.08), 5.1, 0);
      this.accents.push({ m: board, hex: 0xffffff, k: 0.9 });
      this.group.add(m);
    }

    // ---------------------------------------------------------------- portes : on entre par l'une, on sort par l'autre
    this.door = new SectionalDoor(6.4, 4.2, 6, mat, 0x2b3037, 0x9fb4c4);
    this.door.group.rotation.y = Math.PI / 2;
    this.door.group.position.set(-HX + 0.09, 0, 0);
    this.exit = new SectionalDoor(6.4, 4.2, 6, mat, 0x2b3037, 0x9fb4c4);
    this.exit.group.rotation.y = -Math.PI / 2;
    this.exit.group.position.set(HX - 0.09, 0, 0);
    this.group.add(this.door.group, this.exit.group);
    // les deux autres entrées, côté boulevard
    for (const s of [-1, 1]) {
      const d = new SectionalDoor(6.4, 4.2, 6, mat, 0x2b3037, 0x9fb4c4);
      d.group.rotation.y = Math.PI;
      d.group.position.set(s * 21.5, 0, HZ - 0.09);
      this.group.add(d.group);
    }
    const outside = new THREE.MeshBasicMaterial({ color: 0 });
    this.accents.push({ m: outside, hex: 0xe4eefb, k: 2.2 });
    for (const s of [-1, 1]) {
      const day = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 4.2).rotateY((-s * Math.PI) / 2), outside);
      day.position.set(s * (HX - 0.02), 2.1, 0);
      this.group.add(day);
    }

    physics.addSlab(new THREE.Vector3(ROOM.x, ROOM.y - 0.5, ROOM.z), new THREE.Vector3(HX + 4, 0.5, HZ + 1), 'beton');

    // ambiance de départ du décor : une boîte sombre et des dalles claires au plafond
    const s = new THREE.Scene();
    s.add(new THREE.Mesh(new THREE.BoxGeometry(48, 9, 30), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.09, 0.095, 0.105), side: THREE.BackSide })));
    for (let i = -1; i < 2; i++) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 4.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.46, 1.4) }));
      p.rotation.x = Math.PI / 2;
      p.position.set(i * 4.4, 2.6, 0);
      s.add(p);
    }
    this.pmrem = new THREE.PMREMGenerator(r);
    this.base = this.pmrem.fromScene(s, 0.02).texture;
    this.cube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: true });
  }

  /** Photographie l'atelier depuis la place de la voiture, toutes lumières allumées. */
  capture(scene: THREE.Scene, car: THREE.Object3D): void {
    const now = [...this.lit];
    const [acc, dim] = [this.accent, this.dimmed];
    this.lit.fill(1);
    this.accent = 1;
    this.dimmed = 1;
    this.shine();
    const was = car.visible;
    car.visible = false;
    const on = WET.uPlanarOn.value;
    WET.uPlanarOn.value = 0;
    const cam = new THREE.CubeCamera(0.1, 90, this.cube);
    cam.layers.enable(GLOW);
    cam.position.set(ROOM.x, ROOM.y + 0.95, ROOM.z);
    const sh = this.r.shadowMap.autoUpdate;
    this.r.shadowMap.autoUpdate = false;
    const old = this.r.getRenderTarget();
    cam.updateMatrixWorld();
    cam.update(this.r, scene);
    this.r.setRenderTarget(old);
    this.r.shadowMap.autoUpdate = sh;
    car.visible = was;
    WET.uPlanarOn.value = on;
    this.out?.dispose();
    this.out = this.pmrem.fromCubemap(this.cube.texture);
    this.env = this.out.texture;
    now.forEach((v, i) => (this.lit[i] = v));
    this.accent = acc;
    this.dimmed = dim;
    this.shine();
  }

  /** Coupe tout d'un coup, ou rallume rangée par rangée. */
  lights(on: boolean, delay = 0): void {
    for (let i = 0; i < 3; i++) {
      this.want[i] = on ? 1 : 0;
      this.wait[i] = on ? delay + [0.05, 0.42, 0.74][i] : 0;
      this.since[i] = 0;
      if (!on) this.lit[i] = 0;
    }
    if (!on) {
      this.accent = 0;
      this.shine();
    }
  }
  /** Baisse passagère, le temps de changer de voiture (1 pleine lumière). */
  shade = 1;

  /** Niveau général de la lumière (0 à 1), pour la voiture et l'ambiance. */
  get level(): number {
    return ((this.lit[0] + this.lit[1] + this.lit[2]) / 3) * this.dimmed;
  }

  private shine(): void {
    const d = this.dimmed;
    this.tubes.forEach((m, i) => m.color.copy(LAMP_C.value).multiplyScalar(0.02 + 11 * this.lit[i] * d));
    LAMPS.value.forEach((v, i) => (v.w = SPOTS[i][4] * this.lit[SPOTS[i][3]] * d));
    FILL.value = 0.09 + 1.5 * this.level;
    const k0 = this.accent * (0.35 + 0.65 * d);
    for (const { m, hex, k, mood } of this.accents) (mood ? m.color.copy(accentColor(this.decor.accent, this.clock)) : m.color.setHex(hex)).multiplyScalar(k * k0);
    for (const m of this.walls) m.color.setScalar(m.map ? 0.95 * k0 : 0.03 * k0);
  }

  /** Décor choisi par le joueur : sol, murs, lumière d'ambiance, teinte des néons, nom sur l'enseigne. */
  decor: Decor = { floor: 'beton', wall: 'gris', accent: 'ambre', light: 'neutre', name: 'DRIFTLAB' };
  private clock = 0;
  private readonly floors = new Map<string, THREE.Texture>();
  dress(d: Decor): void {
    const was = this.decor;
    this.decor = { ...d };
    this.skin.color.setHex((WALLS.find((w) => w.id === d.wall) ?? WALLS[0]).hex);
    LAMP_C.value.setHex((LIGHTS.find((l) => l.id === d.light) ?? LIGHTS[0]).hex);
    if (!FLOORS.some((f) => f.id === d.floor) || d.floor === 'beton') this.soil.map = this.concrete;
    else {
      let t = this.floors.get(d.floor);
      if (!t) {
        t = new THREE.CanvasTexture(floorCanvas(d.floor));
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set((2 * HX) / 4, (2 * HZ) / 4);
        t.anisotropy = this.r.capabilities.getMaxAnisotropy();
        this.floors.set(d.floor, t);
      }
      this.soil.map = t;
    }
    if (d.name !== this.written || !was) {
      this.written = d.name;
      this.neon.map?.dispose();
      this.neon.map = neon(d.name || ' ');
      this.neon.needsUpdate = true;
    }
    this.shine();
  }
  private written = 'DRIFTLAB';

  /** Accroche aux murs les photos des voitures enregistrées. */
  hang(photos: string[]): void {
    this.walls.forEach((m, i) => {
      const src = photos[i] ?? '';
      if (m.userData.src === src) return;
      m.userData.src = src;
      m.map?.dispose();
      m.map = null;
      if (src) {
        const img = new Image();
        img.onload = () => {
          if (m.userData.src !== src) return;
          const t = new THREE.Texture(img);
          t.colorSpace = THREE.SRGBColorSpace;
          t.needsUpdate = true;
          m.map = t;
          m.needsUpdate = true;
        };
        img.src = src;
      }
      m.needsUpdate = true;
    });
  }

  update(dt: number): void {
    this.clock += dt;
    let row = 0;
    for (let i = 0; i < 3; i++) {
      if (this.wait[i] > 0) {
        this.wait[i] -= dt;
        if (this.wait[i] <= 0 && this.want[i]) this.onLamp(i);
        continue;
      }
      if (this.want[i] && this.lit[i] < 1) {
        this.since[i] += dt;
        this.lit[i] = strike(this.since[i]);
      }
      row += this.want[i];
    }
    this.accent += ((row ? 1 : 0) - this.accent) * (1 - Math.exp(-2.4 * dt));
    this.dimmed += (this.shade - this.dimmed) * (1 - Math.exp(-14 * dt));
    this.shine();
    this.door.update(dt, 1.5);
    this.exit.update(dt, 1.3);
  }

  /** La caméra reste entre les murs. */
  keep(p: THREE.Vector3): void {
    this.bounds.clampPoint(p, p);
  }
}

/** Voiture d'exposition : la forme simple des voitures garées, repeinte pour la matière de l'atelier. */
function shown(type: number, hex: number): THREE.BufferGeometry {
  const g = carGeometry(type, true).clone();
  const c = g.getAttribute('color') as THREE.BufferAttribute;
  const m = g.getAttribute('aMat') as THREE.BufferAttribute;
  const tint = new THREE.Color(hex);
  const col = new Float32Array(c.array);
  const mat = new Float32Array(m.array);
  for (let i = 0; i < c.count; i++) {
    // `aMat` des voitures de la rue : part de peinture, rugosité, éclat ; ici : métal, rugosité, éclat
    const paint = mat[3 * i];
    if (paint > 0.5) (col[3 * i] *= tint.r), (col[3 * i + 1] *= tint.g), (col[3 * i + 2] *= tint.b);
    mat[3 * i] = paint > 0.5 ? 0.25 : 0;
    mat[3 * i + 2] = 0;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aMat', new THREE.BufferAttribute(mat, 3));
  void CARS;
  return g;
}

/** Le reste du hall : bureau en mezzanine, cabine de peinture, banc de puissance, pont roulant, coin détente, caisses et plantes. */
function furnish(k: Kit, HX: number, HZ: number, H: number): void {
  const steel = 0x3a4048;
  const yellow = 0xe9a81d;
  // ---------------------------------------------------------------- mezzanine et bureau vitré, à gauche au fond
  {
    const [x0, x1, z0, z1, y] = [-HX + 0.1, -HX + 13.5, -HZ + 0.1, -HZ + 5.4, 3.9];
    const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
    k.mt(0x4a5059, 0.6, 0.3).box(x1 - x0, 0.24, z1 - z0, cx, y - 0.12, cz).mt(0x6b4a2f, 0.6).box(x1 - x0 - 0.1, 0.02, z1 - z0 - 0.1, cx, y + 0.01, cz);
    for (const x of [x0 + 0.4, cx, x1 - 0.3]) k.mt(steel, 0.5, 0.4).box(0.24, y - 0.2, 0.24, x, (y - 0.2) / 2, z1 - 0.3);
    // garde-corps
    for (let i = 0; i <= 12; i++) k.mt(yellow, 0.5, 0.2).box(0.045, 1.05, 0.045, x0 + (i * (x1 - x0)) / 12, y + 0.52, z1 - 0.06);
    for (const h of [0.5, 1.03]) k.mt(yellow, 0.5, 0.2).box(x1 - x0, 0.045, 0.045, cx, y + h, z1 - 0.06);
    // bureau : cloison vitrée éclairée de l'intérieur, étagères et table
    k.mt(0xd9dee2, 0.8).box(7.4, 0.12, 3.2, x0 + 3.8, y + 2.9, z0 + 1.7).mt(0x23272d, 0.5, 0.3);
    for (let i = 0; i <= 5; i++) k.box(0.08, 2.8, 0.08, x0 + 0.2 + i * 1.44, y + 1.4, z0 + 3.3);
    k.box(7.4, 0.9, 0.06, x0 + 3.8, y + 0.45, z0 + 3.3).mt(0xffe9c4, 0.3, 0, 0.9).box(7.2, 1.85, 0.02, x0 + 3.8, y + 1.86, z0 + 0.2);
    k.mt(0x8a5a34, 0.5).box(2.2, 0.06, 0.9, x0 + 3.4, y + 0.78, z0 + 1.6).mt(0x15181c, 0.3).box(0.9, 0.55, 0.05, x0 + 3.4, y + 1.2, z0 + 1.5);
    // escalier
    for (let i = 0; i < 16; i++) k.mt(0x4a5059, 0.55, 0.4).box(0.3, 0.05, 1.3, x1 + 4.6 - i * 0.3, 0.24 + i * 0.244, z1 - 0.9);
    for (const e of [-1, 1]) k.move(x1 + 2.3, y / 2 + 0.05, z1 - 0.9 + e * 0.66, 0, 0, -Math.atan2(0.244, 0.3)).mt(yellow, 0.5, 0.2).box(6.1, 0.22, 0.05).box(6.1, 0.045, 0.045, 0, 0.95, 0).move();
    // sous la mezzanine : rangées de bidons et de cartons
    for (let i = 0; i < 9; i++) for (let j = 0; j < 2; j++) k.mt([0x9c7b52, 0x2f5f9e, 0x40464e, 0xb8bec5][(i + j) % 4], 0.75).box(1, 0.7 + 0.12 * ((i * 3) % 4), 0.9, x0 + 1 + i * 1.32, 0.42 + j * 0.86, z0 + 0.7);
  }
  // ---------------------------------------------------------------- cabine de peinture, à droite au fond : une boîte de lumière
  {
    const [cx, cz, w, d, h] = [HX - 9.6, -HZ + 2.7, 13, 5, 4.2];
    k.mt(0xe6eaee, 0.5).box(w, 0.16, d, cx, h, cz).box(0.14, h, d, cx - w / 2, h / 2, cz).box(0.14, h, d, cx + w / 2, h / 2, cz);
    k.mt(0xf4f8fb, 0.4, 0, 1.15).box(w - 0.3, h - 0.3, 0.05, cx, h / 2, cz - d / 2 + 0.1);
    k.mt(0xf4f8fb, 0.4, 0, 1.5);
    for (let i = 0; i < 4; i++) k.box(0.34, 0.05, d - 0.8, cx - 4.7 + i * 3.1, h - 0.12, cz);
    k.mt(0x23272d, 0.5, 0.3);
    for (let i = 0; i <= 4; i++) k.box(0.12, h, 0.12, cx - w / 2 + (i * w) / 4, h / 2, cz + d / 2);
    k.box(w, 0.14, 0.14, cx, h - 0.4, cz + d / 2).mt(0xc01a24, 0.4).box(w, 0.42, 0.1, cx, h + 0.26, cz + d / 2);
    // pots de peinture devant
    for (let i = 0; i < 8; i++) k.mt([0xc01a24, 0x1f63c0, 0xe9a81d, 0x2f8a4c, 0xf0f0ee, 0x15181c, 0x7a3fb0, 0xe8641c][i], 0.35).cyl(0.13, 0.13, 0.3, 16, cx - 5.6 + (i % 4) * 0.34, 0.02 + Math.floor(i / 4) * 0.32, cz + d / 2 + 0.5);
  }
  // ---------------------------------------------------------------- pont roulant jaune qui traverse le hall
  for (const e of [-1, 1]) k.mt(0x4a5059, 0.5, 0.4).box(2 * HX - 0.6, 0.3, 0.26, 0, H - 1.95, e * (HZ - 0.5));
  for (const dx of [-0.5, 0.5]) k.mt(yellow, 0.42, 0.2).box(0.3, 0.62, 2 * HZ - 1, 11.8 + dx, H - 1.75, 0);
  k.mt(0x23272d, 0.5, 0.3).box(1.7, 0.6, 1.3, 11.8, H - 1.35, -9).box(0.05, 2.4, 0.05, 11.8, H - 3, -9).mt(yellow, 0.5).box(0.3, 0.42, 0.22, 11.8, H - 4.3, -9);
  // ---------------------------------------------------------------- banc de puissance : rouleaux dans le sol, ventilateur, écran
  {
    const [x, z] = [-10.8, 12.4];
    k.mt(0x2b3037, 0.5, 0.4).box(5.6, 0.05, 2.9, x, 0.025, z);
    for (const q of [-1.7, -1.1, 1.1, 1.7]) k.move(x + q, 0.1, z, Math.PI / 2).mt(0x9aa2ab, 0.3, 1).add(new THREE.CylinderGeometry(0.2, 0.2, 2.4, 22)).move();
    k.mt(0x1f63c0, 0.4, 0.1).box(0.5, 1.7, 1.7, x + 3.6, 0.9, z).move(x + 3.32, 0.95, z, 0, 0, Math.PI / 2).mt(0x15181c, 0.5).add(new THREE.CylinderGeometry(0.72, 0.72, 0.06, 28)).move();
    k.mt(0x15181c, 0.35).box(1.5, 0.95, 0.07, x - 1.6, 2.1, z + 2.3).box(0.08, 1.7, 0.08, x - 1.6, 0.85, z + 2.3).mt(0x2fae7a, 0.3, 0, 1).box(1.36, 0.8, 0.01, x - 1.6, 2.1, z + 2.255);
  }
  // ---------------------------------------------------------------- coin détente, plantes, distributeur
  k.mt(0x2b1d17, 0.6).box(0.9, 0.42, 3.2, 11.4, 0.3, HZ - 2.4).box(0.24, 0.62, 3.2, 11.85, 0.72, HZ - 2.4).mt(0x8a5a34, 0.5).box(0.8, 0.05, 1.5, 9.9, 0.42, HZ - 2.4);
  k.mt(0xc01a24, 0.35).box(1.1, 2, 0.8, 14.4, 1, HZ - 0.5).mt(0xffe2b0, 0.3, 0, 1).box(0.9, 1.1, 0.02, 14.4, 1.3, HZ - 0.91);
  for (const [x, z] of [[-14.6, HZ - 0.9], [13, HZ - 4.8], [-HX + 1.2, 3.9], [HX - 1.2, 3.9], [-HX + 1.2, -3.9]]) {
    k.mt(0xd8d4cb, 0.7).cyl(0.26, 0.34, 0.55, 16, x, 0, z);
    for (let i = 0; i < 16; i++) k.move(x, 0.5, z, 0.5 + 0.3 * (i % 3), i * 2.4).mt(i % 2 ? 0x3f7a3a : 0x52924a, 0.7).box(0.1, 1 + 0.3 * (i % 4), 0.02, 0, 0.55, 0).move();
  }
  // servantes d'atelier et cônes autour du plateau
  for (const [x, z, c] of [[-6.6, -5.6, 0xc01a24], [7.4, -5.4, 0x1f63c0], [-7.2, 5.8, 0xe9a81d]] as const) {
    k.mt(c, 0.3, 0.1).box(0.9, 0.86, 0.5, x, 0.55, z);
    for (let q = 0; q < 5; q++) k.mt(0xc9ced4, 0.25, 1).box(0.6, 0.02, 0.02, x, 0.24 + q * 0.16, z + 0.26);
  }
}

/** Un tube fluorescent qui s'allume : deux éclats, une hésitation, puis la pleine lumière. */
const strike = (s: number): number => (s < 0.05 ? 0.55 : s < 0.12 ? 0.06 : s < 0.17 ? 0.75 : s < 0.27 ? 0.18 : Math.min(1, 0.7 + (s - 0.27) * 1.4));

/** Mot écrit au tube de néon : halo large, tube net, cœur blanc. */
function neon(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'italic 800 150px system-ui, "Segoe UI", sans-serif';
  g.lineJoin = g.lineCap = 'round';
  g.shadowColor = '#ff8a10';
  for (const [blur, w, color] of [[46, 7, 'rgba(255,130,20,.34)'], [20, 6, 'rgba(255,150,40,.6)'], [6, 5, '#ffb648']] as const) {
    g.shadowBlur = blur;
    g.lineWidth = w;
    g.strokeStyle = color;
    g.strokeText(text, 512, 132);
  }
  g.shadowBlur = 0;
  g.lineWidth = 1.8;
  g.strokeStyle = '#fff3d8';
  g.strokeText(text, 512, 132);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
