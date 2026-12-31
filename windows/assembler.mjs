/*
 * Fabrique DriftLab.exe : le lanceur (lanceur.exe) suivi du jeu (dist/) en archive zip. Un seul fichier à télécharger, sans installation.
 *
 *   node windows/assembler.mjs            fabrique d'abord le jeu, puis le programme
 *   node windows/assembler.mjs --direct   reprend le dossier dist/ tel qu'il est
 *
 * Aucune dépendance : il ne faut que Node.js.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const dist = join(root, 'dist');

function stop(text) {
  console.error(`\n${text}\n`);
  process.exit(1);
}

if (!process.argv.includes('--direct')) {
  console.log('Fabrication du jeu…');
  // vite seul : une remarque de TypeScript n'a pas à empêcher de jouer
  const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(vite)) stop('Les outils du projet ne sont pas installés. Lance d’abord « npm ci » dans le dossier du projet.');
  const r = spawnSync(process.execPath, [vite, 'build'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) stop('Le jeu n’a pas pu être fabriqué : lis le message juste au-dessus.');
}
if (!existsSync(join(dist, 'index.html'))) stop('Le dossier dist/ est vide : fabrique d’abord le jeu.');

const TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));

/** Archive zip des fichiers du jeu. */
function pack(files) {
  const body = [];
  const list = [];
  let at = 0;
  for (const file of files) {
    const name = Buffer.from(relative(dist, file).split(sep).join('/'), 'utf8');
    const raw = readFileSync(file);
    const small = deflateRawSync(raw, { level: 9 });
    const tight = small.length < raw.length * 0.97;
    const data = tight ? small : raw;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6); // noms en UTF-8
    h.writeUInt16LE(tight ? 8 : 0, 8);
    h.writeUInt16LE(0x5a21, 12); // date fixe : deux fabrications identiques donnent le même fichier
    h.writeUInt32LE(crc32(raw), 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(raw.length, 22);
    h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    h.copy(c, 6, 4, 30);
    c.writeUInt32LE(at, 42);
    body.push(h, name, data);
    list.push(c, name);
    at += 30 + name.length + data.length;
  }
  const size = list.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, ...list, end]);
}

const files = walk(dist).filter((f) => !f.endsWith('.map') && !/\.exe$/i.test(f));
const shell = process.env.DRIFTLAB_LANCEUR ?? join(here, 'lanceur.exe');
if (!existsSync(shell)) stop('windows/lanceur.exe est absent : reprends-le dans le zip.');
const out = join(here, 'pret');
mkdirSync(out, { recursive: true });
const to = join(out, process.env.DRIFTLAB_LANCEUR ? 'DriftLab' : 'DriftLab.exe');
writeFileSync(to, Buffer.concat([readFileSync(shell), pack(files)]), { mode: 0o755 });
console.log(`\nC’est prêt : ${to}\n${files.length} fichiers du jeu, ${(statSync(to).size / 1048576).toFixed(1)} Mo. Double-clique dessus pour jouer.`);
