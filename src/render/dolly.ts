import * as THREE from 'three';

/** Point de vue autour de la voiture : cible (repère de la voiture, en mètres), angle depuis l'avant et hauteur (degrés), recul (m). */
export interface Shot {
  target: readonly number[];
  az: number;
  el: number;
  dist: number;
}

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const ease = (t: number): number => t * t * t * (t * (6 * t - 15) + 10);
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const turn = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const yawOf = (q: THREE.Quaternion, v: THREE.Vector3): number => {
  v.set(1, 0, 0).applyQuaternion(q);
  return Math.atan2(v.z, v.x);
};
/** À peu de chose près le même point de vue : la cible glisse un peu, ou la caméra tourne lentement autour de la voiture. */
const near = (a: Shot, b: Shot): boolean => Math.hypot(a.target[0] - b.target[0], a.target[1] - b.target[1], a.target[2] - b.target[2]) < 0.12 && Math.abs(turn(a.az * DEG, b.az * DEG)) < 0.07 && Math.abs(a.el - b.el) < 4 && Math.abs(a.dist - b.dist) < 0.06 * b.dist;
const sane = (c: THREE.Camera): boolean => Number.isFinite(c.position.x + c.position.y + c.position.z + c.quaternion.x + c.quaternion.y + c.quaternion.z + c.quaternion.w);

/**
 * Travelling : d'un point de vue à l'autre, la caméra fait le tour de la voiture sans la traverser, et finit exactement à la place demandée. Il est joué
 * ici, par-dessus la caméra du jeu, qui est posée d'un coup à l'arrivée : il marche donc de la même façon en vue mécanique et au garage, dans toutes les
 * qualités. Si la caméra du jeu n'arrive pas où on l'a demandée, celle d'ici prend sa place, et obéit à la souris comme elle.
 */
export class Dolly {
  /** Un travelling est en cours. */
  moving = false;
  private want: Shot | null = null;
  private own = false;
  private watch = 0;
  private t = 0;
  private span = 1;
  private held = false;
  /** Départ, autour de l'axe de la voiture : rayon, angle, hauteur ; point regardé ; orientation et champ. */
  private readonly r0 = { r: 0, a: 0, y: 0 };
  private readonly look0 = new THREE.Vector3();
  private readonly q0 = new THREE.Quaternion();
  private readonly qs = new THREE.Quaternion();
  private fov0 = 50;
  /** Champ à l'arrivée, relevé à la première image ; 0 : pas encore. */
  private fov1 = 0;
  private readonly p1 = new THREE.Vector3();
  private readonly q1 = new THREE.Quaternion();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();
  /** Caméra du jeu telle qu'elle était avant que celle d'ici ne la déplace. */
  private readonly kept = { on: false, p: new THREE.Vector3(), q: new THREE.Quaternion(), fov: 50 };
  /** Limites de la pièce où l'on se trouve (garage), et hauteur du sol (repère du monde). */
  box: THREE.Box3 | null = null;
  floor = -Infinity;
  /** Une autre scène tient la caméra (entrée et sortie du garage) : rien n'est joué ni corrigé ici. */
  asleep = false;

  /** Temps que prend le travelling en cours (s). */
  get seconds(): number {
    return this.moving ? this.span : 0;
  }

  /** La caméra va à ce point de vue. @param cut d'un coup, sans travelling. @param span durée voulue (s) ; par défaut, d'après le chemin. */
  go(to: Shot, cut: boolean, cam: THREE.PerspectiveCamera, pos: THREE.Vector3, quat: THREE.Quaternion, span = 0): void {
    // redemandé, à peu près pareil, image après image : le chemin commencé continue vers la nouvelle place
    const again = !cut && this.held && this.want !== null && near(this.want, to);
    this.want = to;
    if (again) return;
    this.own = false;
    this.watch = 4;
    this.held = true;
    this.moving = false;
    if (cut || this.asleep || !sane(cam)) return;
    const yaw = yawOf(quat, this.a);
    const d = this.a.copy(cam.position).sub(pos);
    Object.assign(this.r0, { r: Math.hypot(d.x, d.z), a: Math.atan2(d.z, d.x) - yaw, y: d.y });
    // ce que la caméra regarde : un point devant elle, à la distance de la voiture
    const far = Math.min(12, Math.max(1, d.length()));
    this.look0.set(0, 0, -far).applyQuaternion(cam.quaternion).add(d).applyAxisAngle(UP, yaw);
    this.q0.setFromAxisAngle(UP, yaw).multiply(cam.quaternion);
    this.fov0 = cam.fov;
    this.fov1 = 0;
    const end = this.stand(to, pos, yaw, this.b);
    const way = end.distanceTo(cam.position) + 1.2 * Math.abs(turn(this.r0.a + yaw, Math.atan2(end.z - pos.z, end.x - pos.x)));
    if (way < 0.05) return;
    this.span = span || Math.min(1.25, 0.5 + 0.12 * way);
    this.t = 0;
    this.moving = true;
  }

