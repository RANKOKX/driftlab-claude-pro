import { audit, type AuditItem } from '../sim/audit';
import { PhysicsWorld } from '../sim/world';
import type { CarSpec } from '../vehicles/types';

/** Contrôle technique : essaie une copie neuve de la voiture par petites tranches, pendant que le jeu tourne, et affiche chaque mesure à côté du réel. */
export class AuditPanel {
  open = false;
  private readonly el = document.createElement('aside');
  private readonly bar = document.createElement('i');
  private readonly state = document.createElement('p');
  private readonly body = document.createElement('div');
  private readonly groups = new Map<string, HTMLElement>();
  private run: Generator<number, void> | null = null;
  private worlds: PhysicsWorld[] = [];
  private ok = 0;
  private count = 0;

  constructor(private spec: CarSpec, private readonly canvas: HTMLCanvasElement) {
    this.el.id = 'audit';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Contrôle technique');
    const head = document.createElement('header');
    const h = Object.assign(document.createElement('h2'), { textContent: 'Contrôle technique' });
    const again = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Refaire les essais' });
    again.addEventListener('click', () => this.start());
    const close = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Fermer' });
    close.addEventListener('click', () => this.toggle(false));
    head.append(h, again, close);
    const intro = Object.assign(document.createElement('p'), {
      className: 'intro',
      textContent: 'Une voiture identique et neuve est essayée en ce moment avec les mêmes calculs que la tienne : démarrage, accélération, freinage, virage, crevaison, choc. Les résultats ne sont pas écrits d’avance, ils sortent des pièces.',
    });
    const track = Object.assign(document.createElement('div'), { className: 'track' });
    track.append(this.bar);
    this.el.append(head, intro, track, this.state, this.body);
    document.body.append(this.el);
  }

  /** Autre voiture : les mesures précédentes ne valent plus. */
  setSpec(spec: CarSpec): void {
    this.spec = spec;
    this.run = null;
    this.clear();
    this.body.replaceChildren();
    this.groups.clear();
    this.ok = this.count = 0;
    this.state.textContent = '';
    if (this.open) this.toggle(false);
  }

  toggle(on = !this.open): void {
    this.open = on;
    this.el.classList.toggle('on', on);
    if (on && !this.count && !this.run) this.start();
    if (!on) this.canvas.focus();
  }

  private start(): void {
    this.clear();
    this.body.replaceChildren();
    this.groups.clear();
    this.ok = this.count = 0;
    this.run = audit(
      this.spec,
      () => {
        const w = PhysicsWorld.fresh();
        this.worlds.push(w);
        return w;
      },
      (i) => this.add(i),
    );
  }

  private add(i: AuditItem): void {
    let g = this.groups.get(i.group);
    if (!g) {
      g = document.createElement('section');
      g.append(Object.assign(document.createElement('h3'), { textContent: i.group }));
      this.groups.set(i.group, g);
      this.body.append(g);
    }
    const row = document.createElement('div');
    row.className = i.ok ? 'item' : 'item off';
    const mark = Object.assign(document.createElement('span'), { className: 'mark', textContent: i.ok ? '✓' : '⚠' });
    mark.setAttribute('aria-label', i.ok ? 'conforme' : 'hors de la plage réelle');
    const left = document.createElement('div');
    left.append(Object.assign(document.createElement('b'), { textContent: i.label }), Object.assign(document.createElement('small'), { textContent: i.how }));
    const right = document.createElement('div');
    right.append(Object.assign(document.createElement('strong'), { textContent: i.value }), Object.assign(document.createElement('small'), { textContent: `En vrai : ${i.real}` }));
    row.append(mark, left, right);
    g.append(row);
    this.count++;
    if (i.ok) this.ok++;
  }

  /** Avance les essais pendant au plus `budget` millisecondes. */
  update(budget = 9): void {
    if (!this.run) return;
    const t0 = performance.now();
    let p = 0;
    while (performance.now() - t0 < budget) {
      const r = this.run.next();
      if (r.done) {
        this.run = null;
        p = 1;
        this.clear();
        break;
      }
      p = r.value;
    }
    this.bar.style.width = `${Math.round(p * 100)}%`;
    this.state.textContent = this.run ? `Essais en cours… ${this.count} mesures faites` : `${this.ok} mesures sur ${this.count} sont dans la plage des vraies voitures.`;
  }

  private clear(): void {
    for (const w of this.worlds) w.dispose();
    this.worlds = [];
  }
}
