import * as THREE from 'three';
import { sheetOf } from '../garage/extras';
import { mendNormals } from './geo';
import { Sunroof, cutOpening, makeSunroof, roomFor, type Opening } from './sunroof';
import { BODIES, bodyOf } from '../bodies/catalog';
import { BodyMesh, type Design, type PartId } from '../bodies/build';
import { kit, rollCage, topGear, type ExtraMat } from '../bodies/extras';
import { buildInterior } from '../bodies/interior';
import { ShapePlan } from '../bodies/plan';
import type { CarConfig } from '../garage/config';
import { RIM_COLORS, WEIGHTS, byId, type Finish } from '../garage/parts';
import type { PanelId } from '../sim/body';
import type { Vehicle } from '../sim/vehicle';
import type { LampMaterials } from './bodyPanels';
import type { Deformer } from './deform';
import type { Materials } from './materials';
import { keepRest, setMotif, type MotifFrame } from './motifs';
import { FOLD, MESH, thin } from './thin';
import { portsOf } from '../sim/ports';

type Bumper = 'bouclierAV' | 'bouclierAR';

/** Dessin d'une carrosserie avec les options choisies au garage. */
export function designOf(c: CarConfig): Design {
  const d = (bodyOf(c.body) ?? BODIES[0]).design;
  const out: Design = { ...d };
  if (c.aero !== 'origine') out.spoiler = c.aero === 'aucun' ? undefined : c.aero === 'becquet' && d.rear !== 'hayon' ? 'lèvre' : c.aero;
  if (c.led !== 'origine') {
    out.lamp = { ...d.lamp, led: c.led };
    out.tail = { ...d.tail, led: c.led };
  }
  if (c.grille !== 'origine') {
    out.grille = { ...d.grille, fill: c.grille };
    if (d.intake) out.intake = { ...d.intake, fill: c.grille === 'barres' || c.grille === 'lames' ? 'nid' : c.grille };
  }
  return out;
}

