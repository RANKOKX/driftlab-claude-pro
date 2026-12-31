import * as THREE from 'three';
import { Kit } from './kit';
import { seeded } from './layout';

/** Planche de feuillages : palme, grappe de feuilles, palme sèche, haie (quatre quarts). */
export function leafTexture(): THREE.CanvasTexture {
  const S = 1024;
  const H = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const rnd = seeded(7);
  const frond = (x: number, y: number, tone: (t: number) => string, density: number, droop: number): void => {
    // nervure le long de x, folioles de part et d'autre, effilées
    g.save();
    g.beginPath();
    g.rect(x, y, H, H);
    g.clip();
    g.lineCap = 'round';
    for (let k = 0; k < density; k++) {
      const t = k / density;
      const px = x + 14 + t * (H - 30);
      const len = H * 0.44 * Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.92)) ** 0.7;
      for (const s of [-1, 1]) {
        g.strokeStyle = tone(rnd());
        g.lineWidth = 5.5 - 2.4 * t;
        g.beginPath();
        g.moveTo(px, y + H / 2);
        const ex = px + len * (0.42 + 0.2 * rnd());
        const ey = y + H / 2 + s * len * (0.86 + 0.12 * rnd());
        g.quadraticCurveTo(px + len * 0.1, y + H / 2 + s * len * 0.6 + droop * rnd(), ex, ey);
        g.stroke();
      }
    }
    g.strokeStyle = tone(0.9);
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(x, y + H / 2);
    g.lineTo(x + H - 24, y + H / 2);
    g.stroke();
    g.restore();
  };
  frond(0, 0, (t) => `rgb(${66 + 52 * t},${98 + 58 * t},${40 + 26 * t})`, 64, 6);
  frond(0, H, (t) => `rgb(${128 + 50 * t},${104 + 40 * t},${66 + 24 * t})`, 40, 26);
  // grappe de feuilles : disque touffu aux bords irréguliers
  for (let k = 0; k < 950; k++) {
    const a = rnd() * 6.283;
    const r = Math.sqrt(rnd()) * H * 0.45 * (0.82 + 0.18 * Math.sin(5 * a));
    const x = H + H / 2 + Math.cos(a) * r;
    const y = H / 2 + Math.sin(a) * r;
    const t = 0.35 + 0.65 * rnd() * (1 - 0.35 * (y / H));
    g.fillStyle = `rgb(${120 + 100 * t},${130 + 110 * t},${96 + 80 * t})`;
    g.save();
    g.translate(x, y);
    g.rotate(rnd() * 6.283);
    g.beginPath();
    g.ellipse(0, 0, 11 + rnd() * 8, 5 + rnd() * 4, 0, 0, 7);
    g.fill();
    g.restore();
  }
  // haie : feuillage serré, opaque
  g.fillStyle = 'rgb(56,72,40)';
  g.fillRect(H, H, H, H);
  for (let k = 0; k < 5200; k++) {
    const t = rnd();
    g.fillStyle = `rgb(${60 + 74 * t},${84 + 82 * t},${38 + 42 * t})`;
    g.save();
    g.translate(H + 6 + rnd() * (H - 12), H + 6 + rnd() * (H - 12));
    g.rotate(rnd() * 6.283);
    g.fillRect(-7, -3, 14, 6);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Feuillages : découpés par l'alpha de la planche, balancés par le vent. */
export function leafMaterial(u: { uTime: { value: number }; uDim: { value: number } }, map: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.82, metalness: 0 });
  m.customProgramCacheKey = () => 'feuilles';
  m.userData.rank = 4; // après les murs et les sols : un feuillage troué ne cache rien d'avance
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; attribute vec3 aMat; varying float vDeep;')
      .replace('#include <begin_vertex>', WIND + '\nvDeep = aMat.z;')
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(color, 1.0);
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix(vec3(1.0), instanceColor.rgb, aMat.x);
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uDim; varying float vDeep;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vColor.rgb * (1.0 - 0.6 * uDim);')
      // les deux faces d'une feuille s'éclairent pareil : la lumière la traverse
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal); nonPerturbedNormal = normal;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.0;')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= 0.6 * (1.0 - 0.55 * vDeep); reflectedLight.directDiffuse *= 1.3 * (1.0 - 0.35 * vDeep); reflectedLight.directSpecular *= 0.22; reflectedLight.indirectSpecular *= 0.35;\n' +
        // une feuille est mince : le soleil la traverse et en ressort vert-jaune, surtout à contre-jour
        `#ifdef CITY_SHADOW
        { vec3 face = normal * sign(dot(normal, geometryViewDir) + 1e-4); float th = 0.42 * saturate(-dot(face, uCityDir)) + 0.75 * pow(saturate(dot(-geometryViewDir, uCityDir)), 4.0);
          reflectedLight.directDiffuse += directionalLights[0].color * gCityLit * diffuseColor.rgb * vec3(0.62, 0.86, 0.2) * th * (1.0 - 0.6 * vDeep); }
        #endif`);
  };
  return m;
}
export const WIND = /* glsl */ `
  vec3 transformed = vec3(position);
  #ifdef USE_INSTANCING
  {
    vec3 o = instanceMatrix[3].xyz;
    float a = uTime * 1.1 + o.x * 0.13 + o.z * 0.09;
    // aMat.y : souplesse (0 au tronc, 1 au bout d'une palme)
    transformed.xz += aMat.y * vec2(sin(a) + 0.5 * sin(a * 2.7 + position.x), cos(a * 0.8) + 0.4 * sin(a * 3.1 + position.z)) * 0.07;
    transformed.y += aMat.y * 0.05 * sin(a * 1.9 + position.x * 2.0);
  }
  #endif`;

