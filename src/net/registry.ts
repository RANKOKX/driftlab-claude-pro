import type { Account } from './account';

type Value = { stringValue: string } | { integerValue: string } | { timestampValue: string };
/** Fiche du registre : du texte, des nombres entiers, des dates. */
export type Sheet = Record<string, string | number | Date>;

/** Refus du registre, avec de quoi savoir quoi dire au joueur. */
export class Refusal extends Error {
  constructor(readonly why: 'regles' | 'pris' | 'reseau', text: string) {
    super(text);
  }
}
const pack = (s: Sheet): Record<string, Value> => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(Math.round(v)) } : v instanceof Date ? { timestampValue: v.toISOString() } : { stringValue: v }]));
const unpack = (f: Record<string, Partial<{ stringValue: string; integerValue: string; timestampValue: string }>> = {}): Record<string, string> => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.stringValue ?? v.integerValue ?? v.timestampValue ?? '']));

/**
 * Registre des salons, dans la base Firestore du site. Il ne sert qu'à se trouver : le code, le nom de l'hôte, et les deux messages par lesquels deux
 * navigateurs apprennent à se parler directement. Ensuite, plus rien n'y passe. Mêmes adresses et mêmes en-têtes que le module officiel « lite ».
 */
export class Registry {
  constructor(private readonly account: Account, private readonly root = 'https://firestore.googleapis.com/v1') {}

  private get base(): string {
    return `projects/${this.account.project}/databases/(default)/documents`;
  }
  private pass = '';
  private async ask(verb: string, body: object, at = '', last = false): Promise<unknown> {
    let r: Response;
    try {
      // une page qui se ferme n'attend plus rien : le dernier jeton sert encore
      if (!last || !this.pass) this.pass = await this.account.token();
      r = await fetch(`${this.root}/${this.base}${at}:${verb}`, { method: 'POST', headers: { Authorization: `Bearer ${this.pass}`, 'Content-Type': 'text/plain' }, body: JSON.stringify(body), keepalive: last });
    } catch (err) {
      throw new Refusal('reseau', err instanceof Error && err.message.includes('expiré') ? err.message : 'Pas de réponse : vérifie la connexion à Internet.');
    }
    if (r.ok) return r.json();
    if (r.status === 409) throw new Refusal('pris', 'Ce code est déjà pris.');
    if (r.status === 403 || r.status === 401) throw new Refusal('regles', 'La base du jeu refuse : les règles Firestore des salons ne sont pas encore en place (voir « Multijoueur » dans le mode d’emploi).');
    throw new Refusal('reseau', `La base du jeu a répondu « erreur ${r.status} ».`);
  }

  /** @param fresh refuse si la fiche existe déjà. */
  async write(path: string, s: Sheet, fresh = false): Promise<void> {
    await this.ask('commit', { writes: [{ update: { name: `${this.base}/${path}`, fields: pack(s) }, ...(fresh ? { currentDocument: { exists: false } } : { updateMask: { fieldPaths: Object.keys(s) } }) }] });
  }
  /** @param last la page se ferme : la demande part quand même. */
  async remove(paths: readonly string[], last = false): Promise<void> {
    if (paths.length) await this.ask('commit', { writes: paths.map((p) => ({ delete: `${this.base}/${p}` })) }, '', last);
  }
  /** @returns la fiche, et depuis combien de temps elle n'a pas changé (ms), à l'heure de la base : celles des ordinateurs ne sont pas toujours justes. */
  async read(path: string): Promise<{ sheet: Record<string, string>; age: number } | null> {
    const r = (await this.ask('batchGet', { documents: [`${this.base}/${path}`] })) as { found?: { fields?: Record<string, object>; updateTime?: string }; readTime?: string }[];
    const hit = r.find((q) => q.found);
    if (!hit?.found) return null;
    const age = Date.parse(hit.readTime ?? '') - Date.parse(hit.found.updateTime ?? '');
    return { sheet: unpack(hit.found.fields as never), age: Number.isFinite(age) ? age : 0 };
  }
  /** Toutes les fiches rangées sous une autre. */
  async list(parent: string, name: string): Promise<{ id: string; sheet: Record<string, string> }[]> {
    const r = (await this.ask('runQuery', { structuredQuery: { from: [{ collectionId: name }], limit: 12 } }, `/${parent}`)) as { document?: { name: string; fields?: Record<string, object> } }[];
    return r.flatMap((q) => (q.document ? [{ id: q.document.name.split('/').pop()!, sheet: unpack(q.document.fields as never) }] : []));
  }
}