const canvas = (w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture => {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
};
let grids: { nid: THREE.Texture; mesh: THREE.Texture; swirl: THREE.Texture } | null = null;
/** Motifs de calandre (nid d'abeille, maille) et camouflage d'essai. */
function patterns(): NonNullable<typeof grids> {
  if (grids) return grids;
  const nid = canvas(128, 222, (g) => {
    g.fillStyle = '#020202';
    g.fillRect(0, 0, 128, 222);
    g.strokeStyle = '#4a4d52';
    g.lineWidth = 11;
    const R = 74;
    for (const [cx, cy] of [[0, 0], [128, 0], [64, 111], [0, 222], [128, 222]]) {
      g.beginPath();
      for (let k = 0; k <= 6; k++) g.lineTo(cx + R * Math.cos((k * Math.PI) / 3 + Math.PI / 6), cy + R * Math.sin((k * Math.PI) / 3 + Math.PI / 6));
      g.stroke();
    }
  });
  nid.repeat.set(1 / 0.034, 1 / 0.059);
  const mesh = canvas(64, 64, (g) => {
    g.fillStyle = '#030303';
    g.fillRect(0, 0, 64, 64);
    g.strokeStyle = '#3c3f44';
    g.lineWidth = 9;
    for (const q of [-64, 0, 64]) {
      g.beginPath();
      g.moveTo(q, 0);
      g.lineTo(q + 64, 64);
      g.moveTo(q + 64, 0);
      g.lineTo(q, 64);
      g.stroke();
    }
  });
  mesh.repeat.set(1 / 0.022, 1 / 0.022);
  const swirl = canvas(1024, 1024, (g) => {
    g.fillStyle = '#e9eaec';
    g.fillRect(0, 0, 1024, 1024);
    let s = 11;
    const rnd = (): number => (s = (s * 16807) % 2147483647) / 2147483647;
    g.lineWidth = 13;
    for (let k = 0; k < 150; k++) {
      const [x, y, r] = [rnd() * 1024, rnd() * 1024, 26 + rnd() * 62];
      g.strokeStyle = rnd() < 0.82 ? '#0b0c0e' : '#7e858c';
      const a0 = rnd() * 6.28;
      for (const dx of [-1024, 0, 1024]) for (const dy of [-1024, 0, 1024]) {
        g.beginPath();
        for (let i = 0; i <= 60; i++) {
          const t = i / 60;
          const a = a0 + t * 11;
          g.lineTo(x + dx + Math.cos(a) * r * t, y + dy + Math.sin(a) * r * t);
        }
        g.stroke();
      }
    }
  });
  swirl.repeat.set(0.9, 0.9);
  return (grids = { nid, mesh, swirl });
}

/** Donne à une matière de peinture la couleur et la finition voulues ; sert aussi à repeindre en direct au garage. */
export function dress(p: THREE.MeshPhysicalMaterial, color: string, finish: Finish, m: Materials): void {
  const flake = m.paint.normalMap;
  p.color.set(color);
  p.map = null;
  p.normalMap = finish === 'metal' || finish === 'nacre' || finish === 'candy' ? flake : null;
  p.normalScale.set(0.18, 0.18);
  p.roughnessMap = null;
  p.envMapIntensity = 1.1;
  p.clearcoat = 1;
  p.clearcoatRoughness = 0.03;
  p.iridescence = 0;
  p.specularIntensity = 1;
  const set = (metalness: number, roughness: number): void => {
    p.metalness = metalness;
    p.roughness = roughness;
  };
  if (finish === 'uni') set(0, 0.42);
  else if (finish === 'metal') set(0.65, 0.34);
  else if (finish === 'nacre') {
    set(0.5, 0.36);
    // un film mince et discret : la teinte glisse avec l'angle sans blanchir au soleil
    p.iridescence = 0.5;
    p.iridescenceIOR = 1.45;
    p.iridescenceThicknessMinimum = 180;
    p.iridescenceThicknessMaximum = 520;
  } else if (finish === 'candy') {
    set(0.92, 0.24);
    p.color.offsetHSL(0, 0.12, 0);
  } else if (finish === 'satin') {
    set(0.42, 0.46);
    p.clearcoat = 0.35;
    p.clearcoatRoughness = 0.5;
  } else if (finish === 'mat') {
    set(0.04, 0.78);
    p.clearcoat = 0;
  } else if (finish === 'chrome') {
    set(1, 0.05);
    p.color.lerp(new THREE.Color(0xffffff), 0.45);
    p.clearcoat = 0;
    p.envMapIntensity = 1.35;
  } else if (finish === 'carbone') {
    set(0.15, 0.5);
    p.map = m.carbon.map;
    p.normalMap = m.carbon.normalMap;
    p.normalScale.set(0.6, 0.6);
    p.color.lerp(new THREE.Color(0xffffff), 0.25).multiplyScalar(1.7);
  } else {
    set(0, 0.62);
    p.map = patterns().swirl;
    p.color.set(0xffffff);
    p.clearcoat = 0.2;
    p.clearcoatRoughness = 0.4;
  }
  p.userData.base = p.color.clone();
  p.userData.rough = p.roughness;
  p.userData.coat = p.clearcoat;
  p.needsUpdate = true;
}

/** Motif de la caisse, et du toit s'il n'a pas sa propre teinte (les bandes de course, elles, passent partout). */
export function dressMotif(p: THREE.MeshPhysicalMaterial, c: CarConfig, f: MotifFrame, roof = false): void {
  const plain = roof && !!c.roof && c.motif !== 'bandes' && c.motif !== 'centrale';
  setMotif(p, { motif: plain ? '' : c.motif, second: c.second, size: c.motifSize, number: roof ? '' : c.number }, f);
}

/** Plaque : fond blanc, bandes bleues sans pays, texte libre. */
export function plateTexture(text: string): THREE.CanvasTexture {
  const t = canvas(1040, 220, (g) => {
    g.fillStyle = '#f3f4f1';
    g.fillRect(0, 0, 1040, 220);
    g.fillStyle = '#123f9c';
    g.fillRect(0, 0, 84, 220);
    g.fillRect(956, 0, 84, 220);
    g.strokeStyle = '#15171a';
    g.lineWidth = 7;
    g.strokeRect(4, 4, 1032, 212);
    g.fillStyle = '#101114';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = 168;
    do g.font = `700 ${size}px "Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", Arial, sans-serif`;
    while (g.measureText(text).width > 820 && (size -= 6) > 60);
    g.fillText(text, 520, 120);
  });
  return t;
}

/** Couleurs que l'on peut changer sans reconstruire la voiture. */
export interface Coats {
  paint: THREE.MeshPhysicalMaterial;
  roof: THREE.MeshPhysicalMaterial;
  leather: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  plate: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  /** Capot, coques de rétroviseur et kit : leur propre teinte, ou celle de la caisse. */
  hood: THREE.MeshPhysicalMaterial;
  shell: THREE.MeshPhysicalMaterial;
  kit: THREE.MeshPhysicalMaterial;
  stitch: THREE.MeshStandardMaterial;
  belt: THREE.MeshStandardMaterial;
  cage: THREE.MeshStandardMaterial;
  lensR: THREE.MeshPhysicalMaterial;
}

/** Teinte d'un panneau à part : '' suit la caisse, `carbone`, ou une couleur. */
function dressPanel(p: THREE.MeshPhysicalMaterial, choice: string, c: CarConfig, m: Materials): void {
  if (choice === '' || choice === 'caisse') dress(p, c.paint, c.finish, m);
  else if (choice === 'carbone') dress(p, '#17181c', 'carbone', m);
  else if (choice === 'noir') dress(p, '#101114', 'satin', m);
  else dress(p, choice, choice === '#101114' ? 'mat' : 'uni', m);
}

const TINT = [0.16, 0.38, 0.62, 0.86];
/** Matières noires ou sombres : leur éclairage ne se voit pas, leurs pièces peuvent perdre plus de points. */
const DARK = /^(joint|arch|under|noir|plastique|boîtier|garniture|bac|plafond)$/;

/**
 * Carrosserie du catalogue, assemblée en vraies pièces : portières, capot, coffre ou hayon tournent sur leur charnière, les boucliers tombent,
 * la tôle se froisse. Même interface que la carrosserie du modèle 3D d'origine.
 */
export class GenBody {
  readonly root = new THREE.Group();
  readonly groups = new Map<PanelId | Bumper, THREE.Group>();
  readonly meshes: THREE.Mesh[] = [];
  readonly exterior: THREE.Mesh[] = [];
  /** Pièces d'habitacle. */
  readonly inside: THREE.Mesh[] = [];
  readonly windows: Partial<Record<PanelId, THREE.Mesh>> = {};
  readonly lens: THREE.Mesh[] = [];
  windshield: THREE.Mesh | null = null;
  readonly lamps: LampMaterials = { jour: [], phare: [], cligno: [] };
  readonly brakeLamps: THREE.MeshStandardMaterial[] = [];
  readonly coats: Coats;
  readonly body: BodyMesh;
  private readonly holder = new THREE.Group();
  private crack: THREE.MeshStandardMaterial | null = null;
  private readonly shieldMat: THREE.MeshPhysicalMaterial;
  private readonly frame: MotifFrame;

  /** Rampe de toit : elle s'allume avec les phares. */
  bar: THREE.MeshStandardMaterial | null = null;
  /** Toit ouvrant, si la voiture en est équipée. */
  sun: Sunroof | null = null;
  /** Ce que ce toit permet : ouvrir un panneau, ou non parce qu'il n'y en a pas, qu'il porte déjà quelque chose, ou que sa forme ne s'y prête pas. */
  readonly roofing: 'ferme' | 'ouvert' | 'charge' | 'impossible';

  /** @param strip matière des filets lumineux de l'habitacle, `null` s'il n'y en a pas. */
  constructor(readonly config: CarConfig, private readonly v: Vehicle, private readonly deform: Deformer | null, m: Materials, strip: THREE.Material | null = null) {
    const plan = v.plan as ShapePlan;
    const design = designOf(config);
    const body = (this.body = new BodyMesh(design));
    const [ox, oy] = plan.chassis(0, 0, 0);
    this.root.add(this.holder);
    for (const id of [...v.panels.map((p) => p.spec.id), 'bouclierAV', 'bouclierAR'] as (PanelId | Bumper)[]) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      this.groups.set(id, g);
      this.holder.add(g);
    }

    const { sh, gc } = body.surface.s;
    const centre = (id: PanelId, d: number): number => {
      const q = v.panels.find((x) => x.spec.id === id)?.spec;
      return q ? q.hinge[0] + q.center[0] : d;
    };
    this.frame = { front: plan.reach.front, rear: -plan.reach.rear, half: plan.reach.side, ground: gc + oy, belt: sh[2] + oy, door: centre('porteG', 0), hood: centre('capot', plan.reach.front - 0.8) };

    // ------------------------------------------------------------ matières
    const std = (o: THREE.MeshStandardMaterialParameters, name = ''): THREE.MeshStandardMaterial => Object.assign(new THREE.MeshStandardMaterial(o), { name });
    const phys = (o: THREE.MeshPhysicalMaterialParameters, name = ''): THREE.MeshPhysicalMaterial => Object.assign(new THREE.MeshPhysicalMaterial(o), { name });
    const paint = phys({ vertexColors: true }, 'Caisse-paint');
    dress(paint, config.paint, config.finish, m);
    dressMotif(paint, config, this.frame);
    const roof = phys({ vertexColors: true }, 'Toit-paint');
    dress(roof, config.roof || config.paint, config.roof && config.finish === 'camouflage' ? 'uni' : config.finish, m);
    dressMotif(roof, config, this.frame, true);
    const pat = patterns();
    const glass = phys({ color: 0x10181d, roughness: 0.03, transparent: true, opacity: TINT[config.tint], envMapIntensity: 1.6, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false }, 'Vitre');
    this.shieldMat = phys({ color: 0x1c2a30, roughness: 0.03, transparent: true, opacity: Math.min(TINT[config.tint], 0.3), envMapIntensity: 1.5, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false }, 'Pare-brise');
    const hide = (color: string): THREE.MeshStandardMaterial => Object.assign(m.leather.clone(), { map: null, color: new THREE.Color(color), side: THREE.DoubleSide });
    const leather = hide(config.leather);
    const accent = hide(config.accent);
    const plate = std({ map: plateTexture(config.plate), roughness: 0.45 }, 'Plaque');
    glass.userData.tint = TINT[config.tint];
    this.plateOf = config.plate;
    const hood = phys({ vertexColors: true }, 'Capot-paint');
    dressPanel(hood, config.hood, config, m);
    dressMotif(hood, config.hood ? { ...config, motif: '', number: '' } : config, this.frame);
    const shell = phys({ vertexColors: true }, 'Coque-paint');
    dressPanel(shell, config.mirrors, config, m);
    const kitM = phys({}, 'Kit-paint');
    dressPanel(kitM, config.kitColor, config, m);
    const stitch = std({ color: config.stitch || '#6b6e75', roughness: 0.7 }, 'couture');
    const belt = std({ color: config.stitch || '#c01822', roughness: 0.75, side: THREE.DoubleSide }, 'sangle');
    const cage = std({ color: config.cage || '#c01822', roughness: 0.32, metalness: 0.1 }, 'arceau');
    const lampM = <T extends THREE.Material>(make: () => T): T[] => [make(), make()];
    const led = lampM(() => std({ color: 0xffffff, emissive: 0xf2f6ff, emissiveIntensity: 1.4, roughness: 0.3 }, 'LED'));
    const proj = lampM(() => std({ color: 0xdfe8f0, roughness: 0.05, metalness: 0.35, emissive: 0xfff0d8, emissiveIntensity: 0 }, 'Projector'));
    const amber = lampM(() => std({ color: 0xc98a4a, roughness: 0.3, emissive: 0xff6a08, emissiveIntensity: 0 }, 'Lamp_Amber'));
    this.lamps.jour = led;
    this.lamps.phare = proj;
    this.lamps.cligno = amber;
    const ledR = std({ color: 0xc01810, emissive: 0xff1a10, emissiveIntensity: 0.4, roughness: 0.3 }, 'LED_Red');
    const lensR = phys({ color: 0x8a0508, roughness: 0.05, transparent: true, opacity: 0.62, clearcoat: 1, emissive: 0xff1a10, emissiveIntensity: 0.1 }, 'Lens_Red');
    if (config.smoked) (lensR.color.set(0x160203), (lensR.opacity = 0.8));
    this.brakeLamps.push(ledR);
    this.coats = { paint, roof, leather, accent, plate, glass, hood, shell, kit: kitM, stitch, belt, cage, lensR };
    const plain: Record<string, THREE.Material> = {
      black: std({ color: 0x08090b, roughness: 0.2, side: THREE.DoubleSide }, 'noir'),
      trim: std({ color: 0x16171a, roughness: 0.78, side: THREE.DoubleSide }, 'plastique'),
      gap: std({ color: 0x020202, roughness: 1, side: THREE.DoubleSide }, 'joint'),
      lens: phys({ color: 0xffffff, roughness: 0.02, transparent: true, opacity: 0.16, clearcoat: 1, depthWrite: false }, 'Lens'),
      lensR,
      housing: std({ color: 0x2a2c30, roughness: 0.35, metalness: 0.7, side: THREE.DoubleSide }, 'boîtier'),
      ledR,
      nid: std({ color: 0xffffff, map: pat.nid, roughness: 0.55 }, 'nid'),
      mesh: std({ color: 0xffffff, map: pat.mesh, roughness: 0.55 }, 'maille'),
      chrome: std({ color: 0xdfe2e6, roughness: 0.1, metalness: 1 }, 'chrome'),
      well: std({ color: 0x070708, roughness: 1, side: THREE.DoubleSide }, 'arch'),
      under: std({ color: 0x060607, roughness: 1, side: THREE.DoubleSide }, 'under'),
      mirror: std({ color: 0xcfd6dc, roughness: 0.03, metalness: 1 }, 'mirror'),
      carbon: Object.assign(m.carbon.clone(), { name: 'carbon' }),
      paint,
      roof,
      glass,
      shell,
    };
    const back = std({ color: 0x25262b, roughness: 0.85, side: THREE.BackSide }, 'envers');

    // ------------------------------------------------------------ pièces
    const target = (part: PartId, side: number): PanelId | Bumper | null => {
      if (part === 'porte') return side < 0 ? 'porteG' : 'porteD';
      if (part === 'porteAR') return side < 0 ? 'porteARG' : 'porteARD';
      return part === 'caisse' ? null : part;
    };
    // les trappes sont relevées sur la tôle : elle y garde tous ses points
    const near = (['carburant', 'charge'] as const).flatMap((k) => {
      const q = portsOf(v)[k];
      return q ? [new THREE.Vector3(q.at[0] - ox, q.at[1] - oy, q.at[2])] : [];
    });
    // toit ouvrant : l'ouverture est cherchée sur la tôle de cette carrosserie, avant tout le reste
    const skins = body.pieces.filter((p) => p.mat === 'roof').map((p) => p.geo);
    const tops = topGear(body.surface, config.top);
    const hole = plan.open || tops.length || !skins.length ? null : roomFor(skins, plan.cab.eye[0] - ox);
    this.roofing = plan.open ? 'ouvert' : tops.length ? 'charge' : hole ? 'ferme' : 'impossible';
    const cut = hole && sheetOf(config.id).options.includes('toit-ouvrant') ? hole : null;
    const made = cut ? { roof: skins.map((g) => g.clone()), liner: [] as THREE.BufferGeometry[] } : null;
    const put = (shape: THREE.BufferGeometry, mat: THREE.Material, to: PanelId | Bumper | null, out: boolean, fold: number, o: { hood?: boolean; scratch?: boolean; gain?: number; cut?: Opening | null } = {}): THREE.Mesh => {
      // sous la qualité haute, moins de points : autant que le dessin et le froissement de ce palier en demandent ; les vitres gardent les leurs
      const whole = mendNormals(shape);
      const fine = mat === glass || mat === this.shieldMat ? whole : thin(whole, out ? 1 : 1.6, near, DARK.test(mat.name));
      const geo = (o.cut ? cutOpening(fine, o.cut) : fine).translate(ox, oy, 0);
      if (o.scratch) keepRest(geo);
      deform?.add(geo, fold * FOLD[MESH.level], o);
      if (!deform && o.scratch) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('position').count * 3).fill(1), 3));
      const q = new THREE.Mesh(geo, mat);
      q.receiveShadow = true;
      q.castShadow = out && mat !== glass && mat !== this.shieldMat && !/^Lens/.test(mat.name);
      (to ? this.groups.get(to)! : this.holder).add(q);
      this.meshes.push(q);
      (out ? this.exterior : this.inside).push(q);
      return q;
    };
    for (const p of body.pieces) {
      const i = p.side < 0 ? 0 : 1;
      const mat = p.part === 'capot' && p.mat === 'paint' ? hood : p.mat === 'led' ? led[i] : p.mat === 'projector' ? proj[i] : p.mat === 'amber' ? amber[i] : (plain[p.mat] ?? plain.black);
      const to = target(p.part, p.side);
      const isPaint = p.mat === 'paint' || p.mat === 'roof' || p.mat === 'shell';
      const q = put(p.geo, mat, to, true, isPaint ? 1 : p.mat === 'glass' ? 0 : 0.55, { hood: p.part === 'capot', scratch: isPaint, cut: p.mat === 'roof' ? cut : null });
      if (p.mat === 'glass' && (p.part === 'porte' || p.part === 'porteAR')) this.windows[to as PanelId] = q;
      if (p.mat === 'lens') this.lens[i] = q;
      if (isPaint) {
        const b = new THREE.Mesh(q.geometry, back);
        b.receiveShadow = true;
        (to ? this.groups.get(to)! : this.holder).add(b);
        this.exterior.push(b);
      }
    }
    const ws = body.windshield;
    const uv = ws.getAttribute('uv') as THREE.BufferAttribute;
    let half = 0.1;
    for (let i = 0; i < uv.count; i++) half = Math.max(half, Math.abs(uv.getX(i)));
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (0.5 * uv.getX(i)) / half, 1 - uv.getY(i));
    this.windshield = put(ws, this.shieldMat, null, true, 0);
    for (const q of body.plates) {
      const g = new THREE.PlaneGeometry(0.52, 0.11, 6, 1).rotateY(q.rear ? -Math.PI / 2 : Math.PI / 2).rotateZ(q.angle).translate(q.x + (q.rear ? -0.001 : 0.001), q.y, 0);
      put(g, plate, q.rear ? 'bouclierAR' : 'bouclierAV', true, 0.2).castShadow = false;
    }

    // ------------------------------------------------------------ accessoires : kit, toit
    const gear: Partial<Record<ExtraMat, THREE.Material>> = {
      kit: kitM, arceau: cage, rivet: std({ color: 0xb9bec4, roughness: 0.3, metalness: 0.9 }, 'chrome'), noir: std({ color: 0x0d0e10, roughness: 0.45, metalness: 0.2, side: THREE.DoubleSide }, 'nid'),
      alu: std({ color: 0xc3c8ce, roughness: 0.28, metalness: 0.9 }, 'chrome'), gomme: std({ color: 0x141517, roughness: 0.92 }, 'nid'), planche: std({ color: 0xf2ead8, roughness: 0.25 }, 'nid'),
      bande: std({ color: 0xe8501e, roughness: 0.4 }, 'nid'), bidon: std({ color: 0x2f7f86, roughness: 0.4 }, 'nid'), phare: std({ color: 0xf4f7fa, roughness: 0.1, emissive: 0xfff3dc, emissiveIntensity: 0.05 }, 'LED'),
    };
    if (config.top === 'rampe') this.bar = gear.phare as THREE.MeshStandardMaterial;
    for (const p of [...kit(design, body.surface, config.kit), ...tops]) {
      if (p.mat === 'kit') p.geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.geo.getAttribute('position').count * 2).map((_, i) => 5 * (i % 2 ? p.geo.getAttribute('position').getX(i >> 1) : p.geo.getAttribute('position').getZ(i >> 1) + p.geo.getAttribute('position').getY(i >> 1))), 2));
      put(p.geo, gear[p.mat]!, target(p.part, 0), true, p.part === 'caisse' && config.top && p.mat !== 'kit' ? 0.2 : 0.7);
    }

    // ------------------------------------------------------------ habitacle
    const cab = plan.cab;
    const eye: [number, number, number] = [cab.eye[0] - ox, cab.eye[1] - oy, cab.eye[2]];
    const s = body.surface.s;
    const floor = Math.max(s.gc + 0.045, -0.3 + cab.dy - oy);
    const trim = byId(WEIGHTS, config.weight);
    const naked = std({ color: new THREE.Color(config.paint).multiplyScalar(0.55), roughness: 0.5, metalness: 0.15, side: THREE.DoubleSide }, 'tôle nue');
    const trims: Record<string, THREE.Material> = {
      couture: stitch, sangle: belt, coque: Object.assign(m.carbon.clone(), { side: THREE.DoubleSide }), ...(strip ? { filet: strip } : {}),
      cuir: leather, accent, moquette: Object.assign(m.fabric.clone(), { color: new THREE.Color(0x24262b), side: THREE.DoubleSide }), plafond: std({ color: 0x8f9298, roughness: 0.95, side: THREE.FrontSide }, 'plafond'),
      plastique: std({ color: 0x1a1b1f, roughness: 0.7, side: THREE.DoubleSide }, 'garniture'), bac: std({ color: 0x141518, roughness: 0.95, side: THREE.DoubleSide }, 'bac'),
    };
    const lay = v.spec.layout;
    const tunnel = lay?.kind === 'long' || (!!v.spec.drive && v.spec.drive.front < 1) || (!!lay?.hv && !lay.hv.floor);
    if (trim.bare) trims.moquette = trims.plafond = naked;
    if (config.cage) for (const p of rollCage(design, body.surface, eye, floor)) put(p.geo, cage, null, false, 0.5);
    for (const p of buildInterior({ design, surface: body.surface, eye, led: !!strip, bucket: config.seats === 'baquet', rear: trim.rear, bare: trim.bare, dash: { x: 0.7 + cab.dx - ox, top: 0.41 + cab.dy - oy, half: 0.7 * cab.k }, floor, tunnel })) {
      const to = target(p.part, p.side);
      const liner = p.mat === 'plafond' && p.part === 'caisse';
      if (liner) made?.liner.push(p.geo.clone());
      const q = put(p.geo, trims[p.mat], to, p.mat === 'bac', 0.4, { gain: p.part === 'caisse' ? 1 : 1.3, cut: liner ? cut : null });
      q.castShadow = p.mat !== 'plafond';
    }
    if (cut && made) {
      const s = makeSunroof(made.roof, made.liner, cut);
      const sealM = std({ color: 0x0a0b0d, roughness: 0.55, side: THREE.DoubleSide }, 'joint');
      const pane = phys({ color: 0x0c1216, roughness: 0.03, transparent: true, opacity: 0.78, envMapIntensity: 1.6, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false }, 'Vitre-toit');
      put(s.seal, sealM, null, true, 0.3);
      put(s.wall, sealM, null, true, 0.3);
      const panel = new THREE.Group();
      this.holder.add(panel);
      const verre = put(s.glass, pane, null, true, 0);
      verre.castShadow = false;
      panel.add(verre, put(s.band, sealM, null, true, 0));
      this.sun = new Sunroof(panel, s.travel, s.lift);
      for (const g of [...made.roof, ...made.liner]) g.dispose();
    }
  }

  /** Nouvelle couleur, nouvelle finition, nouveaux cuirs : rien n'est reconstruit. */
  recolor(c: CarConfig, m: Materials): void {
    const q = this.coats;
    dress(q.paint, c.paint, c.finish, m);
    dress(q.roof, c.roof || c.paint, c.roof && c.finish === 'camouflage' ? 'uni' : c.finish, m);
    dressMotif(q.paint, c, this.frame);
    dressMotif(q.roof, c, this.frame, true);
    dressPanel(q.hood, c.hood, c, m);
    dressMotif(q.hood, c.hood ? { ...c, motif: '', number: '' } : c, this.frame);
    dressPanel(q.shell, c.mirrors, c, m);
    dressPanel(q.kit, c.kitColor, c, m);
    q.stitch.color.set(c.stitch || '#6b6e75');
    q.belt.color.set(c.stitch || '#c01822');
    q.cage.color.set(c.cage || '#c01822');
    q.lensR.color.set(c.smoked ? 0x160203 : 0x8a0508);
    q.lensR.opacity = c.smoked ? 0.8 : 0.62;
    q.leather.color.set(c.leather);
    q.accent.color.set(c.accent);
    q.glass.userData.tint = TINT[c.tint];
    q.glass.opacity = TINT[c.tint];
    this.shieldMat.opacity = Math.min(TINT[c.tint], 0.3);
    if (c.plate !== this.plateOf) {
      this.plateOf = c.plate;
      q.plate.map?.dispose();
      q.plate.map = plateTexture(c.plate);
    }
    for (const x of [q.paint, q.roof, q.hood, q.shell, q.kit]) x.needsUpdate = true;
  }
  private plateOf = '';

  get windshieldMaterial(): THREE.Material {
    return this.v.windshieldOk ? this.shieldMat : this.crackMaterial();
  }

  private crackMaterial(): THREE.MeshStandardMaterial {
    return (this.crack ??= crackGlass());
  }

  private readonly m4 = new THREE.Matrix4();
  private readonly mr = new THREE.Matrix4();
  private readonly inv = new THREE.Matrix4();

  update(): void {
    this.deform?.update();
    const root = this.root.parent ?? this.root;
    const free = (id: string): { translation(): { x: number; y: number; z: number }; rotation(): { x: number; y: number; z: number; w: number } } | undefined => this.v.loose.find((l) => l.id === id)?.body;
    const follow = (g: THREE.Group, b: NonNullable<ReturnType<typeof free>>, x: number, y: number, z: number): void => {
      const t = b.translation();
      const r = b.rotation();
      root.updateWorldMatrix(true, false);
      g.matrix.compose(new THREE.Vector3(t.x, t.y, t.z), new THREE.Quaternion(r.x, r.y, r.z, r.w), new THREE.Vector3(1, 1, 1));
      g.matrix.premultiply(this.inv.copy(root.matrixWorld).invert()).multiply(this.mr.makeTranslation(-x, -y, -z));
    };
    for (const p of this.v.panels) {
      const g = this.groups.get(p.spec.id)!;
      const h = p.hinge;
      const b = p.detached ? free(p.spec.id) : undefined;
      if (b) follow(g, b, h.x, h.y, h.z);
      else g.matrix.makeRotationAxis(p.axis, p.angle).premultiply(this.m4.makeTranslation(h.x, h.y, h.z)).multiply(this.mr.makeTranslation(-h.x, -h.y, -h.z));
      g.matrixWorldNeedsUpdate = true;
      const w = this.windows[p.spec.id];
      if (w) {
        w.position.set(0, -0.32 * p.glass, Math.sign(h.z) * 0.06 * p.glass);
        w.userData.gone = !p.glassOk;
      }
    }
    for (const [id, r] of [['bouclierAV', 'avant'], ['bouclierAR', 'arrière']] as const) {
      const g = this.groups.get(id)!;
      const [x, y, z] = this.v.plan.bumper[r];
      const b = free(id);
      const hold = this.v.bumpers[r];
      if (b) follow(g, b, x, y, z);
      else if (hold < 1) g.matrix.makeRotationX((1 - Math.max(hold, 0)) * 0.13).premultiply(this.m4.makeTranslation(x, y, 0.8)).multiply(this.mr.makeTranslation(-x, -y, -0.8));
      else g.matrix.identity();
      g.matrixWorldNeedsUpdate = true;
    }
    if (this.lens[0]) this.lens[0].userData.gone = !this.v.harness.beamL.ok;
    if (this.lens[1]) this.lens[1].userData.gone = !this.v.harness.beamR.ok;
  }

  dispose(): void {
    const mats = new Set<THREE.Material>();
    this.root.traverse((o) => {
      const q = o as THREE.Mesh;
      if (!q.isMesh) return;
      q.geometry.dispose();
      for (const x of Array.isArray(q.material) ? q.material : [q.material]) mats.add(x);
    });
    mats.forEach((x) => x.dispose());
    this.coats.plate.map?.dispose();
  }
}

let cracks: THREE.MeshStandardMaterial | null = null;
/** Vitre feuilletée fendue : étoile de fissures dans le film, elle reste en place. */
export function crackGlass(): THREE.MeshStandardMaterial {
  if (cracks) return cracks;
  const S = 1024;
  let seed = 7;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const map = canvas(S, S, (g) => {
    g.fillStyle = 'rgba(150,170,180,.22)';
    g.fillRect(0, 0, S, S);
    for (const [cx, cy, n, R] of [[0.32, 0.4, 30, 0.75], [0.7, 0.55, 22, 0.5]] as const) {
      const ang = Array.from({ length: n }, (_, i) => ((i + rnd() * 0.8) / n) * Math.PI * 2);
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
      for (let r = 1; r <= 9; r++)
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
    }
  });
  return (cracks = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.35, metalness: 0, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
}

export const rimName = (c: string): string => RIM_COLORS.find(([k]) => k === c)?.[1] ?? 'D’origine';