const Q = { palme: [0, 0.5], grappe: [0.5, 0.5], seche: [0, 0], haie: [0.5, 0] } as const;

/** Palmier de Californie : 11 m de tronc à peine courbé, couronne en boule et jupe de palmes sèches. */
export function palmTrunk(far = false): THREE.BufferGeometry {
  const k = new Kit();
  const seg = far ? 4 : 9;
  const rings = far ? 2 : 9;
  const H = 11;
  const at = (t: number): [number, number, number, number] => [0.34 * t * t, H * t, 0.1 * Math.sin(3 * t), 0.21 - 0.075 * t + 0.09 * Math.exp(-t * 14)];
  for (let i = 0; i < rings; i++) {
    const [x0, y0, z0, r0] = at(i / rings);
    const [x1, y1, z1, r1] = at((i + 1) / rings);
    for (let s = 0; s < seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const b = ((s + 1) / seg) * Math.PI * 2;
      const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
      k.mt(i % 2 ? 0x8c7862 : 0x907c66, 0.95);
      const w = 1.05; // anneaux légèrement évasés, comme les cicatrices des palmes
      k.smooth([x0 + cb * r0, y0, z0 + sb * r0], [x0 + ca * r0, y0, z0 + sa * r0], [x1 + ca * r1 * w, y1, z1 + sa * r1 * w], [x1 + cb * r1 * w, y1, z1 + sb * r1 * w], [cb, 0, sb], [ca, 0, sa], [ca, 0, sa], [cb, 0, sb]);
    }
  }
  return k.build();
}
export function palmCrown(far = false): THREE.BufferGeometry {
  const k = new Kit();
  const rnd = seeded(31);
  const [cx, cy] = [0.34, 11];
  const blade = (yaw: number, pitch: number, len: number, width: number, bend: number, q: readonly [number, number], hex: number): void => {
    // bande courbée : 4 tronçons, pliée en V sur la nervure
    const n = far ? 2 : 4;
    let x = 0;
    let y = 0;
    let a = pitch;
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const P: { x: number; y: number }[] = [{ x: 0, y: 0 }];
    for (let i = 0; i < n; i++) {
      x += (Math.cos(a) * len) / n;
      y += (Math.sin(a) * len) / n;
      a -= bend / n;
      P.push({ x, y });
    }
    for (let i = 0; i < n; i++)
      for (const side of [-1, 1]) {
        const w0 = width * 0.5;
        const drop = 0.32 * width; // les folioles retombent
        const v = (j: number, o: number): [number, number, number] => [cx + P[j].x * c - side * o * w0 * s, cy + P[j].y - o * drop, P[j].x * s + side * o * w0 * c];
        const u0 = q[0] + (0.5 * i) / n;
        const u1 = q[0] + (0.5 * (i + 1)) / n;
        const vm = q[1] + 0.25;
        const ve = vm + side * 0.245;
        k.mt(hex, i / n, 1, i === 0 ? 0.55 : 0.1);
        // normale adoucie vers l'extérieur de la boule
        const N = (j: number): [number, number, number] => {
          const l = Math.hypot(P[j].x, P[j].y + 1.1) || 1;
          return [(P[j].x * c) / l, (P[j].y + 1.1) / l, (P[j].x * s) / l];
        };
        const A = v(i, 0);
        const B = v(i + 1, 0);
        const C = v(i + 1, 1);
        const D = v(i, 1);
        if (side > 0) k.smooth(A, B, C, D, N(i), N(i + 1), N(i + 1), N(i), [u0, vm, u1, ve]);
        else k.smooth(B, A, D, C, N(i + 1), N(i), N(i), N(i + 1), [u1, vm, u0, ve]);
      }
  };
  const n = far ? 11 : 30;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    blade(i * 2.39996, 1.25 - 1.75 * t + 0.1 * (rnd() - 0.5), 2.5 + 0.5 * rnd(), 1.05, 1.25 + 0.3 * rnd(), Q.palme, t > 0.75 ? 0xd9d6b0 : 0xffffff);
  }
  // jupe sèche contre le tronc
  for (let i = 0; i < (far ? 5 : 13); i++) blade(i * 2.1, -1.05 - 0.35 * rnd(), 1.5 + 0.5 * rnd(), 0.8, 0.5, Q.seche, 0xe8dcc4);
  return k.build();
}

