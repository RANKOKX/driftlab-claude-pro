import type { Auth, User } from 'firebase/auth';
import type { DocumentReference, Firestore } from 'firebase/firestore/lite';
import type { Memory } from './store';
import { CloudError, type Vault } from './vault';

/** Ce que Firebase donne pour relier un site à un projet. Ces valeurs ne sont pas secrètes : ce sont les règles de la base qui protègent les données. */
export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}
const FIELDS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'] as const;

/** Lit le bloc « firebaseConfig » tel que la console le donne : seul, en JSON, ou avec tout le code autour. Il est lu, jamais exécuté. */
export function readConfig(text: string): FirebaseConfig | null {
  const c: Partial<Record<(typeof FIELDS)[number], string>> = {};
  for (const k of FIELDS) {
    const m = new RegExp(`\\b${k}["']?\\s*:\\s*["'\`]([^"'\`\\s]+)["'\`]`).exec(text);
    if (m) c[k] = m[1];
  }
  const ok = /^[\w-]{20,}$/.test(c.apiKey ?? '') && /^[\w-]+(\.[\w-]+)+$/.test(c.authDomain ?? '') && /^[a-z0-9-]{4,}$/.test(c.projectId ?? '');
  return ok ? (c as FirebaseConfig) : null;
}

/** Collection de la base : une fiche par joueur, au nom de son identifiant Firebase (voir firestore.rules). */
const PLAYERS = 'joueurs';
const APP = 'driftlab';
/** Une fiche Firestore ne dépasse pas 1 Mio. */
const ROOM = 900_000;

const load = () => Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore/lite')]);
interface Kit {
  auth: typeof import('firebase/auth');
  store: typeof import('firebase/firestore/lite');
  session: Auth;
  base: Firestore;
}
const first = (u: User): string => (u.displayName ?? '').trim().split(/\s+/)[0];
const here = (): string => (typeof location === 'undefined' ? 'l’adresse du jeu' : location.hostname);

