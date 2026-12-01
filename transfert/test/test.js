'use strict';
/* Tests de bout en bout : lance le service sur un port libre avec un dossier
   temporaire, puis joue le parcours complet. Usage : npm test */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'transfert-test-'));
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const { hacher } = require('../lib/stockage');
Object.assign(process.env, {
  PORT, HOST: '127.0.0.1', DATA_DIR: dossier, ADMIN_USER: 'sebastien',
  ADMIN_HASH: hacher('mot-de-passe-de-test'), BASE_URL: BASE, MAX_GO: '0.05', MARGE_DISQUE_GO: '0',
});
const { serveur, stock } = require('../server');

let cookie = '';
const ORIG = { Origin: BASE };
const req = (chemin, opts = {}) => fetch(BASE + chemin, { redirect: 'manual', ...opts, headers: { ...(opts.headers || {}) } });
const api = (methode, chemin, corps, brut) => req(chemin, {
  method: methode,
  headers: { Cookie: cookie, ...ORIG, 'Content-Type': brut ? 'application/octet-stream' : 'application/json' },
  body: brut ? corps : corps && JSON.stringify(corps),
});
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function envoyer(fichiers, options = {}) {
  let r = await api('POST', '/api/envois', { titre: options.titre ?? 'Test', message: 'Bonjour <b>client</b>', jours: 7, motDePasse: options.mdp || '' });
  assert.strictEqual(r.status, 201);
  const { id } = await r.json();
  for (const f of fichiers) {
    r = await api('POST', `/api/envois/${id}/fichiers`, { nom: f.nom, taille: f.data.length });
    assert.strictEqual(r.status, 201, 'ajout fichier');
    const { id: fid } = await r.json();
    for (let pos = 0; pos < f.data.length; pos += 8 * 1024 * 1024) {
      r = await api('PUT', `/api/envois/${id}/fichiers/${fid}?decalage=${pos}`, f.data.subarray(pos, pos + 8 * 1024 * 1024), true);
      assert.strictEqual(r.status, 200, 'morceau');
    }
  }
  r = await api('POST', `/api/envois/${id}/finaliser`);
  assert.strictEqual(r.status, 200, 'finaliser');
  return { id, ...(await r.json()) };
}

const tests = [];
const test = (nom, fn) => tests.push([nom, fn]);

test('page de connexion sans session', async () => {
  const r = await req('/admin');
  assert.strictEqual(r.status, 200);
  assert.match(await r.text(), /Connexion/);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
});

test('connexion refusée puis acceptée', async () => {
  const corps = (mdp) => new URLSearchParams({ utilisateur: 'sebastien', motdepasse: mdp }).toString();
  let r = await req('/connexion', { method: 'POST', headers: { ...ORIG, 'Content-Type': 'application/x-www-form-urlencoded' }, body: corps('faux') });
  assert.strictEqual(r.status, 401);
  r = await req('/connexion', { method: 'POST', headers: { ...ORIG, 'Content-Type': 'application/x-www-form-urlencoded' }, body: corps('mot-de-passe-de-test') });
  assert.strictEqual(r.status, 303);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^et_session=/);
  assert.match(await (await req('/admin', { headers: { Cookie: cookie } })).text(), /Envoyer des/);
});

