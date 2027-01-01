/** Panne rattrapée en cours de jeu : où, quoi, et combien de fois. */
export interface Fault {
  where: string;
  text: string;
  stack: string;
  count: number;
}

const MARK = 'driftlab-etape';

/**
 * Filet de sécurité. Une étape du jeu qui échoue ne doit pas arrêter toutes les autres : elle est notée, l'image suivante part quand même, et le joueur
 * peut copier le message exact. Une étape délicate pendant laquelle la page se fige ou se ferme est reconnue au lancement suivant, et faite autrement.
 */
export class Faults {
  readonly list: Fault[] = [];
  /** Une panne nouvelle vient d'être notée. */
  onNew: ((f: Fault) => void) | null = null;
  /** Étapes qui ont figé ou fermé la page la dernière fois. */
  private readonly risky = new Set<string>();
  private readonly off = new Set<string>();
  private marks = 0;
  private since = 0;
  /** La page s'arrête d'elle-même sur une panne : l'étape reste notée. */
  private stuck = false;

  constructor() {
    // fermée ou rechargée normalement, même en pleine étape : rien à signaler. Une page figée ou tuée, elle, ne prévient pas
    if (typeof window !== 'undefined') window.addEventListener('pagehide', () => !this.stuck && this.clear());
    try {
      const last = JSON.parse(localStorage.getItem(MARK) ?? 'null') as { step: string; at: number } | null;
      localStorage.removeItem(MARK);
      // une page fermée exprès pendant une étape d'une seconde est rare ; passé un jour, on redonne sa chance à l'étape
      if (last && Date.now() - last.at < 864e5) {
        this.risky.add(last.step);
        this.list.push({ where: last.step, text: 'la page s’est figée ou fermée pendant cette étape', stack: '', count: 1 });
      }
    } catch {
      // navigation privée : rien n'est retenu d'une fois sur l'autre
    }
  }

  /** Exécute une étape ; si elle échoue, le jeu continue. Après cinq échecs de suite, elle n'est plus tentée avant `retry`. @returns vrai si elle a réussi. */
  run(where: string, step: () => void): boolean {
    if (this.off.has(where)) return false;
    try {
      step();
      return true;
    } catch (err) {
      const f = this.note(where, err);
      if (f.count % 5 === 0) this.off.add(where);
      return false;
    }
  }

  /** Redonne sa chance à une étape coupée : on vient de changer de vue, de voiture ou de qualité. */
  retry(): void {
    this.off.clear();
  }

  note(where: string, err: unknown): Fault {
    const e = err instanceof Error ? err : new Error(String(err));
    const text = `${e.name} : ${e.message}`;
    let f = this.list.find((q) => q.where === where && q.text === text);
    if (!f) {
      f = { where, text, stack: (e.stack ?? '').split('\n').slice(0, 8).join('\n'), count: 0 };
      if (this.list.length < 20) this.list.push(f);
      console.error(`[${where}]`, err);
      this.onNew?.(f);
    }
    f.count++;
    return f;
  }

  /** Une étape délicate commence. Si la page ne va pas au bout des deux secondes qui suivent, le prochain lancement le saura. */
  enter(step: string): void {
    this.marks = 12;
    this.since = performance.now();
    try {
      localStorage.setItem(MARK, JSON.stringify({ step, at: Date.now() }));
    } catch {
      // tant pis
    }
  }

  /** La page va s'arrêter : ce qui se passait est retenu pour le lancement suivant, sauf si une étape délicate l'est déjà. */
  keep(step: string): void {
    if (!this.marks) this.enter(step);
    this.stuck = true;
  }

  /** À chaque image terminée : deux secondes et une douzaine d'images plus tard, l'étape délicate est passée. */
  alive(): void {
    if (!this.marks || this.stuck) return;
    if (this.marks > 1) this.marks--;
    else if (performance.now() - this.since > 2000) this.clear();
  }

  clear(): void {
    this.marks = 0;
    try {
      localStorage.removeItem(MARK);
    } catch {
      // tant pis
    }
  }

  /** Cette étape a-t-elle figé ou fermé la page la dernière fois ? */
  careful(step: string): boolean {
    return this.risky.has(step);
  }

  get report(): string {
    return this.list.map((f) => `${f.where} (${f.count} fois) : ${f.text}${f.stack ? `\n${f.stack}` : ''}`).join('\n\n');
  }
}

/** Le filet du jeu, commun à tous ses modules. */
export const faults = new Faults();
