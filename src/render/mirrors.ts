import * as THREE from 'three';
import { MIRROR } from './hdr';
import { target, type Pipeline } from './pipeline';
import { without } from './without';

const VERT = /* glsl */ `
uniform vec3 uN;
uniform vec3 uC;
varying vec3 vAt;
varying vec3 vN;
varying vec3 vC;
#include <clipping_planes_pars_vertex>
void main() {
  #include <begin_vertex>
  #include <project_vertex>
  #include <clipping_planes_vertex>
  vAt = (modelMatrix * vec4(position, 1.0)).xyz;
  vC = (modelMatrix * vec4(uC, 1.0)).xyz;
  vN = normalize(mat3(modelMatrix) * uN);
}`;

const FRAG = /* glsl */ `
uniform sampler2D uBack;
uniform mat4 uView;
uniform vec3 uEye;
uniform float uCurve;
uniform float uGain;
varying vec3 vAt;
varying vec3 vN;
varying vec3 vC;
#include <clipping_planes_pars_fragment>
void main() {
  #include <clipping_planes_fragment>
  // glace bombée : la normale s'ouvre en s'éloignant du centre, on voit donc plus large que dans une glace plane
  vec3 n0 = normalize(vN);
  vec3 off = vAt - vC;
  off -= n0 * dot(off, n0);
  vec3 n = normalize(n0 + off * uCurve);
  vec3 r = reflect(normalize(vAt - cameraPosition), n);
  // chaque glace est à côté de l'objectif : on vise un point du rayon à 14 m derrière, là où sont les voitures qui suivent
  vec4 q = uView * vec4(vAt + r * 14.0 - uEye, 0.0);
  vec2 uv = q.w > 0.02 ? q.xy / q.w * 0.5 + 0.5 : vec2(0.5, 0.9);
  gl_FragColor = vec4(texture2D(uBack, clamp(uv, 0.004, 0.996)).rgb * uGain, 1.0);
}`;

interface Glass {
  mesh: THREE.Mesh;
  plain: THREE.Material;
  live: THREE.ShaderMaterial;
}

/**
 * Rétroviseurs. La route derrière la voiture est dessinée une fois dans une petite image ; chaque glace y lit ce que l'œil du conducteur voit par
 * réflexion, d'après sa propre orientation et sa courbure.
 */
export class Mirrors {
  /** Réglage du joueur, et rythme : une image tous les `every` soixantièmes de seconde. */
  enabled = true;
  every = 2;
  /** Image large et lissée, vue jusqu'à 900 m ; sinon plus petite et jusqu'à 260 m : dans une glace de vingt centimètres, on voit la même chose. */
  fine = true;
  private readonly cam = new THREE.PerspectiveCamera(25, 2, 0.2, 900);
  private readonly glasses: Glass[] = [];
  private readonly view = { value: new THREE.Matrix4() };
  private readonly back = { value: null as THREE.Texture | null };
  private image: THREE.WebGLRenderTarget | null = null;
  private raw: THREE.WebGLRenderTarget | null = null;
  private readonly from = { value: new THREE.Vector3() };
  private readonly size = new THREE.Vector2();
  private live = false;
  private count = 0;

  /** @param eye œil du conducteur (repère châssis). @param swap change la matière d'une pièce de la voiture. */
  constructor(private readonly root: THREE.Object3D, private readonly eye: THREE.Vector3, private readonly swap: (mesh: THREE.Mesh, mat: THREE.Material) => void, private readonly spot = new THREE.Vector3(0.12, 0.6, 0)) {}