test('API protégée : sans session et depuis une autre origine', async () => {
  assert.strictEqual((await req('/api/envois')).status, 401);
  const r = await req('/api/envois', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://pirate.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.strictEqual(r.status, 403);
});

let principal, gros, petit;
test('envoi par morceaux, reprise après décalage erroné', async () => {
  gros = crypto.randomBytes(20 * 1024 * 1024 + 12345);
  petit = Buffer.from('contenu à accent é');
  let r = await api('POST', '/api/envois', { titre: 'Montage <final>', jours: 7 });
  const { id } = await r.json();
  r = await api('POST', `/api/envois/${id}/fichiers`, { nom: '../../etc/passwd vidéo.mp4', taille: gros.length });
  const { id: fid } = await r.json();
  const M = 8 * 1024 * 1024;
  const put = (dec, buf) => api('PUT', `/api/envois/${id}/fichiers/${fid}?decalage=${dec}`, buf, true);
  // Morceaux dans le désordre (envoi en parallèle) : le dernier, puis le premier
  r = await put(2 * M, gros.subarray(2 * M));
  assert.strictEqual(r.status, 200);
  r = await put(0, gros.subarray(0, M));
  assert.strictEqual((await r.json()).recu, M + (gros.length - 2 * M));
  // Morceau renvoyé après une coupure : ignoré sans erreur
  r = await put(0, gros.subarray(0, M));
  assert.strictEqual(r.status, 200);
  // Décalage non aligné ou taille inattendue : refusés
  assert.strictEqual((await put(12345, gros.subarray(0, 10))).status, 400);
  assert.strictEqual((await put(M, gros.subarray(0, 10))).status, 400);
  r = await put(M, gros.subarray(M, 2 * M));
  assert.strictEqual((await r.json()).recu, gros.length);
  // Finaliser avec un fichier incomplet est refusé
  r = await api('POST', `/api/envois/${id}/fichiers`, { nom: 'vidéo.mp4', taille: petit.length });
  const { id: fid2 } = await r.json();
  assert.strictEqual((await api('POST', `/api/envois/${id}/finaliser`)).status, 409);
  await api('PUT', `/api/envois/${id}/fichiers/${fid2}?decalage=0`, petit, true);
  r = await api('POST', `/api/envois/${id}/finaliser`);
  assert.strictEqual(r.status, 200);
  principal = { id, ...(await r.json()) };
  assert.strictEqual(principal.lien, `${BASE}/d/${id}`);
  const e = await stock.lire(id);
  assert.strictEqual(e.fichiers[0].name, 'etc/passwd vidéo.mp4', '« .. » retirés du chemin');
  assert.ok(fs.existsSync(path.join(dossier, 'envois', id, 'f', '0')));
});

test('page client : textes échappés, liste des fichiers', async () => {
  const t = await (await req(`/d/${principal.id}`)).text();
  assert.match(t, /Montage &lt;final&gt;/);
  assert.ok(!t.includes('<final>'));
  assert.match(t, /passwd vidéo\.mp4/);
  assert.match(t, /Tout télécharger/);
});

test('téléchargement complet et partiel', async () => {
  let r = await req(`/d/${principal.id}/f/0`);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /filename\*=UTF-8''passwd%20vid%C3%A9o\.mp4/);
  assert.strictEqual(sha(Buffer.from(await r.arrayBuffer())), sha(gros));
  r = await req(`/d/${principal.id}/f/0`, { headers: { Range: 'bytes=1000-1999' } });
  assert.strictEqual(r.status, 206);
  assert.deepStrictEqual(Buffer.from(await r.arrayBuffer()), gros.subarray(1000, 2000));
  r = await req(`/d/${principal.id}/f/0`, { headers: { Range: `bytes=${gros.length + 5}-` } });
  assert.strictEqual(r.status, 416);
  assert.strictEqual((await stock.lire(principal.id)).telechargements, 1, 'seul le téléchargement complet compte');
});

test('archive ZIP valide, taille annoncée exacte', async () => {
  const r = await req(`/d/${principal.id}/zip`);
  assert.strictEqual(r.status, 200);
  const zip = Buffer.from(await r.arrayBuffer());
  assert.strictEqual(zip.length, Number(r.headers.get('content-length')));
  const f = path.join(dossier, 'test.zip');
  fs.writeFileSync(f, zip);
  const verif = execFileSync('python3', ['-I', '-c', `
import zipfile,sys,hashlib
z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
print("|".join(i.filename+":"+hashlib.sha256(z.read(i)).hexdigest() for i in z.infolist() if not i.is_dir()))`, f]).toString().trim();
  assert.strictEqual(verif, `etc/passwd vidéo.mp4:${sha(gros)}|vidéo.mp4:${sha(petit)}`);
});

