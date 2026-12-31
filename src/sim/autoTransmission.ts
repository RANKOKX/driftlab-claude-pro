import type { GearboxKind } from '../vehicles/types';
import { clamp, smoothstep } from './math';

export interface AutoInput {
  rawThrottle: number; // 0..1, pédale d'accélérateur du joueur
  rawBrake: number; // 0..1, pédale de frein du joueur
  speed: number; // m/s, signée selon l'axe avant du véhicule
  rpm: number;
  running: boolean;
  gear: number; // rapport engagé (0 = point mort ou synchro en cours)
  targetGear: number; // rapport visé (confond avec gear hors passage)
  isShifting: boolean;
  gearCount: number;
  ratioOf: (gear: number) => number;
  shiftTime: number;
  /** Régime qu'aurait le moteur embrayé dans le rapport engagé (tr/min). */
  syncRpm?: number;
  /** Limiteur et ralenti du moteur : les seuils de passage et le point de décollage en dépendent. */
  limiterRpm?: number;
  idleRpm?: number;
  kind?: GearboxKind;
  /** Rapports choisis par le conducteur (palettes) ; l'embrayage reste piloté. */
  paddles?: boolean;
  /** Moteur coupé exprès (hybride) : on garde le rapport, embrayage ouvert. */
  coasting?: boolean;
  /** Caractère demandé : −1 économe (rapports longs), 0 normal, 1 sportif (il garde le moteur en régime). */
  mood?: number;
}

export interface AutoOutput {
  /** Engagement souhaité de l'embrayage (0 = libre, 1 = collé). */
  clutchEngagement: number;
  gearRequest: number | null;
  /** Coup d'accélérateur au rétrogradage (0..1). */
  blip?: number;
  /** Coupure d'allumage pendant le passage de rapport (évite l'emballement à vide). */
  throttleCut: boolean;
  /** Marche arrière sélectionnée : les pédales sont inversées (S accélère, Z/W freine). */
  reverse: boolean;
}

/**
 * Logique de conduite assistée : sélection D/R à l'arrêt, passages de rapports selon régime et charge,
 * embrayage piloté par le régime moteur (décollage progressif, anti-calage). Ne modifie aucune physique.
 */
export class AutoTransmission {
  intent: 'D' | 'R' = 'D';
  private hold = 0;
  private sinceShift = 10;
  private shiftTimer = 0;

  reset(): void {
    this.intent = 'D';
    this.hold = 0;
    this.sinceShift = 10;
    this.shiftTimer = 0;
  }

