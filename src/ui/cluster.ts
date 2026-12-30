import * as THREE from 'three';

/** Instruments du poste de conduite : cadrans gradués, voyants et petits écrans, dessinés une fois puis animés par de vraies aiguilles. */

/** Départ et étendue d'un cadran (rad, sens trigonométrique depuis la droite) : de 7 h 30 à 4 h 30. */
export const DIAL_START = (225 * Math.PI) / 180;
export const DIAL_SWEEP = (270 * Math.PI) / 180;

export function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Cadran : graduations, chiffres et zone rouge. */
export function dialFace(size: number, marks: { max: number; major: number; minor: number; red?: number; text: (v: number) => string; title: string; unit?: string; small?: boolean }): THREE.CanvasTexture {
  return canvasTex(size, size, (c) => {
    const R = size / 2;
    c.translate(R, R);
    const g = c.createRadialGradient(0, 0, R * 0.2, 0, 0, R);
    g.addColorStop(0, '#15181e');
    g.addColorStop(1, '#07090c');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, R, 0, Math.PI * 2);
    c.fill();
    const at = (v: number): number => -(DIAL_START - (DIAL_SWEEP * v) / marks.max);
    if (marks.red !== undefined) {
      c.strokeStyle = '#e0261a';
      c.lineWidth = R * 0.05;
      c.beginPath();
      c.arc(0, 0, R * 0.9, at(marks.red), at(marks.max));
      c.stroke();
    }
    const n = Math.round(marks.max / marks.minor);
    for (let i = 0; i <= n; i++) {
      const v = i * marks.minor;
      const big = Math.abs(v / marks.major - Math.round(v / marks.major)) < 1e-6;
      const a = at(v);
      c.strokeStyle = marks.red !== undefined && v >= marks.red ? '#ff5a4a' : '#eef2f7';
      c.lineWidth = R * (big ? 0.024 : 0.011);
      c.beginPath();
      c.moveTo(Math.cos(a) * R * 0.93, Math.sin(a) * R * 0.93);
      c.lineTo(Math.cos(a) * R * (big ? 0.79 : 0.86), Math.sin(a) * R * (big ? 0.79 : 0.86));
      c.stroke();
      if (!big) continue;
      c.fillStyle = marks.red !== undefined && v >= marks.red ? '#ff5a4a' : '#eef2f7';
      c.font = `600 ${R * (marks.small ? 0.25 : 0.17)}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(marks.text(v), Math.cos(a) * R * 0.62, Math.sin(a) * R * 0.62);
    }
    c.fillStyle = '#aab3c0';
    c.font = `500 ${R * (marks.small ? 0.2 : 0.105)}px ${FONT}`;
    c.textAlign = 'center';
    c.fillText(marks.title, 0, R * (marks.small ? 0.6 : 0.36));
    if (marks.unit) c.fillText(marks.unit, 0, R * 0.5);
  });
}

/** Pictogrammes des voyants (dessinés au trait dans un carré de 64). */
export const ICONS: Record<string, (c: CanvasRenderingContext2D) => void> = {
  batterie: (c) => {
    c.strokeRect(10, 22, 44, 28);
    c.fillRect(16, 15, 9, 7);
    c.fillRect(39, 15, 9, 7);
    c.fillRect(15, 34, 11, 4);
    c.fillRect(38, 34, 11, 4);
    c.fillRect(41.5, 30.5, 4, 11);
  },
  huile: (c) => {
    c.beginPath();
    c.moveTo(6, 28);
    c.lineTo(18, 34);
    c.lineTo(18, 46);
    c.lineTo(44, 46);
    c.lineTo(58, 26);
    c.lineTo(40, 30);
    c.lineTo(18, 30);
    c.stroke();
    c.beginPath();
    c.arc(56, 40, 4, 0, 7);
    c.fill();
  },
  moteur: (c) => {
    c.beginPath();
    c.moveTo(16, 24);
    c.lineTo(24, 24);
    c.lineTo(24, 18);
    c.lineTo(42, 18);
    c.lineTo(42, 24);
    c.lineTo(48, 28);
    c.lineTo(54, 28);
    c.lineTo(54, 44);
    c.lineTo(46, 48);
    c.lineTo(22, 48);
    c.lineTo(16, 42);
    c.lineTo(9, 42);
    c.lineTo(9, 28);
    c.lineTo(16, 28);
    c.closePath();
    c.stroke();
  },
  eau: (c) => {
    c.beginPath();
    c.arc(32, 40, 7, 0, 7);
    c.fill();
    c.fillRect(29, 12, 6, 26);
    c.beginPath();
    c.moveTo(8, 52);
    c.quadraticCurveTo(16, 46, 24, 52);
    c.moveTo(40, 52);
    c.quadraticCurveTo(48, 46, 56, 52);
    c.stroke();
  },
  abs: (c) => {
    c.beginPath();
    c.arc(32, 32, 20, 0, 7);
    c.stroke();
    c.font = `800 17px ${FONT}`;
    c.textAlign = 'center';
    c.fillText('ABS', 32, 38);
  },
  frein: (c) => {
    c.beginPath();
    c.arc(32, 32, 17, 0, 7);
    c.stroke();
    c.font = `800 26px ${FONT}`;
    c.textAlign = 'center';
    c.fillText('!', 32, 41);
    c.beginPath();
    c.arc(32, 32, 25, 2.3, 4);
    c.moveTo(32 + 25 * Math.cos(-0.85), 32 + 25 * Math.sin(-0.85));
    c.arc(32, 32, 25, -0.85, 0.85);
    c.stroke();
  },
  pneu: (c) => {
    c.beginPath();
    c.moveTo(20, 10);
    c.bezierCurveTo(2, 24, 10, 44, 20, 50);
    c.lineTo(44, 50);
    c.bezierCurveTo(54, 44, 62, 24, 44, 10);
    c.stroke();
    for (const x of [22, 29, 36, 42]) c.fillRect(x - 2, 50, 4, 6);
    c.font = `800 26px ${FONT}`;
    c.textAlign = 'center';
    c.fillText('!', 32, 40);
  },
  direction: (c) => {
    c.beginPath();
    c.arc(26, 34, 17, 0, 7);
    c.stroke();
    c.beginPath();
    c.arc(26, 34, 5, 0, 7);
    c.fill();
    c.fillRect(9, 32, 34, 4);
    c.fillRect(24, 34, 4, 17);
    c.font = `800 28px ${FONT}`;
    c.fillText('!', 50, 42);
  },
  phares: (c) => {
    c.beginPath();
    c.arc(38, 32, 14, -1.57, 1.57);
    c.lineTo(36, 18);
    c.stroke();
    for (const y of [20, 28, 36, 44]) c.fillRect(8, y - 2, 18, 4);
  },
  gauche: (c) => {
    c.beginPath();
    c.moveTo(6, 32);
    c.lineTo(32, 10);
    c.lineTo(32, 23);
    c.lineTo(58, 23);
    c.lineTo(58, 41);
    c.lineTo(32, 41);
    c.lineTo(32, 54);
    c.fill();
  },
  droite: (c) => {
    c.beginPath();
    c.moveTo(58, 32);
    c.lineTo(32, 10);
    c.lineTo(32, 23);
    c.lineTo(6, 23);
    c.lineTo(6, 41);
    c.lineTo(32, 41);
    c.lineTo(32, 54);
    c.fill();
  },
  porte: (c) => {
    c.strokeRect(22, 10, 20, 44);
    c.beginPath();
    c.moveTo(22, 26);
    c.lineTo(6, 34);
    c.lineTo(6, 48);
    c.lineTo(22, 40);
    c.moveTo(42, 26);
    c.lineTo(58, 34);
    c.lineTo(58, 48);
    c.lineTo(42, 40);
    c.stroke();
  },
  essence: (c) => {
    c.strokeRect(14, 12, 22, 40);
    c.strokeRect(19, 17, 12, 10);
    c.beginPath();
    c.moveTo(36, 30);
    c.lineTo(44, 30);
    c.lineTo(44, 46);
    c.lineTo(52, 46);
    c.lineTo(52, 24);
    c.lineTo(44, 16);
    c.stroke();
  },
};