/** Arbre de rue : tronc, trois branches et une couronne faite de grappes tournées vers l'extérieur. */
export function treeTrunk(): THREE.BufferGeometry {
  const k = new Kit().mt(0x6f5b48, 0.95);
  k.move().cyl(0.19, 0.13, 2.7, 7);
  for (let i = 0; i < 3; i++) k.move(0, 2.5, 0, 0, i * 2.1, 0.62).cyl(0.1, 0.05, 1.9, 5);
  return k.build();
}
export function treeCrown(far = false): THREE.BufferGeometry {
  const k = new Kit();
  const rnd = seeded(12);
  const n = far ? 9 : 34;
  const size = far ? 3.1 : 2;
  for (let i = 0; i < n; i++) {
    // points répartis sur une boule aplatie
    const f = (i + 0.5) / n;
    const lat = Math.asin(1 - 1.82 * f);
    const lon = i * 2.39996;
    const d = new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
    const r = (far ? 1.15 : 1.65) * (0.85 + 0.3 * rnd());
    const c = new THREE.Vector3(d.x * r * 1.12, 4.55 + d.y * r * 0.92, d.z * r * 1.12);
    // carte orientée vers l'extérieur, tournée au hasard
    const face = d.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.4, rnd() - 0.5).multiplyScalar(0.9)).normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(face);
    if (u.lengthSq() < 0.01) u.set(1, 0, 0);
    u.normalize().applyAxisAngle(face, rnd() * 6.28);
    const v = face.clone().cross(u);
    const h = (size * (0.8 + 0.4 * rnd())) / 2;
    const p = (a: number, b: number): [number, number, number] => [c.x + (u.x * a + v.x * b) * h, c.y + (u.y * a + v.y * b) * h, c.z + (u.z * a + v.z * b) * h];
    const N = (a: number, b: number): [number, number, number] => {
      const q = p(a, b);
      const l = Math.hypot(q[0], q[1] - 4.2, q[2]) || 1;
      return [q[0] / l, (q[1] - 4.2) / l + 0.15, q[2] / l];
    };
    const low = Math.max(0, -d.y);
    k.mt(0xffffff, 0.35, 1, 0.25 + 0.75 * low);
    k.smooth(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), N(-1, -1), N(1, -1), N(1, 1), N(-1, 1), [0.502, 0.502, 0.998, 0.998]);
  }
  return k.build();
}
/** Sapin : un tronc et des étages de branches tombantes ; une branche est une fronde de la planche de feuillages. */
export function pineTrunk(): THREE.BufferGeometry {
  return new Kit().mt(0x5d4a3a, 0.95).cyl(0.2, 0.05, 8.2, 6).build();
}
export function pineCrown(far = false): THREE.BufferGeometry {
  const k = new Kit();
  const rnd = seeded(23);
  const H = 9.2;
  /** Fronde de la racine à la pointe, large de `w`, pliée le long de sa nervure. */
  const frond = (a: [number, number, number], b: [number, number, number], side: [number, number, number], w: number, sag: number, deep: number): void => {
    for (const e of [-1, 1]) {
      const p = (q: [number, number, number], o: number): [number, number, number] => [q[0] + side[0] * o * w, q[1] + side[1] * o * w - Math.abs(o) * sag, q[2] + side[2] * o * w];
      const N = (q: [number, number, number]): [number, number, number] => {
        const l = Math.hypot(q[0], 1.3, q[2]) || 1;
        return [q[0] / l, 1.3 / l, q[2] / l];
      };
      const [A, B, C, D] = [p(a, 0), p(b, 0), p(b, e), p(a, e)];
      k.mt(0xffffff, 0.16, 1, deep);
      if (e > 0) k.smooth(A, B, C, D, N(A), N(B), N(C), N(D), [Q.palme[0], Q.palme[1] + 0.25, Q.palme[0] + 0.5, Q.palme[1] + 0.495]);
      else k.smooth(B, A, D, C, N(B), N(A), N(D), N(C), [Q.palme[0] + 0.5, Q.palme[1] + 0.25, Q.palme[0], Q.palme[1] + 0.005]);
    }
  };
  // silhouette : jupes superposées de feuillage serré, de plus en plus étroites
  {
    const L = far ? 4 : 5;
    for (let q = 0; q < L; q++) {
      const y0 = 0.9 + (q * (H - 1.6)) / L;
      const y1 = Math.min(H, y0 + 3.4 - q * 0.25);
      const w = (far ? 2.25 : 1.75) * (1 - q / (L + 0.35));
      for (let i = 0; i < (far ? 2 : 3); i++) {
        const a = 0.4 + q * 0.7 + (i * Math.PI) / (far ? 2 : 3);
        const [c, s] = [Math.cos(a), Math.sin(a)];
        const N = (u: number, up: number): [number, number, number] => {
          // de loin, la silhouette plate s'éclaire comme un volume : normales redressées, pour ne pas la couper en deux
          const h = (far ? 1.5 : 0.8) + up;
          const l = Math.hypot(u, h);
          return [(c * u) / l, h / l, (s * u) / l];
        };
        k.mt(0x557a4c, 0.1, 1, far ? 0.25 : 0.75);
        k.smooth([-c * w, y0, -s * w], [c * w, y0, s * w], [c * w * 0.16, y1, s * w * 0.16], [-c * w * 0.16, y1, -s * w * 0.16], N(-1, 0), N(1, 0), N(0.3, 1), N(-0.3, 1), [Q.haie[0] + 0.02, 0.02, 0.98, 0.46]);
      }
    }
    if (far) return k.build();
  }
  const tiers = 8;
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers;
    const y = 1.5 + f * (H - 2.3);
    const r = 2.6 * (1 - f) ** 0.85 + 0.3;
    const n = f > 0.7 ? 4 : 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + t * 0.9 + 0.3 * rnd();
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const l = r * (0.88 + 0.24 * rnd());
      frond([0, y + 0.32 * l, 0], [c * l, y - 0.22 * l, s * l], [-s, 0, c], 0.62 * (0.5 + 0.5 * l), 0.28, 0.5 * (1 - f));
    }
  }
  return k.build();
}
/** Rocher : un bloc à facettes, à demi enterré. */
export function rock(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.75, 1);
  const p = g.getAttribute('position');
  const rnd = seeded(61);
  const seen = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(3)).join();
    if (!seen.has(key)) seen.set(key, 0.74 + 0.5 * rnd());
    const k = seen.get(key)!;
    p.setXYZ(i, p.getX(i) * k * 1.15, Math.max(-0.35, p.getY(i) * k * 0.78) + 0.24, p.getZ(i) * k);
  }
  const f = g.index ? g.toNonIndexed() : g;
  f.computeVertexNormals();
  return new Kit().mt(0xffffff, 0.95, 1).add(f).build();
}
/** Buisson des collines : quelques touffes posées au sol. */
export function bush(far = false): THREE.BufferGeometry {
  const k = new Kit();
  const rnd = seeded(5);
  const n = far ? 3 : 9;
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996;
    const r = far ? 0 : 0.42 * Math.sqrt(i / n);
    const [cx, cy, cz] = [Math.cos(a) * r, 0.45 + 0.12 * rnd(), Math.sin(a) * r];
    const yaw = far ? (i * Math.PI) / 3 : a + 1.2;
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const h = far ? 0.95 : 0.62 + 0.2 * rnd();
    const tilt = far ? 0 : 0.35;
    const p = (u: number, v: number): [number, number, number] => [cx + c * u * h - s * v * h * tilt, cy + v * h * 0.8, cz - s * u * h - c * v * h * tilt];
    const N = (u: number, v: number): [number, number, number] => {
      const q = p(u, v);
      const l = Math.hypot(q[0], q[1] + 0.3, q[2]) || 1;
      return [q[0] / l, (q[1] + 0.3) / l, q[2] / l];
    };
    k.mt(0xffffff, 0.12, 1, 0.45);
    k.smooth(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), N(-1, -1), N(1, -1), N(1, 1), N(-1, 1), [0.502, 0.502, 0.998, 0.998]);
  }
  return k.build();
}
export function hedge(): THREE.BufferGeometry {
  const k = new Kit().mt(0xffffff, 0.02, 1, 0);
  const U: [number, number, number, number] = [0.51, 0.01, 0.99, 0.26];
  for (let i = 0; i < 5; i++) {
    const x0 = -5 + i * 2;
    const x1 = x0 + 2;
    k.quad([x0, 0, 0.35], [x1, 0, 0.35], [x1, 1.1, 0.3], [x0, 1.1, 0.3], U);
    k.quad([x1, 0, -0.35], [x0, 0, -0.35], [x0, 1.1, -0.3], [x1, 1.1, -0.3], U);
    k.quad([x0, 1.1, 0.3], [x1, 1.1, 0.3], [x1, 1.1, -0.3], [x0, 1.1, -0.3], [0.51, 0.3, 0.99, 0.45]);
  }
  k.quad([5, 0, 0.35], [5, 0, -0.35], [5, 1.1, -0.3], [5, 1.1, 0.3], [0.51, 0.01, 0.65, 0.26]);
  k.quad([-5, 0, -0.35], [-5, 0, 0.35], [-5, 1.1, 0.3], [-5, 1.1, -0.3], [0.51, 0.01, 0.65, 0.26]);
  return k.build();
}

