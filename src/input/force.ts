import { motorOf, type HidDevice, type Motor } from './hidForce';
import type { Wheel } from './wheel';

interface Hid {
  getDevices: () => Promise<HidDevice[]>;
  requestDevice: (o: { filters: { vendorId?: number; usagePage?: number; usage?: number }[] }) => Promise<HidDevice[]>;
}
const hid = (): Hid | undefined => (navigator as unknown as { hid?: Hid }).hid;
type Rumble = { playEffect: (type: string, o: { duration: number; strongMagnitude: number; weakMagnitude: number }) => Promise<unknown>; reset?: () => Promise<unknown> };

/** Ce que la voiture veut faire sentir pendant cette image. */
export interface Feel {
  /** Couple dans la colonne de direction, tel que les mains le sentent (N·m, + = le volant veut partir à gauche). */
  torque: number;
  /** Secousses de basse fréquence (chocs, trottoirs, glissade) et vibrations fines (ABS, limiteur, route), de 0 à 1. */
  heavy: number;
  fine: number;
}

/** Couple que l'on sent à force maximale sur un volant du commerce (N·m) : au-delà, le moteur du volant est déjà à fond. */
const FULL = 7;

/**
 * Retour vers les mains. Un volant à vrai moteur reçoit le couple calculé dans la colonne ; un volant à vibreur (la plupart des modèles
 * d'entrée de gamme) reçoit des vibrations tirées de la même simulation.
 */
export class Force {
  /** Moteur ouvert par WebHID, s'il y en a un. */
  motor: Motor | null = null;
  message = '';
  private device: HidDevice | null = null;
  private value = 0;
  private sent = 9;
  private due = 0;
  private buzz = 0;
  private busy = false;
  private trial: { t: number } | null = null;

  constructor(private readonly wheel: Wheel) {
    window.addEventListener('pagehide', () => void this.stop());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.stop();
    });
    void this.resume();
  }

  /** Ce navigateur sait-il parler à un moteur de volant ? */
  get possible(): boolean {
    return !!hid();
  }
  /** Le volant a-t-il un vibreur que le navigateur sait commander ? */
  get canRumble(): boolean {
    return !!this.actuator();
  }

  private actuator(): Rumble | null {
    const { devices, steer } = this.wheel.profile;
    try {
      const list = (navigator.getGamepads?.() ?? []).filter((g): g is Gamepad => !!g && g.connected);
      const g = list.find((q) => q.id === devices[steer?.dev ?? 0]) ?? null;
      const a = (g as unknown as { vibrationActuator?: Rumble } | null)?.vibrationActuator;
      return a && typeof a.playEffect === 'function' ? a : null;
    } catch {
      return null;
    }
  }

  /** Reprend sans rien demander un appareil déjà autorisé. */
  private async resume(): Promise<void> {
    try {
      for (const d of (await hid()?.getDevices()) ?? []) if (await this.open(d)) return;
    } catch {
      // pas d'appareil : on continue sans
    }
  }

  private async open(d: HidDevice): Promise<boolean> {
    const m = motorOf(d);
    if (!m) return false;
    try {
      if (!d.opened) await d.open();
      await m.start(this.wheel.profile.range);
      this.device = d;
      this.motor = m;
      this.message = `Retour de force actif : ${m.name}`;
      return true;
    } catch {
      this.message = 'Le volant est reconnu mais refuse les commandes. Ferme le logiciel du fabricant, débranche et rebranche le volant, puis réessaie.';
      return false;
    }
  }

  /** À appeler dans un clic : le navigateur montre la liste des appareils, le joueur choisit son volant. */
  async authorize(): Promise<boolean> {
    const h = hid();
    if (!h) {
      this.message = 'Ce navigateur ne sait pas commander un moteur de volant. Chrome ou Edge sur ordinateur le peuvent.';
      return false;
    }
    try {
      const list = await h.requestDevice({ filters: [{ usagePage: 1, usage: 4 }, { usagePage: 1, usage: 5 }, { usagePage: 1, usage: 8 }, { usagePage: 0x0f }] });
      if (!list.length) {
        this.message = 'Aucun appareil choisi.';
        return false;
      }
      for (const d of list) if (await this.open(d)) return true;
      if (!list.some((d) => motorOf(d))) this.message = `${list[0].productName || 'Cet appareil'} n’annonce pas de moteur à retour de force au navigateur.${this.canRumble ? ' Ses vibrations, elles, fonctionnent.' : ''}`;
    } catch {
      this.message = 'Le navigateur n’a pas pu ouvrir l’appareil.';
    }
    return false;
  }

  /** Pousse à gauche puis à droite pendant une seconde et demie, et vibre : pour vérifier le sens et la force. */
  test(): void {
    this.trial = { t: 0 };
  }

  update(dt: number, feel: Feel | null): void {
    const p = this.wheel.profile;
    let target = 0;
    let heavy = 0;
    let fine = 0;
    if (this.trial) {
      const t = (this.trial.t += dt);
      target = t < 0.7 ? 0.45 : t < 1.4 ? -0.45 : 0;
      heavy = t < 0.5 ? 0.8 : 0;
      fine = t > 0.7 && t < 1.2 ? 0.8 : 0;
      if (t > 1.5) this.trial = null;
    } else if (feel) {
      target = (feel.torque / FULL) * p.force;
      heavy = feel.heavy * Math.min(1, p.force * 1.4);
      fine = feel.fine * Math.min(1, p.force * 1.4);
      // le moteur du volant sait aussi trembler
      if (this.motor) target += 0.22 * heavy * Math.sin(performance.now() * 0.12) + 0.1 * fine * Math.sin(performance.now() * 0.41);
    }
    this.value += (Math.max(-1, Math.min(1, target)) - this.value) * (1 - Math.exp(-dt / 0.012));
    if (p.rumble && (this.buzz -= dt) <= 0 && (heavy > 0.04 || fine > 0.04)) {
      this.buzz = 0.1;
      this.actuator()
        ?.playEffect('dual-rumble', { duration: 130, strongMagnitude: Math.min(1, heavy), weakMagnitude: Math.min(1, fine) })
        .catch(() => undefined);
    }
    if ((this.due -= dt) > 0) return;
    this.due = 0.008;
    if (this.motor && !this.busy) {
      const f = p.invert ? -this.value : this.value;
      if (Math.abs(f - this.sent) > 0.004) {
        this.sent = f;
        this.busy = true;
        this.motor
          .push(f)
          .catch(() => {
            this.motor = null;
            this.device = null;
            this.message = 'Volant débranché.';
          })
          .finally(() => (this.busy = false));
      }
    }
  }

  async stop(): Promise<void> {
    this.value = 0;
    this.sent = 9;
    this.trial = null;
    try {
      await this.motor?.stop();
    } catch {
      // déjà débranché
    }
  }

  get deviceName(): string {
    return this.device?.productName ?? '';
  }
}