test('dossier glissé : arborescence conservée dans le ZIP', async () => {
  const e = await envoyer([
    { nom: 'Rushes/Jour 1/A001.mov', data: Buffer.from('a1') },
    { nom: 'Rushes/Jour 2/B001.mov', data: Buffer.from('b1') },
    { nom: 'Rushes/../../../evil.txt', data: Buffer.from('x') },
  ], { titre: '' });
  const noms = (await stock.lire(e.id)).fichiers.map((f) => f.name);
  assert.deepStrictEqual(noms, ['Rushes/Jour 1/A001.mov', 'Rushes/Jour 2/B001.mov', 'Rushes/evil.txt']);
  const page = await (await req(`/d/${e.id}`)).text();
  // Arborescence : Rushes > Jour 1 > A001.mov
  assert.match(page, /<summary>.*?<span class="nom">Rushes<\/span><span class="poids">3 fichiers/);
  assert.match(page, /<span class="nom">Jour 1<\/span>.*?<span class="nom" title="Rushes\/Jour 1\/A001\.mov">A001\.mov<\/span>/);
  let r = await req(`/d/${e.id}/f/0`);
  assert.match(r.headers.get('content-disposition'), /filename="A001\.mov"/);
  r = await req(`/d/${e.id}/zip`);
  assert.match(r.headers.get('content-disposition'), /filename="Rushes\.zip"/);
  const f = path.join(dossier, 'dossier.zip');
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  const liste = execFileSync('python3', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("|".join(z.namelist()))', f]).toString().trim();
  assert.strictEqual(liste, 'Rushes/|Rushes/Jour 1/|Rushes/Jour 1/A001.mov|Rushes/Jour 2/|Rushes/Jour 2/B001.mov|Rushes/evil.txt');
  // Décompression réelle : les sous-dossiers sont recréés avec leur contenu
  const sortie = path.join(dossier, 'extrait');
  execFileSync('unzip', ['-q', f, '-d', sortie]);
  assert.strictEqual(fs.readFileSync(path.join(sortie, 'Rushes', 'Jour 2', 'B001.mov'), 'utf8'), 'b1');
  assert.ok(fs.statSync(path.join(sortie, 'Rushes', 'Jour 1')).isDirectory());
});

test('envoi protégé par mot de passe', async () => {
  const e = await envoyer([{ nom: 'secret.txt', data: Buffer.from('confidentiel') }], { mdp: 'abricot' });
  let t = await (await req(`/d/${e.id}`)).text();
  assert.match(t, /Fichiers <span>protégés<\/span>/);
  assert.strictEqual((await req(`/d/${e.id}/f/0`)).status, 303);
  const form = (m) => ({ method: 'POST', headers: { ...ORIG, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `motdepasse=${m}` });
  assert.strictEqual((await req(`/d/${e.id}/deverrouiller`, form('poire'))).status, 401);
  const r = await req(`/d/${e.id}/deverrouiller`, form('abricot'));
  assert.strictEqual(r.status, 303);
  const c = r.headers.get('set-cookie').split(';')[0];
  const dl = await req(`/d/${e.id}/f/0`, { headers: { Cookie: c } });
  assert.strictEqual(await dl.text(), 'confidentiel');
  // Le jeton d'un envoi n'ouvre pas un autre envoi
  const e2 = await envoyer([{ nom: 'b.txt', data: Buffer.from('b') }], { mdp: 'abricot' });
  assert.strictEqual((await req(`/d/${e2.id}/f/0`, { headers: { Cookie: c.replace(e.id, e2.id) } })).status, 303);
});

test('limite de taille et identifiants invalides', async () => {
  let r = await api('POST', '/api/envois', { jours: 7 });
  const { id } = await r.json();
  r = await api('POST', `/api/envois/${id}/fichiers`, { nom: 'énorme.mov', taille: 60 * 1024 * 1024 });
  assert.strictEqual(r.status, 413);
  for (const chemin of ['/d/..%2F..%2Fetc', '/d/abc', '/d/AAAAAAAAAA', `/d/${principal.id}/f/99`, '/static/../server.js']) {
    assert.strictEqual((await req(chemin)).status, 404, chemin);
  }
  assert.strictEqual((await api('DELETE', '/api/envois/..%2F..')).status, 404);
});

test('expiration et nettoyage', async () => {
  const e = await envoyer([{ nom: 'vieux.txt', data: Buffer.from('x') }]);
  await stock.modifier(e.id, (x) => { x.expireLe = Date.now() - 1000; });
  const r = await req(`/d/${e.id}`);
  assert.strictEqual(r.status, 404);
  assert.match(await r.text(), /Lien <span>expiré<\/span>/);
  assert.ok((await stock.nettoyer()) >= 1);
  assert.ok(!fs.existsSync(path.join(dossier, 'envois', e.id)));
});

test('historique et suppression', async () => {
  let liste = await (await api('GET', '/api/envois')).json();
  assert.ok(liste.find((x) => x.id === principal.id));
  assert.strictEqual((await api('DELETE', `/api/envois/${principal.id}`)).status, 200);
  liste = await (await api('GET', '/api/envois')).json();
  assert.ok(!liste.find((x) => x.id === principal.id));
  assert.strictEqual((await req(`/d/${principal.id}`)).status, 404);
});

serveur.listen(PORT, '127.0.0.1', async () => {
  let echecs = 0;
  for (const [nom, fn] of tests) {
    try { await fn(); console.log(`  ✓ ${nom}`); } catch (e) { echecs++; console.log(`  ✗ ${nom}\n    ${e.stack.split('\n').slice(0, 3).join('\n    ')}`); }
  }
  serveur.close();
  fs.rmSync(dossier, { recursive: true, force: true });
  console.log(echecs ? `\n${echecs} test(s) en échec` : `\n${tests.length} tests réussis`);
  process.exit(echecs ? 1 : 0);
});
