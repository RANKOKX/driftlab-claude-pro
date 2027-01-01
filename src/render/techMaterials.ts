import * as THREE from 'three';
import { EXPOSURE, TO_SCENE } from './hdr';
import type { Materials } from './materials';

/** Matériau « radiographie » : seuls les contours (vus de biais) ressortent, l'intérieur reste lisible. */
export function xray(color: number, base: number, edge: number, power = 2.2): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // un seul passage : en deux (dos puis face), three.js cherche de nouveau le programme de chaque pièce, deux fois par image, et la vue d'une seule
    // partie, où des centaines de pièces sont estompées, coûtait alors dix-sept fois plus cher au processeur
    forceSinglePass: true,
    clipping: true,
    uniforms: { uC: { value: new THREE.Color(color) }, uB: { value: base }, uE: { value: edge }, uP: { value: power }, uExposure: EXPOSURE },
    vertexShader: `#include <clipping_planes_pars_vertex>
      varying vec3 vN; varying vec3 vV;
      void main(){ vec4 mvPosition = modelViewMatrix * vec4(position,1.0); vN = normalMatrix * normal; vV = -mvPosition.xyz; gl_Position = projectionMatrix * mvPosition;
      #include <clipping_planes_vertex>
      }`,
    fragmentShader: `#include <clipping_planes_pars_fragment>
      uniform vec3 uC; uniform float uB; uniform float uE; uniform float uP; varying vec3 vN; varying vec3 vV; ${TO_SCENE}
      void main(){
      #include <clipping_planes_fragment>
      float f = 1.0 - abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(sceneOf(uC * 0.6), uB + uE * pow(f, uP));
      #if NUM_CLIPPING_PLANES > 0
        // liseré lumineux au ras de la coupe : on voit où s'arrête la tôle
        float cut = 1.0 - smoothstep(0.0, 0.014, clippingPlanes[0].w - dot(vClipPosition, clippingPlanes[0].xyz));
        gl_FragColor = mix(gl_FragColor, vec4(sceneOf(vec3(0.95, 0.68, 0.26)), 0.95), cut);
      #endif
      }`,
  });
}

/**
 * Teinte un métal existant (mêmes textures brossées) en l'assombrissant peu : un métal poli à 100 % reflète le sol et se confond avec lui,
 * les pièces de l'écorché sont donc satinées, comme un moteur d'exposition.
 */
function tint(src: THREE.MeshStandardMaterial, color: number, metalness = 0.38): THREE.MeshStandardMaterial {
  const m = src.clone();
  m.color.set(color);
  m.metalness = metalness;
  m.envMapIntensity = 1.1;
  return m;
}

/** Aluminium moulé clair : grain en relief, sans la texture sombre de la fonte. */
function castAluminium(src: THREE.MeshStandardMaterial, color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, normalMap: src.normalMap, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.52, metalness: 0.3, side: THREE.DoubleSide });
}

export type TechMaterials = ReturnType<typeof createTechMaterials>;

/** Palette de l'écorché : tranches coupées en rouge (comme un moteur pédagogique d'atelier), métaux distincts par fonction, fluides colorés. */
export function createTechMaterials(m: Materials) {
  const glow = (color: number, opacity = 1, additive = false): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({ color, transparent: opacity < 1 || additive, opacity, depthWrite: !(opacity < 1 || additive), blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: false });
  const plain = (color: number, roughness: number, metalness = 0): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return {
    // enveloppes
    bodyXray: xray(0xbfe0ff, 0.012, 0.42, 2.6),
    dim: xray(0xa9c4e0, 0.004, 0.13, 2.0),
    caseGlass: xray(0xcfe6ff, 0.035, 0.5, 2.0),
    // écorché
    cut: plain(0xc42a1e, 0.55),
    castAlu: castAluminium(m.alloy, 0xb9c0ca),
    darkAlu: castAluminium(m.alloy, 0x7b8490),
    liner: Object.assign(tint(m.steel, 0xdfe4ea), { side: THREE.BackSide }),
    crank: tint(m.steel, 0xb58a4c),
    rod: tint(m.steel, 0xb4bcc8),
    piston: tint(m.steel, 0xe9ecf1),
    valveIn: tint(m.steel, 0x4d93e6),
    valveEx: tint(m.steel, 0xe2703a),
    cam: tint(m.steel, 0xd9b24a),
    plenum: castAluminium(m.alloy, 0x6b7787),
    manifold: tint(m.exhaust, 0xb08d6e),
    belt: plain(0x1b1d21, 0.85),
    chain: tint(m.steel, 0x8f959d),
    // transmission
    flywheel: tint(m.steel, 0xe0d3b8, 0.25),
    friction: plain(0x8a5a34, 0.9),
    pressure: tint(m.castIron, 0x8d97a5),
    gearIn: tint(m.steel, 0xd2a94f),
    gearFree: tint(m.steel, 0xa9b4c2),
    gearLit: Object.assign(tint(m.steel, 0x46d08c), { emissive: new THREE.Color(0x0f7a45), emissiveIntensity: 0.9 }),
    sleeve: tint(m.steel, 0xe0733a),
    prop: tint(m.steel, 0xc3cad3),
    ring: tint(m.steel, 0xd2a94f),
    spider: tint(m.steel, 0x4d93e6),
    // électricité
    copper: tint(m.steel, 0xd27a3c),
    battery: xray(0xdfe9f5, 0.1, 0.45, 1.6),
    lead: plain(0x59616c, 0.6, 0.6),
    plastic: plain(0x1c2026, 0.6),
    cablePlus: plain(0xd21f1f, 0.5),
    cableMinus: plain(0x15171b, 0.6),
    cableSig: plain(0x2f63c9, 0.55),
    charge: glow(0x2fae6b),
    current: glow(0xffe14d),
    // fluides
    fuel: new THREE.MeshPhysicalMaterial({ color: 0xd96c00, transparent: true, opacity: 0.88, roughness: 0.3, metalness: 0, clearcoat: 0.35, envMapIntensity: 0.35, emissive: 0x3a1600, emissiveIntensity: 0.6, side: THREE.DoubleSide, forceSinglePass: true }),
    fuelLine: new THREE.MeshPhysicalMaterial({ color: 0xffa62b, transparent: true, opacity: 0.5, roughness: 0.15, emissive: 0x5a2f00, emissiveIntensity: 0.5 }),
    fuelBead: glow(0xffc04a),
    airBead: glow(0x6db8ff),
    gasBead: glow(0xff8a4a),
    spray: glow(0xffc870, 0.55, true),
    spark: glow(0xd8ecff, 0.95, true),
    // freins
    caliperGlass: xray(0xff4a3a, 0.12, 0.6, 1.6),
    pad: plain(0xe0a030, 0.75, 0.1),
    brakePiston: tint(m.steel, 0xdfe4ea),
    reservoir: new THREE.MeshPhysicalMaterial({ color: 0xf2d77a, transparent: true, opacity: 0.7, roughness: 0.2 }),
    // forces
    load: glow(0x2fd07f),
    grip: glow(0xff8a3c),
    force: glow(0xff4a24),
    torque: glow(0xffd23c),
  };
}