  update(dt: number, s: AutoInput): AutoOutput {
    this.sinceShift += dt;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    const out: AutoOutput = { clutchEngagement: 1, gearRequest: null, throttleCut: false, reverse: this.intent === 'R' && !s.paddles };
    const kind = s.kind ?? 'manuelle';
    const smooth = kind === 'double' || kind === 'automatique'; // la poussée ne s'interrompt pas
    const single = kind === 'reducteur' || kind === 'cvt';
    // seuils donnés pour un moteur qui monte à 7 600 tr/min, ramenés au limiteur de celui-ci
    const k = (s.limiterRpm ?? 7600) / 7600;
    const idle = s.idleRpm ?? 850;

    if (!s.running) {
      this.intent = 'D';
      this.hold = 0;
      if (s.targetGear !== 0) out.gearRequest = 0;
      out.reverse = false;
      return out;
    }

    // bascule D <-> R à l'arrêt : maintenir le frein (D→R) ou l'accélérateur (R→D)
    const still = Math.abs(s.speed) < 1.0;
    const wantsSwitch =
      !s.paddles &&
      still &&
      (this.intent === 'D' ? s.rawBrake > 0.5 && s.rawThrottle < 0.1 : s.rawThrottle > 0.5 && s.rawBrake < 0.1);
    if (wantsSwitch) {
      this.hold += dt;
      if (this.hold > 0.35) {
        this.intent = this.intent === 'D' ? 'R' : 'D';
        this.hold = 0;
      }
    } else this.hold = 0;
    if (s.paddles) this.intent = s.targetGear < 0 ? 'R' : 'D';
    out.reverse = this.intent === 'R' && !s.paddles;

    const throttle = out.reverse ? s.rawBrake : s.rawThrottle;
    let wanted = s.targetGear;

    if (s.paddles) wanted = s.targetGear;
    else if (this.intent === 'R') wanted = -1;
    else if (s.targetGear <= 0) wanted = 1;
    else if (!single && !s.isShifting && this.sinceShift > (smooth ? 0.45 : 0.7)) {
      const mood = s.mood ?? 0;
      const upRpm = (mood > 0 ? 4400 + 2600 * throttle : mood < 0 ? 2500 + 3900 * throttle : 3200 + 3400 * throttle) * k;
      const downRpm = Math.max((mood > 0 ? 2350 + 1200 * throttle : mood < 0 ? 1450 + 1000 * throttle : 1700 + 1100 * throttle) * k, idle + 320 + 260 * throttle);
      const g = s.targetGear;
      // Embrayage ou convertisseur qui glisse : c'est le régime de la boîte, donc la vitesse des roues, qui décide. Un moteur qui s'emballe à
      // l'arrêt ne doit pas faire monter les rapports : la voiture se traînerait en quatrième.
      const box = s.syncRpm ?? s.rpm;
      const racing = smooth ? box > upRpm || s.rpm > upRpm * 1.12 : s.rpm > upRpm;
      const low = smooth ? box : Math.min(s.rpm, box);
      if (racing && box > 0.72 * upRpm && g < s.gearCount) wanted = g + 1;
      else if (low < downRpm && g > 1) {
        // après un gros freinage ou un choc, il descend directement au rapport qui convient
        const at = (q: number): number => (Math.max(low, 0) * s.ratioOf(q)) / s.ratioOf(g);
        let to = g;
        while (to > 1 && at(to) < downRpm && at(to - 1) < upRpm - 400 * k) to--;
        wanted = to;
      }
      if (still && throttle < 0.05 && g > 1) wanted = 1;
    }

    if (wanted !== s.targetGear && !s.isShifting && this.sinceShift > 0.25) {
      // pas de marche arrière ni de prise de 1re en roulant vite
      if (!(Math.abs(s.speed) > 3 && (wanted === -1 || (s.targetGear === -1 && wanted === 1)))) {
        out.gearRequest = wanted;
        this.sinceShift = 0;
        this.shiftTimer = smooth && s.targetGear > 0 && wanted > 0 ? 0 : single ? 0 : s.shiftTime + 0.12;
      }
    }

    if (s.coasting) {
      out.clutchEngagement = 0;
      return out;
    }
    if (kind === 'reducteur') {
      out.clutchEngagement = 0;
      return out;
    }
    if (this.shiftTimer > 0 || (s.isShifting && !smooth)) {
      out.clutchEngagement = 0;
      out.throttleCut = true;
      return out;
    }

    if (s.gear === 0 || kind === 'automatique' || kind === 'cvt') {
      out.clutchEngagement = 1; // le convertisseur glisse de lui-même
    } else {
      const byRpm = clamp((s.rpm - idle - 250) / Math.max(1000 * Math.min(k, 1.3), 450), 0, 1);
      const bySpeed = smoothstep(2.5, 7, Math.abs(s.speed));
      out.clutchEngagement = Math.max(byRpm, bySpeed);
      // freinage appuyé sur un rapport long : on débraye avant que les roues n'étouffent le moteur
      if (throttle < 0.1) out.clutchEngagement *= smoothstep(idle * 0.98, idle * 1.3, s.rpm);
      // après un changement de rapport, moteur et boîte ne tournent pas à la même vitesse
      const gap = s.syncRpm === undefined || Math.abs(s.speed) < 3 ? 0 : s.rpm - s.syncRpm;
      if (this.sinceShift < 1.2 && gap < -250 && throttle < 0.5) {
        // rétrogradage : coup d'accélérateur pour amener le moteur au régime de la boîte avant d'embrayer
        out.clutchEngagement = smooth ? 0.35 : 0;
        out.blip = clamp(-gap / 1500, 0.15, 0.7);
      } else if (gap > 250 && throttle < 0.2) out.clutchEngagement = Math.min(out.clutchEngagement, 0.12); // pied levé ou au frein : laisser retomber le régime, sinon le volant moteur pousserait la voiture
    }
    return out;
  }
}
