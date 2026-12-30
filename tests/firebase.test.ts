import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { starter } from '../src/garage/config';
import { Cloud } from '../src/save/cloud';
import { FirebaseVault, readConfig } from '../src/save/firebase';
import { Store } from '../src/save/store';

/** Faux Firebase : même forme que le vrai, sans réseau ni compte. */
const fake = vi.hoisted(() => ({ user: null as null | { uid: string; displayName: string }, base: new Map<string, Record<string, unknown>>(), popup: '', refuse: '' }));
const fail = (code: string): never => {
  throw Object.assign(new Error(code), { code });
};
vi.mock('firebase/app', () => ({ getApps: () => [], initializeApp: () => ({}), deleteApp: async () => undefined }));
vi.mock('firebase/auth', () => {
  const session = { get currentUser() { return fake.user; }, languageCode: '', authStateReady: async () => undefined };
  class GoogleAuthProvider {
    setCustomParameters(): void {}
    addScope(): void {}
  }
  return {
    GoogleAuthProvider,
    getAuth: () => session,
    signInWithPopup: async () => (fake.popup ? fail(fake.popup) : { user: (fake.user = { uid: 'u1', displayName: 'Gabriel Test' }) }),
    signOut: async () => void (fake.user = null),
  };
});
vi.mock('firebase/firestore/lite', () => ({
  getFirestore: () => ({}),
  serverTimestamp: () => 'maintenant',
  doc: (_: unknown, ...path: string[]) => path.join('/'),
  getDoc: async (d: string) => (fake.refuse ? fail(fake.refuse) : { data: () => fake.base.get(d) }),
  setDoc: async (d: string, v: Record<string, unknown>) => void fake.base.set(d, v),
}));

const BLOCK = `import { initializeApp } from "firebase/app";
const firebaseConfig = {
  apiKey: "AIzaSyFAUX-cle-pour-les-tests-0000000",
  authDomain: "driftlab-test.firebaseapp.com",
  projectId: "driftlab-test",
  storageBucket: "driftlab-test.firebasestorage.app",
  messagingSenderId: "123456789",
  appId: "1:123456789:web:abc"
};
const app = initializeApp(firebaseConfig);`;
let disk: Map<string, string>;
beforeEach(() => {
  disk = new Map();
  Object.assign(fake, { user: null, base: new Map(), popup: '', refuse: '' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) });
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.stubGlobal('fetch', async () => new Response(BLOCK));
});
afterAll(() => vi.unstubAllGlobals());
const player = async () => {
  const store = new Store();
  const cloud = new Cloud(store, '');
  await cloud.init();
  return { store, cloud };
};

describe('connexion Google par Firebase (simulé)', () => {
  it('lit le bloc collé tel quel, et refuse un bloc incomplet', () => {
    expect(readConfig(BLOCK)?.projectId).toBe('driftlab-test');
    expect(readConfig(JSON.stringify(readConfig(BLOCK)))).toEqual(readConfig(BLOCK));
    for (const x of ['', 'bonjour', 'const firebaseConfig = { apiKey: "" };']) expect(readConfig(x)).toBeNull();
  });

  it('enregistre dans la fiche du joueur, et un autre appareil retrouve ses voitures', async () => {
    const one = await player();
    expect([one.cloud.state, one.cloud.kind]).toEqual(['deconnecte', 'firebase']);
    one.store.put({ ...starter('sup-frelon', 'a'), name: 'Rêve' });
    await one.cloud.connect();
    expect([one.cloud.state, one.cloud.name]).toEqual(['connecte', 'Gabriel']);
    expect([...fake.base.keys()]).toEqual(['joueurs/u1']);
    expect(Object.keys(fake.base.get('joueurs/u1')!).sort()).toEqual(['maj', 'memoire', 'v']);
    disk.clear();
    const two = await player();
    await two.cloud.connect();
    expect(two.store.data.cars.map((c) => c.config.name)).toEqual(['Rêve']);
    // la session reste ouverte : au passage suivant, rien à cliquer
    expect((await player()).cloud.state).toBe('connecte');
  });

  it('dit quoi faire quand un réglage manque', async () => {
    const { cloud } = await player();
    fake.popup = 'auth/unauthorized-domain';
    await cloud.connect();
    expect(cloud.message).toMatch(/Domaines autorisés/);
    fake.popup = '';
    fake.refuse = 'permission-denied';
    await cloud.connect();
    expect([cloud.state, cloud.message]).toEqual(['erreur', expect.stringMatching(/Règles/)]);
    fake.refuse = '';
    await cloud.connect();
    expect(cloud.state).toBe('connecte');
  });

  it('allège les photos avant de dépasser la taille d’une fiche', async () => {
    const store = new Store();
    for (let i = 0; i < 50; i++) store.put(starter('sup-frelon', `v${i}`), `data:image/jpeg;base64,${'A'.repeat(30_000)}`);
    const out = new FirebaseVault(readConfig(BLOCK)!).fit(store.data);
    expect(JSON.stringify(out).length).toBeLessThan(1_000_000);
    expect(out.cars).toHaveLength(50);
    expect(out.cars[0].photo).not.toBe('');
  });
});
