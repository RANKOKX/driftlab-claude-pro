import type * as THREE from 'three';

/** Force de la carte graphique : 0 faible (puce intégrée ancienne, calcul par le processeur), 1 moyenne (GTX 1050 Ti, 1650, RX 570), 2 forte. */
export interface Gpu {
  name: string;
  tier: 0 | 1 | 2;
  /** Vrai si le navigateur dessine avec le processeur : l'accélération matérielle est coupée. */
  soft: boolean;
  /** Puce graphique logée dans un processeur Intel ou AMD. Sur une tour qui a une vraie carte, c'est le signe que l'écran ou Windows n'utilise pas la bonne. */
  inner: boolean;
}

/** Lit le nom de la carte utilisée par le navigateur et la range par force, pour partir tout de suite sur la bonne qualité. */
export function readGpu(r: THREE.WebGLRenderer): Gpu {
  const gl = r.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const raw = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
  // « ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Ti (0x00001C82) Direct3D11 vs_5_0 ps_5_0, D3D11) » → « NVIDIA GeForce GTX 1050 Ti »
  const inner = /^ANGLE \((.*)\)$/.exec(raw)?.[1].split(', ')[1] ?? raw;
  const name = inner.replace(/ANGLE Metal Renderer: /, '').replace(/\s*\(0x[0-9a-f]+\).*$/i, '').replace(/\s*(Direct3D|OpenGL|vs_).*$/, '').replace(/\/PCIe.*$/, '').trim() || 'inconnue';
  const n = raw.toLowerCase();
  const soft = /swiftshader|llvmpipe|softpipe|basic render|software/.test(n);
  const built = !soft && ((/intel/.test(n) && !/arc.*[ab]\d{3}/.test(n)) || /radeon(\(tm\))? (graphics|vega \d+ graphics|\d{3}m)/.test(n));
  return { name, tier: soft ? 0 : rank(n), soft, inner: built };
}

function rank(n: string): 0 | 1 | 2 {
  const num = (re: RegExp): number => Number(re.exec(n)?.[1] ?? 0);
  if (/rtx|quadro rtx|titan/.test(n)) return num(/rtx (\d{4})/) === 2050 ? 1 : 2;
  const gtx = num(/gtx (\d{3,4})/);
  if (gtx) {
    const [gen, model] = gtx >= 1000 ? [Math.floor(gtx / 100), gtx % 100] : [Math.floor(gtx / 100), gtx % 100];
    if (gen === 16) return model >= 60 ? 2 : 1;
    if (gen === 10) return model >= 70 ? 2 : 1;
    return gen === 9 || (gen === 7 && model >= 70) ? 1 : 0;
  }
  if (/geforce (gt|mx|\d)/.test(n)) return /mx ?(3|4|5)\d\d/.test(n) ? 1 : 0;
  const rx = num(/radeon.*?rx (\d{3,4})/) || num(/radeon (\d{4}) ?xt/);
  if (rx) return rx >= 5600 ? 2 : rx >= 460 ? 1 : 0;
  if (/radeon (6|7|8)\d0m/.test(n)) return 1;
  if (/radeon pro|radeon vii/.test(n)) return 1;
  if (/radeon/.test(n)) return 0;
  if (/intel.*arc/.test(n)) return /arc.*(a|b)[57]\d0/.test(n) ? 2 : 1;
  if (/intel/.test(n)) return /iris.*xe|core ultra/.test(n) ? 1 : 0;
  if (/apple/.test(n)) return /m\d+ (pro|max|ultra)|m[3-9]/.test(n) ? 2 : 1;
  if (/adreno|mali|powervr|xclipse/.test(n)) return 0;
  return 1;
}
