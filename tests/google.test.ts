import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { starter } from '../src/garage/config';
import { Cloud } from '../src/save/cloud';
import { validId } from '../src/save/google';
import { Store } from '../src/save/store';

/**
 * Faux Google : le vrai demande un compte et une fenêtre. On vérifie donc que le jeu parle au Drive exactement comme sa documentation le
 * décrit (dossier d'application, création puis mise à jour du même fichier) et qu'il réagit bien aux refus.
 */
const ID = '1234-abc.apps.googleusercontent.com';
const SCOPE = 'openid profile https://www.googleapis.com/auth/drive.appdata';
let disk: Map<string, string>;
let drive: { file: string | null; log: string[]; refuse: number };
let answer: Record<string, unknown>;
const json = (o: unknown, status = 200): Response => new Response(JSON.stringify(o), { status });

beforeEach(() => {
  disk = new Map();
  drive = { file: null, log: [], refuse: 0 };
  answer = { access_token: 'jeton', expires_in: 3600, scope: SCOPE };
  vi.stubGlobal('localStorage', { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) });
  vi.stubGlobal('window', { setTimeout, clearTimeout, google: { accounts: { oauth2: { revoke: () => undefined, initTokenClient: (o: { client_id: string; scope: string; callback: (t: unknown) => void }) => ({ requestAccessToken: () => (expect(o.client_id).toBe(ID), expect(o.scope).toBe(SCOPE), o.callback(answer)) }) } } } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const u = new URL(url, 'https://jeu.test/');
    if (u.pathname === '/firebase-config.js') return new Response('const firebaseConfig = { apiKey: "" };');
    if (u.pathname === '/google.json') return json({ clientId: ID });
    if (drive.refuse) return json({}, drive.refuse);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jeton');
    drive.log.push(`${init.method ?? 'GET'} ${u.pathname}`);
    if (u.pathname.endsWith('/userinfo')) return json({ given_name: 'Gabriel' });
    if (u.pathname === '/drive/v3/files') {
      expect(u.searchParams.get('spaces')).toBe('appDataFolder');
      return json({ files: drive.file === null ? [] : [{ id: 'f1' }] });
    }
    if (u.pathname === '/drive/v3/files/f1') return new Response(drive.file);
    if (u.pathname === '/upload/drive/v3/files') {
      const [, meta, body] = String(init.body).split('--driftlab-lot');
      expect(meta).toContain('"parents":["appDataFolder"]');
      drive.file = body.split('\r\n\r\n')[1].trim();
      return json({ id: 'f1' });
    }
    if (u.pathname === '/upload/drive/v3/files/f1' && init.method === 'PATCH') {
      drive.file = String(init.body);
      return json({});
    }
    throw new Error(`adresse inattendue : ${url}`);
  });
});
afterAll(() => vi.unstubAllGlobals());

const player = async (): Promise<{ store: Store; g: Cloud }> => {
  const store = new Store();
  const g = new Cloud(store, '');
  await g.init();
  return { store, g };
};

describe('connexion Google et Drive (simulés)', () => {
  it('crée le fichier du jeu, puis le met à jour', async () => {
    const { store, g } = await player();
    expect(g.state).toBe('deconnecte');
    store.put({ ...starter('sup-frelon', 'a'), name: 'Rêve' });
    await g.connect();
    expect([g.state, g.name]).toEqual(['connecte', 'Gabriel']);
    expect(JSON.parse(drive.file!).cars[0].config.name).toBe('Rêve');
    store.put({ ...starter('suv-alpage', 'b'), name: 'Famille' });
    await g.sync();
    expect(JSON.parse(drive.file!).cars).toHaveLength(2);
    expect(drive.log.filter((l) => l === 'POST /upload/drive/v3/files')).toHaveLength(1);
    expect(drive.log.filter((l) => l.startsWith('PATCH'))).toHaveLength(1);
  });

  it('un autre appareil retrouve les voitures et y ajoute les siennes', async () => {
    const one = await player();
    one.store.put({ ...starter('sup-frelon', 'a'), name: 'Rêve' });
    one.store.use('a');
    one.store.park({ id: 'ici', name: 'Dernier endroit', x: 40, y: 1, z: -290, yaw: 0 });
    await one.g.connect();
    disk.clear(); // téléphone tout neuf
    const two = await player();
    two.store.put({ ...starter('cit-cube', 'c'), name: 'Cube' });
    await two.g.connect();
    expect(two.store.data.cars.map((c) => c.config.name).sort()).toEqual(['Cube', 'Rêve']);
    expect(two.store.current.name).toBe('Rêve');
    expect(two.store.data.spot?.x).toBe(40);
    expect(JSON.parse(drive.file!).cars).toHaveLength(2);
  });

  it('fenêtre fermée, case non cochée, connexion expirée : un message clair, et les voitures restent sur l’appareil', async () => {
    const { store, g } = await player();
    store.put(starter('sup-frelon', 'a'));
    answer = { error: 'access_denied' };
    await g.connect();
    expect([g.state, g.message]).toEqual(['erreur', 'Connexion annulée.']);
    answer = { access_token: 'jeton', scope: 'openid profile' };
    await g.connect();
    expect(g.message).toMatch(/cochant/);
    answer = { access_token: 'jeton', expires_in: 3600, scope: SCOPE };
    drive.refuse = 401;
    await g.connect();
    expect(g.message).toMatch(/expiré/);
    expect(store.data.cars).toHaveLength(1);
  });

  it('n’accepte qu’un vrai identifiant de client', () => {
    expect(validId(ID)).toBe(true);
    for (const x of ['', 'abc', `${ID}.fr`, 'https://apps.googleusercontent.com', `<b>${ID}`]) expect(validId(x)).toBe(false);
  });
});
