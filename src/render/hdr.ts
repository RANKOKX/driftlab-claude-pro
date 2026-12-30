import * as THREE from 'three';

/** Exposition de l'image, commune à toute la chaîne. */
export const EXPOSURE = { value: 0.72 };

/** Objets dessinés après la brume et l'occlusion : eau, pluie, particules, halos. Ils lisent la profondeur de la scène. */
export const LATE = 5;
/** Halos des lampes : dessinés en second dans l'image principale, et aussi dans les reflets. */
export const GLOW = 6;
/** Remplaçants simplifiés, visibles seulement dans les rétroviseurs. */
export const MIRROR = 7;

/** Ce que lisent ces objets : l'image sans eux, la distance de chaque pixel, la taille, et le passage d'un pixel à une direction. */
export const VIEW = {
  uScene: { value: null as THREE.Texture | null },
  uDist: { value: null as THREE.Texture | null },
  uSize: { value: new THREE.Vector2(1, 1) },
  /** Rayon de vue : (échelle x, y ; décalage x, y). */
  uRay: { value: new THREE.Vector4() },
};

/** Lumière du soleil et du ciel au sol, pour les matières qui s'éclairent seules (fumée, pluie, eau). */
export const LIGHT = { uSunLight: { value: new THREE.Vector3(4, 3.6, 3) }, uSkyLight: { value: new THREE.Vector3(0.3, 0.36, 0.46) } };
/** Brume au sol : densité (1/m), 1 / hauteur, altitude du sol, nuit. */
export const MIST = { value: new THREE.Vector4(0, 0.01, 0, 0) };

const m3 = (...v: number[]): THREE.Matrix3 => new THREE.Matrix3().set(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8]);
const IN = m3(0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777);
const OUT = m3(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602);
const glsl = (m: THREE.Matrix3): string => `mat3(${m.elements.map((v) => v.toFixed(7)).join(', ')})`;

/** Courbe filmique ACES (ajustement de Stephen Hill), identique à celle de Three.js. */
export const ACES = /* glsl */ `
vec3 aces(vec3 c) {
  c = ${glsl(IN)} * (c * uExposure / 0.6);
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(${glsl(OUT)} * c, 0.0, 1.0);
}
vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }`;

/**
 * Chemin inverse : la lumière à mettre dans la scène pour obtenir telle couleur à l'écran une fois passée la courbe filmique. Sert aux écrans, aux
 * voyants et aux tracés techniques, dont la couleur est choisie à l'œil.
 */
export const TO_SCENE = /* glsl */ `
uniform float uExposure;
/** Depuis une couleur d'écran linéaire. */
vec3 sceneOf(vec3 c) {
  c = clamp(${glsl(OUT.clone().invert())} * c, 0.0, 0.985);
  vec3 a = 1.0 - 0.983729 * c, b = 0.0245786 - 0.4329510 * c, d = 0.000090537 + 0.238081 * c;
  c = (sqrt(b * b + 4.0 * a * d) - b) / (2.0 * a);
  return max(${glsl(IN.clone().invert())} * c, 0.0) * 0.6 / uExposure;
}
/** Depuis une couleur d'écran telle qu'on l'écrit (#rrvvbb). */
vec3 toScene(vec3 c) { c = clamp(c, 0.0, 1.0); return sceneOf(mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c))); }`;

const S = THREE.ShaderChunk as unknown as Record<string, string>;
if (!S.common.includes('SCREEN_COLOR')) {
  S.common += `\n#ifdef SCREEN_COLOR\n${TO_SCENE}\n#endif\n`;
  S.tonemapping_fragment += '\n#ifdef SCREEN_COLOR\n\tgl_FragColor.rgb = sceneOf( gl_FragColor.rgb );\n#endif\n';
}

/** Couleurs choisies pour l'écran (`toneMapped: false`) : converties en lumière de scène, pour ressortir telles quelles après la courbe filmique. */
export function keepScreenColors(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (!m) return;
    for (const q of Array.isArray(m) ? m : [m]) screenColor(q);
  });
}
export function screenColor(m: THREE.Material): void {
  if (m.toneMapped || (m as THREE.ShaderMaterial).isShaderMaterial || m.defines?.SCREEN_COLOR !== undefined) return;
  m.defines = { ...(m.defines ?? {}), SCREEN_COLOR: '' };
  const before = m.onBeforeCompile.bind(m);
  m.onBeforeCompile = (sh, r) => {
    before(sh, r);
    sh.uniforms.uExposure = EXPOSURE;
  };
  m.needsUpdate = true;
}

const inv = { out: OUT.clone().invert(), in: IN.clone().invert() };
const v3 = new THREE.Vector3();
/** Même conversion, côté processeur : couleur d'écran → lumière de scène, pour l'exposition donnée. */
export function sceneColor(hex: number, out: THREE.Color, exposure = EXPOSURE.value): THREE.Color {
  out.setHex(hex);
  v3.set(out.r, out.g, out.b).applyMatrix3(inv.out).clampScalar(0, 0.985);
  const f = (y: number): number => {
    const [a, b, d] = [1 - 0.983729 * y, 0.0245786 - 0.432951 * y, 0.000090537 + 0.238081 * y];
    return (Math.sqrt(b * b + 4 * a * d) - b) / (2 * a);
  };
  v3.set(f(v3.x), f(v3.y), f(v3.z)).applyMatrix3(inv.in).multiplyScalar(0.6 / exposure);
  return out.setRGB(Math.max(v3.x, 0), Math.max(v3.y, 0), Math.max(v3.z, 0));
}