const STEEL = 0x6d7479;

/** Mobilier : chaque forme est posée à l'origine, face vers +z (ou bras vers +x pour lampadaires et feux). */
export const SHAPES: Record<string, (k: Kit) => void> = {
  lampadaire: (k) => {
    k.mt(0x59605f, 0.5);
    k.cyl(0.15, 0.13, 0.7, 10).cyl(0.085, 0.055, 7.6, 8);
    k.move(0, 7.5, 0, 0, 0, -1.22).cyl(0.045, 0.035, 2.1, 6);
    k.move().box(0.72, 0.1, 0.26, 2.15, 8.18, 0);
    k.mt(0xffd9a0, 0.3, 0, 1.4).box(0.5, 0.03, 0.2, 2.18, 8.12, 0);
  },
  // le mât est au coin du carrefour, la potence au-dessus de la chaussée ; les couleurs sont posées à part
  feu: (k) => {
    k.mt(0x4a4f50, 0.5).cyl(0.16, 0.14, 0.6, 10).cyl(0.1, 0.085, 6.1, 8);
    k.move(0, 5.85, 0, 0, 0, Math.PI / 2 - 0.03).cyl(0.075, 0.045, 5.4, 7);
    k.move();
    for (const [x, y] of [[-5, 5.55], [-2.6, 5.5], [0.0, 3.1]]) {
      k.mt(0x1b1d1e, 0.7).box(0.36, 1.06, 0.24, x, y, x === 0 ? 0.26 : 0);
      for (let q = 0; q < 3; q++) k.box(0.27, 0.03, 0.2, x, y + 0.47 - q * 0.33, (x === 0 ? 0.26 : 0) + 0.2);
    }
    k.mt(0x2b2f30, 0.7).box(0.1, 0.5, 0.36, 0.13, 2.4, -0.05);
  },
  borne: (k) => {
    k.mt(0xb8281e, 0.45).cyl(0.17, 0.17, 0.07, 12).cyl(0.105, 0.1, 0.56, 12, 0, 0.05).cyl(0.13, 0.13, 0.045, 12, 0, 0.56);
    k.add(new THREE.SphereGeometry(0.11, 12, 6, 0, 6.3, 0, 1.6).translate(0, 0.6, 0)).cyl(0.03, 0.03, 0.07, 6, 0, 0.69);
    k.move(0, 0.42, 0, 0, 0, Math.PI / 2).cyl(0.052, 0.052, 0.34, 8, 0, -0.17);
    k.move(0, 0.42, 0, Math.PI / 2).cyl(0.07, 0.07, 0.18, 8);
    k.move();
  },
  banc: (k) => {
    k.mt(0x7b5a3c, 0.85);
    for (let q = 0; q < 4; q++) k.box(1.7, 0.035, 0.1, 0, 0.45, -0.18 + q * 0.12);
    for (let q = 0; q < 3; q++) k.box(1.7, 0.09, 0.03, 0, 0.6 + q * 0.13, -0.25 - q * 0.02);
    k.mt(0x2d3134, 0.5);
    for (const x of [-0.7, 0.7]) k.box(0.05, 0.44, 0.42, x, 0.22, -0.02).box(0.05, 0.5, 0.05, x, 0.68, -0.27);
  },
  poubelle: (k) => {
    k.mt(0x39463f, 0.6).cyl(0.26, 0.29, 0.82, 12).mt(0x20262b, 0.6).cyl(0.3, 0.27, 0.12, 12, 0, 0.82);
  },
  parcmetre: (k) => {
    k.mt(STEEL, 0.4).cyl(0.035, 0.03, 1.1, 7).mt(0x4b5560, 0.45).box(0.14, 0.24, 0.12, 0, 1.2, 0);
    k.add(new THREE.SphereGeometry(0.07, 8, 4, 0, 6.3, 0, 1.6).translate(0, 1.32, 0)).mt(0xbfd4dd, 0.2).box(0.09, 0.07, 0.01, 0, 1.25, 0.062);
  },
  abribus: (k) => {
    k.mt(0x3a4147, 0.4);
    for (const x of [-1.8, 1.8]) k.box(0.08, 2.4, 0.08, x, 1.2, -0.55).box(0.08, 2.4, 0.08, x, 1.2, 0.6);
    k.box(4, 0.1, 1.6, 0, 2.45, 0.02);
    k.mt(0x9fb8c0, 0.08).box(3.5, 1.7, 0.02, 0, 1.3, -0.55).box(0.02, 1.7, 1, -1.8, 1.3, 0.02);
    k.mt(0x6b7378, 0.6).box(2.6, 0.06, 0.36, -0.3, 0.5, -0.3);
    k.mt(0xf3e9d2, 0.5, 0, 0.5).box(0.05, 1.6, 1, 1.86, 1.3, 0.02);
  },
  parasol: (k) => {
    k.mt(0xe9e6df, 0.6).cyl(0.025, 0.025, 2.1, 6);
    for (let q = 0; q < 8; q++) {
      const a = (q / 8) * Math.PI * 2;
      const b = ((q + 1) / 8) * Math.PI * 2;
      if (q % 2) k.mt(0xffffff, 0.9, 1);
      else k.mt(0xf6f1e4, 0.9);
      k.quad([Math.cos(b) * 1.25, 1.75, Math.sin(b) * 1.25], [Math.cos(a) * 1.25, 1.75, Math.sin(a) * 1.25], [0, 2.2, 0], [0, 2.2, 0]);
      k.quad([Math.cos(a) * 1.25, 1.74, Math.sin(a) * 1.25], [Math.cos(b) * 1.25, 1.74, Math.sin(b) * 1.25], [0, 2.18, 0], [0, 2.18, 0]);
    }
    k.mt(0xffffff, 0.95, 1).box(0.75, 0.03, 1.8, 1.25, 0.03, 0.3);
  },
  pompe: (k) => {
    k.mt(0xf4f4f0, 0.35).box(0.95, 1.5, 0.52, 0, 0.9, 0).mt(0x0f6b4f, 0.35).box(1, 0.34, 0.56, 0, 1.78, 0);
    k.mt(0x8f9296, 0.7).box(1.3, 0.16, 0.9, 0, 0.08, 0);
    k.mt(0x0d1417, 0.15, 0, 0.3).box(0.5, 0.26, 0.54, 0, 1.3, 0);
    k.mt(0x17191b, 0.6);
    for (const s of [-1, 1]) k.box(0.1, 0.3, 0.12, 0.34, 0.95, s * 0.3).box(0.1, 0.3, 0.12, -0.34, 0.95, s * 0.3);
  },
  cone: (k) => {
    k.mt(0xe8541c, 0.7).box(0.36, 0.035, 0.36, 0, 0.018, 0).cyl(0.13, 0.045, 0.6, 12, 0, 0.03);
    k.mt(0xf4f4f0, 0.5).cyl(0.105, 0.085, 0.12, 12, 0, 0.27);
  },
  barriere: (k) => {
    k.mt(0xe9e6de, 0.75);
    k.quad([-1, 0, 0.28], [1, 0, 0.28], [1, 0.8, 0.09], [-1, 0.8, 0.09]).quad([1, 0, -0.28], [-1, 0, -0.28], [-1, 0.8, -0.09], [1, 0.8, -0.09]);
    k.quad([-1, 0.8, 0.09], [1, 0.8, 0.09], [1, 0.8, -0.09], [-1, 0.8, -0.09]);
    k.quad([1, 0, 0.28], [1, 0, -0.28], [1, 0.8, -0.09], [1, 0.8, 0.09]).quad([-1, 0, -0.28], [-1, 0, 0.28], [-1, 0.8, 0.09], [-1, 0.8, -0.09]);
    k.mt(0xd8412a, 0.7);
    for (const x of [-0.6, 0.6]) k.quad([x - 0.22, 0.3, 0.215], [x + 0.22, 0.3, 0.215], [x + 0.22, 0.6, 0.144], [x - 0.22, 0.6, 0.144]).quad([x + 0.22, 0.3, -0.215], [x - 0.22, 0.3, -0.215], [x - 0.22, 0.6, -0.144], [x + 0.22, 0.6, -0.144]);
  },
  // balle de paille ronde, couchée
  botte: (k) => {
    k.move(0, 0.62, 0, Math.PI / 2).mt(0xd9b765, 0.98).cyl(0.62, 0.62, 1.2, 18, 0, -0.6);
    k.mt(0xb8924a, 1).cyl(0.44, 0.44, 1.215, 14, 0, -0.6075).mt(0xe2c67c, 1).cyl(0.2, 0.2, 1.23, 10, 0, -0.615);
    k.move();
  },
  // mur de pneus du circuit : trois piles de trois
  pneus: (k) => {
    for (const x of [-0.72, 0, 0.72])
      for (let q = 0; q < 3; q++) {
        const pale = (Math.round(x / 0.72) + q) % 2 === 0;
        k.mt(pale ? 0xe9e7e0 : 0xb5281e, 0.8).add(new THREE.TorusGeometry(0.25, 0.115, 8, 16).rotateX(Math.PI / 2).translate(x, 0.12 + q * 0.23, 0));
      }
  },
  // balise de virage : chevrons blancs sur fond noir, la pointe vers −x, des deux côtés
  virage: (k) => {
    k.mt(0x8d9396, 0.5).box(0.06, 1.35, 0.06, 0, 0.66, 0).mt(0x16181a, 0.6).box(0.96, 0.62, 0.03, 0, 1.42, 0);
    k.mt(0xf6f5ef, 0.45, 0, 0.18);
    for (const x of [-0.26, 0.06, 0.38])
      for (const e of [-1, 1]) {
        k.move(x - 0.1, 1.42 + e * 0.13, 0, 0, 0, e * 0.86).box(0.38, 0.11, 0.044);
      }
    k.move();
  },
  boite: (k) => {
    k.mt(0x6b5a48, 0.9).box(0.09, 1, 0.09, 0, 0.5, 0).mt(0x2f3a45, 0.45).box(0.18, 0.2, 0.44, 0, 1.08, 0).mt(0xc23326, 0.5).box(0.02, 0.12, 0.05, 0.1, 1.2, -0.12);
  },
  cabine: (k) => {
    // poste de surveillance de la plage, sur pilotis, avec sa rampe
    k.mt(0xe9e2cf, 0.85);
    for (const x of [-1.3, 1.3]) for (const z of [-1.1, 1.1]) k.box(0.14, 1.5, 0.14, x, 0.6, z);
    k.box(3.6, 0.12, 3.2, 0, 1.36, 0).mt(0x7fc3c9, 0.75).box(2.4, 1.9, 2.1, -0.2, 2.35, -0.2).mt(0xf3efe4, 0.8).box(3.2, 0.12, 2.9, -0.1, 3.38, -0.1);
    k.mt(0x1a2226, 0.12).box(0.02, 0.8, 1.5, 1.01, 2.55, -0.2).box(1.6, 0.8, 0.02, -0.2, 2.55, 0.86);
    k.move(3, 0.62, 0.6, 0, 0, -0.42).mt(0xd9cfb8, 0.9).box(3, 0.08, 1);
    k.move();
  },
};

/** Collision des objets qu'on peut bousculer : demi-dimensions et masse. */
export const LOOSE: Record<string, { half: [number, number, number]; mass: number }> = {
  cone: { half: [0.17, 0.32, 0.17], mass: 3 },
  barriere: { half: [1, 0.4, 0.2], mass: 28 },
  poubelle: { half: [0.28, 0.46, 0.28], mass: 24 },
  banc: { half: [0.85, 0.42, 0.26], mass: 48 },
  parasol: { half: [0.2, 1, 0.2], mass: 9 },
  boite: { half: [0.1, 0.58, 0.2], mass: 14 },
  botte: { half: [0.6, 0.6, 0.6], mass: 240 },
  pneus: { half: [1.05, 0.35, 0.36], mass: 75 },
  virage: { half: [0.48, 0.85, 0.05], mass: 9 },
  // une fois descellés par un choc
  lampadaire: { half: [0.1, 4, 0.1], mass: 95 },
  feu: { half: [0.12, 3, 0.12], mass: 130 },
  borne: { half: [0.13, 0.36, 0.13], mass: 65 },
  parcmetre: { half: [0.07, 0.66, 0.07], mass: 18 },
  abribus: { half: [1.9, 1.2, 0.5], mass: 260 },
};
