/** Compte Google du joueur, tel que Firebase le connaît : de quoi prouver qui l'on est au registre des salons. */
export interface Account {
  uid: string;
  name: string;
  /** Projet Firebase du site. */
  project: string;
  /** Jeton d'identité du moment ; renouvelé quand il arrive à sa fin. */
  token: () => Promise<string>;
}
interface User {
  uid: string;
  displayName?: string | null;
  getIdToken: () => Promise<string>;
}
/** Compte enregistré par Firebase dans le navigateur, et ses jetons. */
interface Kept {
  uid: string;
  displayName?: string;
  apiKey: string;
  stsTokenManager: { accessToken: string; refreshToken: string; expirationTime: number };
}

/** Ce que dit un jeton, sans le vérifier : Google s'en charge de son côté. */
export function readToken(jwt: string): { uid: string; name: string; project: string; until: number } | null {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(part), (c) => c.charCodeAt(0));
    const q = JSON.parse(new TextDecoder().decode(bytes)) as { sub?: string; name?: string; aud?: string; exp?: number };
    return q.sub && q.aud ? { uid: q.sub, name: q.name ?? '', project: q.aud, until: (q.exp ?? 0) * 1000 } : null;
  } catch {
    return null;
  }
}

/** L'utilisateur de Firebase, où que le module de sauvegarde le range. */
function userIn(root: object): User | null {
  const seen = new Set<object>();
  let line: object[] = [root];
  for (let deep = 0; deep < 5 && line.length && seen.size < 600; deep++) {
    const next: object[] = [];
    for (const o of line) {
      if (seen.has(o) || o instanceof Node || o === window) continue;
      seen.add(o);
      const u = o as Partial<User>;
      if (typeof u.getIdToken === 'function' && typeof u.uid === 'string') return u as User;
      for (const k of Object.getOwnPropertyNames(o)) {
        try {
          const q = (o as Record<string, unknown>)[k];
          if (typeof q === 'object' && q !== null) next.push(q);
        } catch {
          // un accès refusé ne dit rien du reste
        }
      }
    }
    line = next;
  }
  return null;
}

/** Ce que Firebase a gardé dans le navigateur : la même connexion, lue directement. */
async function kept(): Promise<Kept | null> {
  const good = (q: unknown): Kept | null => {
    const u = (typeof q === 'string' ? (JSON.parse(q) as unknown) : q) as Partial<Kept> | null;
    return u?.uid && u.apiKey && u.stsTokenManager?.refreshToken ? (u as Kept) : null;
  };
  for (const box of [localStorage, sessionStorage])
    for (const k of Object.keys(box))
      if (k.startsWith('firebase:authUser:')) {
        const u = good(box.getItem(k));
        if (u) return u;
      }
  const list = (await indexedDB.databases?.()) ?? [{ name: 'firebaseLocalStorageDb' }];
  if (!list.some((d) => d.name === 'firebaseLocalStorageDb')) return null;
  return new Promise((ok) => {
    const ask = indexedDB.open('firebaseLocalStorageDb');
    ask.onerror = () => ok(null);
    ask.onsuccess = () => {
      const db = ask.result;
      try {
        const all = db.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAll();
        all.onerror = () => (db.close(), ok(null));
        all.onsuccess = () => {
          db.close();
          const row = (all.result as { fbase_key?: string; value?: unknown }[]).find((r) => r.fbase_key?.startsWith('firebase:authUser:'));
          ok(row ? good(row.value) : null);
        };
      } catch {
        db.close();
        ok(null);
      }
    };
  });
}

/** @param cloud module de sauvegarde du jeu. @returns `null` si personne n'est connecté avec Google par Firebase. */
export async function accountOf(cloud: object): Promise<Account | null> {
  const user = userIn(cloud);
  if (user) {
    const jwt = await user.getIdToken();
    const who = readToken(jwt);
    return who && { uid: user.uid, name: user.displayName ?? who.name, project: who.project, token: () => user.getIdToken() };
  }
  const u = await kept().catch(() => null);
  if (!u) return null;
  let { accessToken, refreshToken, expirationTime } = u.stsTokenManager;
  const token = async (): Promise<string> => {
    if (Date.now() < expirationTime - 60_000) return accessToken;
    const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${u.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }) });
    if (!r.ok) throw new Error('La connexion Google a expiré : reconnecte-toi.');
    const q = (await r.json()) as { id_token: string; refresh_token: string; expires_in: string };
    accessToken = q.id_token;
    refreshToken = q.refresh_token;
    expirationTime = Date.now() + 1000 * Number(q.expires_in);
    return accessToken;
  };
  const who = readToken(await token());
  return who && { uid: u.uid, name: u.displayName ?? who.name, project: who.project, token };
}