  /** La caméra change de mode : plus rien à lui imposer. */
  release(): void {
    this.want = null;
    this.own = this.moving = this.held = false;
  }
  /** Le joueur tourne autour de la voiture. @param x, y déplacement de la souris (degrés). */
  turnBy(x: number, y: number): void {
    this.held = false;
    if (!this.own || !this.want) return;
    this.want = { ...this.want, az: this.want.az + x, el: Math.min(85, Math.max(-8, this.want.el + y)) };
  }
  /** Le joueur s'approche ou s'éloigne. @param k facteur de recul. */
  zoomBy(k: number): void {
    this.held = false;
    if (!this.own || !this.want) return;
    this.want = { ...this.want, dist: Math.min(14, Math.max(0.5, this.want.dist * k)) };
  }
  /** C'est la caméra d'ici qui tient la vue, parce que celle du jeu n'y est pas allée. */
  get standing(): boolean {
    return this.own;
  }

  /** Image dessinée : la caméra du jeu retrouve sa place, et ne sait rien du travelling. */
  restore(cam: THREE.PerspectiveCamera): void {
    if (!this.kept.on) return;
    this.kept.on = false;
    cam.position.copy(this.kept.p);
    cam.quaternion.copy(this.kept.q);
    this.zoom(cam, this.kept.fov);
  }

  /** Place de la caméra pour ce point de vue (repère du monde). */
  private stand(s: Shot, pos: THREE.Vector3, yaw: number, out: THREE.Vector3): THREE.Vector3 {
    const [az, el] = [s.az * DEG, s.el * DEG];
    return out
      .set(s.target[0] + s.dist * Math.cos(el) * Math.cos(az), s.target[1] + s.dist * Math.sin(el), s.target[2] + s.dist * Math.cos(el) * Math.sin(az))
      .applyAxisAngle(UP, -yaw)
      .add(pos)
      .clamp(...this.room(pos));
  }
  private readonly lo = new THREE.Vector3();
  private readonly hi = new THREE.Vector3();
  /** Là où la caméra a le droit d'être. */
  private room(pos: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
    const { lo, hi, box } = this;
    lo.set(-1e9, Math.max(this.floor + 0.12, pos.y - 30), -1e9);
    hi.setScalar(1e9);
    if (box && !box.isEmpty()) {
      lo.max(box.min);
      hi.min(box.max);
    }
    return [lo, hi];
  }

  /** À appeler quand toutes les autres caméras ont fini : elle a le dernier mot. @returns vrai si elle a placé la caméra. */
  update(dt: number, cam: THREE.PerspectiveCamera, pos: THREE.Vector3, quat: THREE.Quaternion): boolean {
    const { want } = this;
    if (!want || this.asleep) return false;
    const ok = sane(cam);
    if (ok) Object.assign(this.kept, { on: true, fov: cam.fov }), this.kept.p.copy(cam.position), this.kept.q.copy(cam.quaternion);
    const yaw = yawOf(quat, this.a);
    const goal = this.look.set(want.target[0], want.target[1], want.target[2]).applyAxisAngle(UP, -yaw).add(pos);
    if (this.watch > 0 || !ok) {
      // la caméra du jeu est-elle bien allée là où on l'a demandée ? Même côté, et même recul ou moins (un mur, le sol)
      this.watch--;
      const mine = this.stand(want, pos, yaw, this.b).sub(goal);
      const theirs = this.a.copy(cam.position).sub(goal);
      const [l, k] = [mine.length(), theirs.length()];
      this.own = this.held && (!ok || mine.dot(theirs) < 0.94 * l * k || k > 1.3 * l + 0.15 || k < 0.3 * l);
    }
    if (this.own) {
      this.stand(want, pos, yaw, cam.position);
      cam.up.copy(UP);
      cam.lookAt(goal);
    }
    if (!this.moving) {
      if (!this.held && !this.own) this.want = null;
      return this.own;
    }
    this.fov1 ||= cam.fov;
    this.t += dt / this.span;
    if (this.t >= 1) {
      this.moving = false;
      this.zoom(cam, this.fov1);
      return this.own;
    }
    const k = ease(this.t);
    this.p1.copy(cam.position);
    this.q1.copy(cam.quaternion);
    const d = this.a.copy(this.p1).sub(pos);
    const { r, a, y } = this.r0;
    const away = turn(a, Math.atan2(d.z, d.x) - yaw);
    // en passant d'un bout à l'autre de la voiture, la caméra s'écarte un peu pour ne pas la frôler
    const bow = Math.sin(Math.PI * k) * 0.5 * Math.min(1, Math.abs(away) / 2);
    const at = a + away * k + yaw;
    const rr = r + (Math.hypot(d.x, d.z) - r) * k + bow;
    cam.position.set(pos.x + Math.cos(at) * rr, pos.y + y + (d.y - y) * k, pos.z + Math.sin(at) * rr);
    // le regard glisse d'un point à l'autre ; aux deux bouts, l'orientation est exactement celle de départ et d'arrivée
    const from = this.b.copy(this.look0).applyAxisAngle(UP, -yaw).add(pos);
    from.lerp(goal, k);
    this.m.lookAt(cam.position, from, UP);
    this.q.setFromRotationMatrix(this.m);
    this.qs.setFromAxisAngle(UP, -yaw).multiply(this.q0);
    cam.quaternion.copy(this.qs).slerp(this.q, smooth(0, 0.35, this.t)).slerp(this.q1, smooth(0.6, 1, this.t));
    this.zoom(cam, this.fov0 + (this.fov1 - this.fov0) * k);
    return true;
  }

  private zoom(cam: THREE.PerspectiveCamera, fov: number): void {
    if (Math.abs(fov - cam.fov) < 1e-3) return;
    cam.fov = fov;
    cam.updateProjectionMatrix();
  }
}