  /**
   * @param center centre de la glace. @param aim direction que le conducteur y voit : la glace est orientée pour cela, comme on règle un vrai
   * rétroviseur. @param radius rayon de courbure (m), `Infinity` pour une glace plane.
   */
  add(mesh: THREE.Mesh, center: THREE.Vector3, aim: THREE.Vector3, radius: number, gain: number): THREE.ShaderMaterial {
    const n = facing(this.eye, center, aim);
    const live = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      clipping: true,
      uniforms: { uBack: this.back, uView: this.view, uEye: this.from, uN: { value: n }, uC: { value: center.clone() }, uCurve: { value: 1 / radius }, uGain: { value: gain } },
    });
    this.glasses.push({ mesh, plain: mesh.material as THREE.Material, live });
    return live;
  }

  owns(mesh: THREE.Mesh): boolean {
    return this.glasses.some((g) => g.mesh === mesh);
  }

  /** À appeler avant l'image principale. @param inside vrai quand on regarde depuis le siège. @param turn c'est au tour de ce travail (voir `Turns`). */
  render(pipe: Pipeline, r: THREE.WebGLRenderer, scene: THREE.Scene, inside: boolean, turn = true): void {
    const on = inside && this.enabled && this.glasses.length > 0;
    if (on !== this.live) {
      this.live = on;
      this.count = 0;
      if (!on) for (const g of this.glasses) this.swap(g.mesh, g.plain);
    }
    if (!on || (this.count > 0 && !turn)) return;
    this.count++;
    const { cam, root } = this;
    cam.layers.enable(MIRROR);
    // vue prise entre les trois glaces, vers l'arrière, voiture masquée
    cam.up.set(0, 1, 0).applyQuaternion(root.quaternion);
    root.localToWorld(cam.position.copy(this.spot));
    this.from.value.copy(cam.position);
    cam.lookAt(root.localToWorld(new THREE.Vector3(-12, 0.1, 0)));
    r.getDrawingBufferSize(this.size);
    const w = Math.min(this.fine ? 896 : 512, Math.floor(this.size.x / 2) * 2);
    const h = w / 2;
    cam.far = this.fine ? 900 : 260;
    if (this.image?.width !== w) {
      this.image?.dispose();
      // versions réduites de l'image : sans elles, les façades grouillent dans une petite glace
      this.image = target(w, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
      this.raw?.depthTexture?.dispose();
      this.raw?.dispose();
      const z = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      z.minFilter = z.magFilter = THREE.NearestFilter;
      this.raw = target(w, h, { depthBuffer: true, depthTexture: z, samples: this.fine ? 2 : 0 });
      this.back.value = this.image.texture;
    }
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.view.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.raw);
    without(root, () => r.render(scene, cam));
    pipe.through(this.raw!, this.image, cam); // la brume est aussi dans le rétroviseur
    r.shadowMap.autoUpdate = true;
    if (this.count === 1) for (const g of this.glasses) this.swap(g.mesh, g.live);
  }

  dispose(): void {
    for (const g of this.glasses) g.live.dispose();
    this.image?.dispose();
    this.raw?.depthTexture?.dispose();
    this.raw?.dispose();
  }
}

/** Normale d'une glace qui montre la direction `aim` à un œil donné (bissectrice). */
const facing = (eye: THREE.Vector3, center: THREE.Vector3, aim: THREE.Vector3): THREE.Vector3 => eye.clone().sub(center).normalize().add(aim.clone().normalize()).normalize();

/** Rétroviseur central du modèle : centre de la coque, inclinaison de sa face, et ce que le conducteur doit y voir. */
const INNER = { c: new THREE.Vector3(0.0005, 0.7255, 0), tilt: 0.171, aim: new THREE.Vector3(-1, -0.012, 0) };

/** Tourne le rétroviseur central vers le conducteur : la coque et sa glace pivotent ensemble autour de leur rotule. */
export function innerTurn(eye: THREE.Vector3, at = INNER.c): THREE.Matrix4 {
  const basis = (n: THREE.Vector3): THREE.Matrix4 => {
    const side = new THREE.Vector3(0, 1, 0).cross(n).normalize();
    return new THREE.Matrix4().makeBasis(side, n.clone().cross(side), n);
  };
  const from = basis(new THREE.Vector3(-Math.cos(INNER.tilt), Math.sin(INNER.tilt), 0));
  const { x, y, z } = at;
  return new THREE.Matrix4().makeTranslation(x, y, z).multiply(basis(facing(eye, at, INNER.aim))).multiply(from.transpose()).multiply(new THREE.Matrix4().makeTranslation(-x, -y, -z));
}

/** Glace du rétroviseur central, posée 23 mm devant le milieu de la coque. */
export function innerGlass(eye: THREE.Vector3, at = INNER.c): { geometry: THREE.BufferGeometry; center: THREE.Vector3; aim: THREE.Vector3 } {
  const [w, h] = [0.236, 0.055];
  const s = new THREE.Shape();
  const [x, y, q] = [w / 2, h / 2, h * 0.42];
  s.moveTo(-x + q, -y).lineTo(x - q, -y).absarc(x - q, -y + q, q, -Math.PI / 2, 0, false).lineTo(x, y - q).absarc(x - q, y - q, q, 0, Math.PI / 2, false);
  s.lineTo(-x + q, y).absarc(-x + q, y - q, q, Math.PI / 2, Math.PI, false).lineTo(-x, -y + q).absarc(-x + q, -y + q, q, Math.PI, 1.5 * Math.PI, false);
  const turn = innerTurn(eye, at);
  const center = at.clone().add(new THREE.Vector3(-0.0225, 0.001, 0));
  const geometry = new THREE.ShapeGeometry(s, 6).rotateY(-Math.PI / 2).rotateZ(-INNER.tilt).translate(center.x, center.y, center.z).applyMatrix4(turn);
  return { geometry, center: center.applyMatrix4(turn), aim: INNER.aim };
}