/** Traduit une panne de Firebase en une phrase qui dit quoi faire. */
export function explain(e: unknown): CloudError {
  if (e instanceof CloudError) return e;
  const { code = '', message = '' } = (e ?? {}) as { code?: string; message?: string };
  const c = code.replace(/^(auth|firestore)\//, '');
  const text = /popup-blocked/.test(c)
    ? 'Le navigateur a bloqué la fenêtre de Google : autorise-la, puis réessaie.'
    : /popup-closed|cancelled-popup|user-cancelled/.test(c)
      ? 'Connexion annulée.'
      : /unauthorized-domain/.test(c)
        ? `Firebase ne connaît pas encore cette adresse : ajoute ${here()} dans Authentication → Paramètres → Domaines autorisés.`
        : /operation-not-allowed|configuration-not-found/.test(c)
          ? 'La connexion Google n’est pas activée dans Firebase : Authentication → Mode de connexion → Google.'
          : /api-key|invalid-app|app-not-authorized/.test(c)
            ? 'La configuration Firebase ne marche pas : recopie le bloc firebaseConfig en entier.'
            : /not-found/.test(c) || (/permission-denied/.test(c) && /has not been used|disabled/i.test(message))
              ? 'Connecté, mais la base du jeu n’existe pas encore : crée-la dans Firebase → Firestore.'
              : /permission-denied/.test(c)
                ? 'Connecté, mais Firebase refuse l’enregistrement : colle les règles du jeu dans Firestore → Règles, puis publie-les.'
                : /resource-exhausted/.test(c)
                  ? 'La limite gratuite de Firebase est atteinte pour aujourd’hui. Les voitures restent enregistrées sur cet appareil.'
                  : /network|unavailable|deadline|internal-error/.test(c) || e instanceof TypeError
                    ? 'Pas de réponse de Google. Vérifie la connexion internet, ou un bloqueur de publicité.'
                    : `Firebase a répondu une erreur${c ? ` (${c})` : ''}. Les voitures restent enregistrées sur cet appareil.`;
  return new CloudError(text);
}

/** Connexion Google par Firebase, et mémoire du joueur dans la base Firestore du jeu. La session reste ouverte d'une visite à l'autre. */
export class FirebaseVault implements Vault {
  readonly kind = 'firebase';
  private kit: Kit | null = null;
  private starting: Promise<Kit> | null = null;

  constructor(private readonly config: FirebaseConfig) {}

  private start(): Promise<Kit> {
    this.starting ??= (async () => {
      const [app, auth, store] = await load();
      const old = app.getApps().find((a) => a.name === APP);
      if (old) await app.deleteApp(old); // configuration changée en cours de partie
      const a = app.initializeApp(this.config, APP);
      const session = auth.getAuth(a);
      session.languageCode = 'fr';
      return (this.kit = { auth, store, session, base: store.getFirestore(a) });
    })().catch((e: unknown) => {
      this.starting = null;
      throw explain(e);
    });
    return this.starting;
  }

  get opened(): boolean {
    return this.alive();
  }
  alive(): boolean {
    return !!this.kit?.session.currentUser;
  }
  warm(): void {
    this.start().catch(() => undefined);
  }

  async resume(): Promise<string | null> {
    const { session } = await this.start();
    await session.authStateReady();
    return session.currentUser ? first(session.currentUser) : null;
  }

  async open(): Promise<string> {
    const { auth, session } = this.kit ?? (await this.start());
    try {
      const google = new auth.GoogleAuthProvider();
      google.setCustomParameters({ prompt: 'select_account' });
      return first((await auth.signInWithPopup(session, google)).user);
    } catch (e) {
      throw explain(e);
    }
  }

  async close(): Promise<void> {
    const { auth, session } = await this.start();
    await auth.signOut(session);
  }

  /** Demande en plus l'accès au dossier du jeu sur le Drive : Google rend un laissez-passer d'une heure. */
  async driveToken(): Promise<string> {
    const { auth, session } = this.kit ?? (await this.start());
    if (!session.currentUser) throw new CloudError('Connecte-toi d’abord avec Google.');
    try {
      const google = new auth.GoogleAuthProvider();
      google.addScope('https://www.googleapis.com/auth/drive.appdata');
      if (session.currentUser.email) google.setCustomParameters({ login_hint: session.currentUser.email });
      const token = auth.GoogleAuthProvider.credentialFromResult(await auth.reauthenticateWithPopup(session.currentUser, google))?.accessToken;
      if (!token) throw new CloudError('Google n’a pas donné l’accès au Drive. Réessaie.');
      return token;
    } catch (e) {
      throw explain(e);
    }
  }

  private mine(kit: Kit): DocumentReference {
    const uid = kit.session.currentUser?.uid;
    if (!uid) throw new CloudError('La connexion a expiré : clique pour la reprendre.');
    return kit.store.doc(kit.base, PLAYERS, uid);
  }

  async pull(): Promise<unknown> {
    const kit = await this.start();
    try {
      const text = (await kit.store.getDoc(this.mine(kit))).data()?.memoire as unknown;
      if (typeof text !== 'string') return null;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null; // fiche abîmée : celle de l'appareil la remplace
      }
    } catch (e) {
      throw explain(e);
    }
  }

  async push(m: Memory): Promise<void> {
    const kit = await this.start();
    try {
      await kit.store.setDoc(this.mine(kit), { v: 1, memoire: JSON.stringify(m), maj: kit.store.serverTimestamp() });
    } catch (e) {
      throw explain(e);
    }
  }

  /** Trop lourd pour une fiche : les photos des voitures les plus anciennes partent d'abord, jamais les voitures. */
  fit(m: Memory): Memory {
    let size = JSON.stringify(m).length;
    if (size <= ROOM) return m;
    const cars = m.cars.map((c) => ({ ...c }));
    for (let i = cars.length - 1; i >= 0 && size > ROOM; i--) {
      size -= cars[i].photo.length;
      cars[i].photo = '';
    }
    return { ...m, cars };
  }
}
