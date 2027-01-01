import './multi.css';
import type { Mate, Party } from '../net/party';

/** Ce que l'onglet lit de la connexion Google du jeu. */
export interface Login {
  readonly state: string;
  connect: () => unknown;
}
export interface MultiLink {
  party: Party;
  login: Login;
  /** Pose la voiture du joueur à côté de celle d'un autre. */
  near: (m: Mate) => void;
  /** Circulation pendant la partie : aucune, ou chacun la sienne. */
  traffic: { on: () => boolean; set: (on: boolean) => void };
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
};
const button = (text: string, act: () => void, cls = ''): HTMLButtonElement => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', act);
  return b;
};
/** 482913 → 482 913 : se lit et se dicte mieux. */
export const spaced = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`;
export const digits = (text: string): string => text.replace(/\D/g, '').slice(0, 6);

/** Section « Multijoueur » des réglages : créer et héberger un salon, en rejoindre un avec son code, et voir qui y est. */
export class MultiPanel {
  readonly el = el('div', 'm-panel');
  private readonly code = el('input');
  private readonly go = button('Rejoindre', () => void this.join());
  private key = '';

  constructor(private readonly o: MultiLink) {
    const { code, go } = this;
    Object.assign(code, { type: 'text', inputMode: 'numeric', autocomplete: 'off', placeholder: '123 456', maxLength: 7 });
    code.setAttribute('aria-label', 'Code du salon, six chiffres');
    code.addEventListener('input', () => {
      const d = digits(code.value);
      code.value = d.length > 3 ? spaced(d) : d;
      go.disabled = d.length < 6;
    });
    // les chiffres sont pour le code, pas pour la voiture
    for (const t of ['keydown', 'keyup'] as const)
      code.addEventListener(t, (e) => {
        if (e.key === 'Escape') return;
        e.stopPropagation();
        if (t === 'keydown' && e.key === 'Enter' && !go.disabled) void this.join();
      });
    go.disabled = true;
    this.render();
  }
  private join(): Promise<void> {
    return this.o.party.join(digits(this.code.value));
  }

  /** À rappeler quand quelque chose a changé. Ne refait que ce qui n'est plus vrai. */
  render(): void {
    const { party, login, traffic } = this.o;
    const { room } = party;
    const state = party.busy ? `attente ${party.status}` : room ? `salon ${room.code} ${room.hosting} ${traffic.on()}` : login.state === 'connecte' ? 'libre' : `compte ${login.state}`;
    const key = `${state}|${party.trouble}`;
    if (key !== this.key) {
      this.key = key;
      const out: HTMLElement[] = [];
      if (party.trouble) out.push(el('p', 'm-trouble', party.trouble));
      if (party.busy) out.push(el('p', 'hint', party.status || 'Un instant…'));
      else if (room) {
        out.push(el('p', 'hint', room.hosting ? 'Donne ce code à ton ami. C’est ton jeu qui héberge la partie : garde-le ouvert. Si le navigateur demande l’accès au réseau local, accepte.' : 'Tu joues dans le salon d’un ami.'));
        const copy = button('Copier', () => void navigator.clipboard?.writeText(room.code).then(() => (copy.textContent = 'Copié')));
        out.push(el('div', 'm-code', el('output', '', spaced(room.code)), copy), this.list);
        const row = el('div', 'row', el('span', '', 'Circulation'));
        const pick = el('div', 'choice');
        for (const [on, text] of [[false, 'Aucune'], [true, 'Chacun la sienne']] as const) {
          const b = button(text, () => (traffic.set(on), this.render()));
          b.setAttribute('aria-pressed', String(traffic.on() === on));
          pick.append(b);
        }
        row.append(pick);
        out.push(row, button(room.hosting ? 'Fermer le salon' : 'Quitter le salon', () => party.leave(), 'm-leave'));
      } else if (login.state === 'connecte') {
        const make = el('div', 'row', el('span', '', 'Inviter un ami'));
        make.append(button('Créer et héberger', () => void party.host(), 'm-main'));
        const join = el('div', 'row', el('span', '', 'Rejoindre un ami'));
        join.append(el('div', 'm-join', this.code, this.go));
        out.push(make, join, el('p', 'hint', 'Celui qui crée le salon reçoit un code à six chiffres et héberge la partie. L’autre, connecté avec son propre compte Google, entre ce code. Quatre joueurs au plus.'));
      } else {
        const wait = login.state === 'connexion';
        const b = button(wait ? 'Connexion en cours…' : 'Se connecter avec Google', () => void login.connect());
        b.disabled = wait || login.state === 'sans-id';
        out.push(el('p', 'hint', login.state === 'sans-id' ? 'Le multijoueur a besoin de la connexion Google, qui n’est pas encore activée sur ce site (voir Sauvegarde, plus bas).' : 'Pour jouer avec un ami, connectez-vous tous les deux avec Google.'), b);
      }
      this.el.replaceChildren(...out);
    }
    if (room) this.names(room.slot, room.hosting);
  }

  private readonly list = el('ul', 'm-list');
  private shown = '';
  private names(me: number, hosting: boolean): void {
    const { party } = this.o;
    const own = party.room!.players.get(me);
    const mates = party.mates;
    const say = (m: Mate): string => {
      const ping = Number.isFinite(m.ping) ? ` · ${Math.round(m.ping)} ms` : '';
      if (!m.double) return `sa voiture se prépare…${ping}`;
      return (m.double.pose && !m.double.here ? 'au garage' : 'sur la route') + ping;
    };
    const rows = [{ name: `${own?.name ?? 'Toi'} (toi)`, text: hosting ? 'hôte' : '', m: null as Mate | null }, ...mates.map((m) => ({ name: m.name, text: `${m.slot === 0 ? 'hôte · ' : ''}${say(m)}`, m }))];
    const key = JSON.stringify(rows.map((r) => [r.name, r.text, !!r.m?.double?.here]));
    if (key === this.shown && this.list.childElementCount) return;
    this.shown = key;
    this.list.replaceChildren(
      ...rows.map(({ name, text, m }) => {
        const li = el('li', '', el('span', '', name), el('small', '', text));
        if (m?.double?.here) li.append(button('Aller à côté', () => this.o.near(m)));
        return li;
      }),
      ...(mates.length ? [] : [el('li', '', el('small', '', 'En attente d’un ami…'))]),
    );
  }
}
