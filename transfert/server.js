'use strict';
/*
 * ENDENOMA Transfert — envoi de fichiers volumineux avec lien de partage.
 *
 * Toi : /admin (identifiant + mot de passe). Tu déposes des fichiers, le
 * service renvoie un lien /d/<id> valable N jours (7 par défaut).
 * Ton client : le lien ouvre une page de téléchargement à la charte du studio.
 *
 * Aucune dépendance npm : Node 18 ou plus suffit.
 * Configuration par variables d'environnement (voir INSTALLATION.md).
 */
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Stockage, verifier, ID_RE } = require('./lib/stockage');
const { tailleArchive, ecrireArchive } = require('./lib/zip');
const N = require('./lib/notifications');
const P = require('./lib/pages');

const C = {
  port: Number(process.env.PORT || 3020),
  hote: process.env.HOST || '127.0.0.1',
  donnees: process.env.DATA_DIR || '/var/lib/endenoma-transfert',
  utilisateur: process.env.ADMIN_USER || 'sebastien',
  hash: process.env.ADMIN_HASH || '',
  base: (process.env.BASE_URL || 'https://transfert.endenoma.studio').replace(/\/$/, ''),
  maxTotal: Number(process.env.MAX_GO || 20) * 1024 ** 3,
  joursDefaut: Number(process.env.JOURS_DEFAUT || 7),
  joursMax: Number(process.env.JOURS_MAX || 30),
  margeDisque: Number(process.env.MARGE_DISQUE_GO || 5) * 1024 ** 3,
  morceauMax: 16 * 1024 * 1024,
};
const SECURISE = C.base.startsWith('https://');
const ORIGINE = new URL(C.base).origin;

fs.mkdirSync(C.donnees, { recursive: true, mode: 0o700 });
const stock = new Stockage(C.donnees);

/* Clé de signature des cookies : variable SECRET, sinon fichier généré une fois. */
const SECRET = (() => {
  if (process.env.SECRET) return process.env.SECRET;
  const f = path.join(C.donnees, 'secret');
  try { return fs.readFileSync(f, 'utf8').trim(); } catch {
    const s = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(f, s, { mode: 0o600 });
    return s;
  }
})();

const signer = (txt) => crypto.createHmac('sha256', SECRET).update(txt).digest('base64url');
function jeton(sujet, dureeS) {
  const exp = Math.floor(Date.now() / 1000) + dureeS;
  return `${exp}.${signer(`${sujet}.${exp}`)}`;
}
function jetonValide(sujet, valeur) {
  const [exp, sig] = String(valeur || '').split('.');
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  const attendu = Buffer.from(signer(`${sujet}.${exp}`));
  const recu = Buffer.from(sig);
  return attendu.length === recu.length && crypto.timingSafeEqual(attendu, recu);
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function poserCookie(res, nom, valeur, { chemin = '/', maxAge, sameSite = 'Strict' } = {}) {
  const c = [`${nom}=${encodeURIComponent(valeur)}`, `Path=${chemin}`, 'HttpOnly', `SameSite=${sameSite}`];
  if (SECURISE) c.push('Secure');
  if (maxAge !== undefined) c.push(`Max-Age=${maxAge}`);
  const avant = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [].concat(avant, c.join('; ')));
}

const estAdmin = (req) => jetonValide('admin', cookies(req).et_session);

/* Adresse du client : derrière nginx, on se fie à X-Real-IP seulement si la
   connexion vient de la machine elle-même. */
function ip(req) {
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  return (local && req.headers['x-real-ip']) || req.socket.remoteAddress || '?';
}

/* Limite d'essais : 5 par quart d'heure et par adresse (connexion, mot de passe). */
const essais = new Map();
function tropDEssais(cle) {
  const e = essais.get(cle);
  return e && e.n >= 5 && e.jusqua > Date.now();
}
function noterEchec(cle) {
  const e = essais.get(cle);
  if (!e || e.jusqua < Date.now()) essais.set(cle, { n: 1, jusqua: Date.now() + 15 * 60000 });
  else e.n++;
}

/* Une requête qui modifie quelque chose doit venir du service lui-même. */
function memeOrigine(req) {
  const o = req.headers.origin;
  if (o) return o === ORIGINE;
  const r = req.headers.referer;
  return !r || r.startsWith(ORIGINE + '/');
}

function entetes(res) {
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data: https://endenoma.studio; font-src https://endenoma.studio; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin'); // « no-referrer » ferait envoyer « Origin: null » aux formulaires
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (SECURISE) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function html(res, statut, contenu) {
  res.writeHead(statut, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(contenu);
}
function json(res, statut, objet) {
  res.writeHead(statut, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(objet));
}
function rediriger(res, ou) {
  res.writeHead(303, { Location: ou, 'Cache-Control': 'no-store' });
  res.end();
}

function lireCorps(req, max) {
  return new Promise((ok, ko) => {
    const morceaux = [];
    let n = 0;
    req.on('data', (m) => {
      n += m.length;
      if (n > max) { ko(Object.assign(new Error('requête trop volumineuse'), { statut: 413 })); req.destroy(); return; }
      morceaux.push(m);
    });
    req.on('end', () => ok(Buffer.concat(morceaux)));
    req.on('error', ko);
  });
}
const lireJSON = async (req) => { try { return JSON.parse((await lireCorps(req, 64 * 1024)).toString('utf8') || '{}'); } catch (e) { if (e.statut) throw e; throw Object.assign(new Error('JSON invalide'), { statut: 400 }); } };
const lireFormulaire = async (req) => Object.fromEntries(new URLSearchParams((await lireCorps(req, 16 * 1024)).toString('utf8')));

async function placeLibre() {
  if (!fsp.statfs) return Infinity;
  const s = await fsp.statfs(C.donnees);
  return s.bavail * s.bsize;
}

function lienDe(id) { return `${C.base}/d/${id}`; }

function disposition(nom) {
  const ascii = nom.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nom)}`;
}

/* Relit l'envoi (compteur à jour) puis prévient : e-mail + CRM. */
function notifierTelechargement(id, quoi) {
  setTimeout(() => stock.lire(id).then((e) => { if (e) N.telechargement(e, quoi, lienDe(e.id)); }).catch(() => {}), 300);
}

function compterTelechargement(id) {
  stock.modifier(id, (e) => { e.telechargements++; e.dernierTelechargement = Date.now(); }).catch(() => {});
}

const STATIQUES = {
  '/static/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/static/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/static/client.js': ['client.js', 'text/javascript; charset=utf-8'],
};

/* Envoi visible publiquement (prêt et non expiré), sinon null. */
async function envoiPublic(id) {
  if (!ID_RE.test(id)) return null;
  const e = await stock.lire(id);
  if (!e || e.etat !== 'pret' || e.expireLe <= Date.now()) return null;
  return e;
}
const deverrouille = (req, e) => !e.motDePasse || jetonValide(`d.${e.id}`, cookies(req)[`et_d_${e.id}`]);

async function router(req, res) {
  entetes(res);
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  if (m === 'GET' && STATIQUES[p]) {
    const [f, type] = STATIQUES[p];
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' });
    return fs.createReadStream(path.join(__dirname, 'static', f)).pipe(res);
  }
  if (m === 'GET' && (p === '/' || p === '/admin')) {
    if (p === '/') return rediriger(res, '/admin');
    return html(res, 200, estAdmin(req) ? P.pageAdmin(C) : P.pageConnexion());
  }
  if (m === 'POST' && p === '/connexion') {
    if (!memeOrigine(req)) return html(res, 403, P.pageConnexion('Requête refusée.'));
    const cle = 'connexion:' + ip(req);
    if (tropDEssais(cle)) return html(res, 429, P.pageConnexion('Trop d’essais. Réessaie dans un quart d’heure.'));
    const f = await lireFormulaire(req);
    const okUser = String(f.utilisateur || '').toLowerCase() === C.utilisateur.toLowerCase();
    const okMdp = C.hash && verifier(f.motdepasse || '', C.hash);
    if (!okUser || !okMdp) { noterEchec(cle); return html(res, 401, P.pageConnexion('Identifiant ou mot de passe incorrect.')); }
    essais.delete(cle);
    poserCookie(res, 'et_session', jeton('admin', 7 * 86400), { maxAge: 7 * 86400 });
    return rediriger(res, '/admin');
  }
  if (m === 'POST' && p === '/deconnexion') {
    poserCookie(res, 'et_session', '', { maxAge: 0 });
    return rediriger(res, '/admin');
  }

  /* ── API du studio ── */
  if (p.startsWith('/api/')) {
    if (!estAdmin(req)) return json(res, 401, { erreur: 'non connecté' });
    if (m !== 'GET' && !memeOrigine(req)) return json(res, 403, { erreur: 'origine refusée' });
    const seg = p.split('/').filter(Boolean); // api, envois, id, fichiers, fid
    if (seg[1] !== 'envois') return json(res, 404, { erreur: 'introuvable' });
    const id = seg[2];

    if (m === 'GET' && seg.length === 2) {
      const liste = (await stock.tous()).filter((e) => e.etat === 'pret').map((e) => ({
        id: e.id, titre: e.titre, lien: lienDe(e.id), expireLe: e.expireLe, creeLe: e.creeLe,
        taille: e.fichiers.reduce((s, f) => s + f.size, 0), nb: e.fichiers.length,
        telechargements: e.telechargements, dernierTelechargement: e.dernierTelechargement, protege: !!e.motDePasse,
        client: e.client || '', reference: e.reference || '',
        noms: e.fichiers.slice(0, 3).map((f) => f.name),
      }));
      return json(res, 200, liste);
    }
    if (m === 'POST' && seg.length === 2) {
      const b = await lireJSON(req);
      const jours = Math.min(C.joursMax, Math.max(1, Math.round(Number(b.jours) || C.joursDefaut)));
      const e = await stock.creer({ titre: b.titre, message: b.message, jours, motDePasse: b.motDePasse ? String(b.motDePasse).slice(0, 200) : '', client: b.client, reference: b.reference });
      return json(res, 201, { id: e.id });
    }
    if (m === 'POST' && seg.length === 4 && seg[3] === 'fichiers') {
      const b = await lireJSON(req);
      const libre = await placeLibre();
      if (Number(b.taille) + C.margeDisque > libre) return json(res, 507, { erreur: 'plus assez de place sur le serveur' });
      const f = await stock.ajouterFichier(id, { nom: b.nom, taille: b.taille, maxTotal: C.maxTotal });
      return json(res, 201, { id: f.id, recu: 0 });
    }
    if (m === 'PUT' && seg.length === 5 && seg[3] === 'fichiers') {
      const fid = Number(seg[4]);
      const decalage = Number(url.searchParams.get('decalage'));
      if (!Number.isSafeInteger(decalage) || decalage < 0) return json(res, 400, { erreur: 'décalage invalide' });
      const corps = await lireCorps(req, C.morceauMax);
      const r = await stock.ajouterMorceau(id, fid, decalage, corps);
      return json(res, 200, { recu: r.recu });
    }
    if (m === 'POST' && seg.length === 4 && seg[3] === 'finaliser') {
      const e = await stock.finaliser(id);
      N.envoiPret(e, lienDe(e.id));
      return json(res, 200, { lien: lienDe(e.id), expireLe: e.expireLe });
    }
    if (m === 'DELETE' && seg.length === 3) {
      await stock.dossierEnvoi(id); // valide l'identifiant
      await stock.supprimer(id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { erreur: 'introuvable' });
  }

  /* ── Pages publiques du client ── */
  const d = p.match(/^\/d\/([A-Za-z0-9]{10})(?:\/(deverrouiller|zip|f\/(\d{1,4})))?$/);
  if (d) {
    const e = await envoiPublic(d[1]);
    if (!e) return html(res, 404, P.pageIntrouvable());
    const action = d[2];
    if (!action && m === 'GET') return html(res, 200, deverrouille(req, e) ? P.pageTelechargement(e) : P.pageMotDePasse(e));
    if (action === 'deverrouiller' && m === 'POST') {
      if (!memeOrigine(req)) return html(res, 403, P.pageMotDePasse(e, 'Requête refusée.'));
      const cle = `d:${e.id}:${ip(req)}`;
      if (tropDEssais(cle)) return html(res, 429, P.pageMotDePasse(e, 'Trop d’essais. Réessayez dans un quart d’heure.'));
      const f = await lireFormulaire(req);
      if (!verifier(f.motdepasse || '', e.motDePasse)) { noterEchec(cle); return html(res, 401, P.pageMotDePasse(e, 'Mot de passe incorrect.')); }
      poserCookie(res, `et_d_${e.id}`, jeton(`d.${e.id}`, 12 * 3600), { chemin: `/d/${e.id}`, maxAge: 12 * 3600, sameSite: 'Lax' });
      return rediriger(res, `/d/${e.id}`);
    }
    if (m !== 'GET' && m !== 'HEAD') return html(res, 405, P.pageIntrouvable());
    if (!deverrouille(req, e)) return rediriger(res, `/d/${e.id}`);

    if (action === 'zip') {
      // Sans titre, une archive d'un seul dossier prend le nom de ce dossier.
      const racines = new Set(e.fichiers.map((f) => (f.name.includes('/') ? f.name.split('/')[0] : '')));
      const dossier = racines.size === 1 && !racines.has('') ? [...racines][0] : '';
      const nom = (e.titre || dossier || `ENDENOMA-${e.id}`).replace(/[\\/:*?"<>|]/g, '-') + '.zip';
      res.writeHead(200, {
        'Content-Type': 'application/zip', 'Content-Length': tailleArchive(e.fichiers),
        'Content-Disposition': disposition(nom), 'Cache-Control': 'no-store',
      });
      if (m === 'HEAD') return res.end();
      compterTelechargement(e.id);
      res.on('finish', () => notifierTelechargement(e.id, 'zip'));   // seulement si l'archive est partie en entier
      try { await ecrireArchive(e.fichiers, (f) => stock.cheminFichier(e.id, f.id), res); res.end(); } catch { res.destroy(); }
      return;
    }
    const f = e.fichiers[Number(d[3])];
    if (!f) return html(res, 404, P.pageIntrouvable());
    const chemin = stock.cheminFichier(e.id, f.id);
    let debut = 0, fin = f.size - 1, statut = 200;
    const plage = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (plage && f.size > 0) {
      if (plage[1] === '' && plage[2] !== '') { debut = Math.max(0, f.size - Number(plage[2])); }
      else { debut = Number(plage[1] || 0); if (plage[2] !== '') fin = Math.min(fin, Number(plage[2])); }
      if (debut > fin || debut >= f.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${f.size}` });
        return res.end();
      }
      statut = 206;
    }
    const h = {
      'Content-Type': 'application/octet-stream', 'Content-Disposition': disposition(f.name.split('/').pop()),
      'Accept-Ranges': 'bytes', 'Content-Length': f.size ? fin - debut + 1 : 0, 'Cache-Control': 'no-store',
    };
    if (statut === 206) h['Content-Range'] = `bytes ${debut}-${fin}/${f.size}`;
    res.writeHead(statut, h);
    if (m === 'HEAD' || f.size === 0) return res.end();
    if (debut === 0) compterTelechargement(e.id);
    const flux = fs.createReadStream(chemin, { start: debut, end: fin, highWaterMark: 1 << 20 });
    flux.on('error', () => res.destroy());
    // Notification quand le fichier est arrivé en entier (y compris la fin d'un téléchargement repris).
    if (fin === f.size - 1) res.on('finish', () => notifierTelechargement(e.id, f.name));
    return flux.pipe(res);
  }

  return html(res, 404, P.pageIntrouvable());
}

const serveur = http.createServer((req, res) => {
  router(req, res).catch((err) => {
    const statut = err.statut || 500;
    if (statut === 500) console.error(new Date().toISOString(), req.method, req.url, err);
    if (res.headersSent) return res.destroy();
    if (req.url.startsWith('/api/')) json(res, statut, { erreur: statut === 500 ? 'erreur serveur' : err.message });
    else html(res, statut === 500 ? 500 : 404, P.pageIntrouvable());
  });
});
serveur.requestTimeout = 0;      // gros téléchargements : pas de coupure côté Node
serveur.headersTimeout = 60000;

/* Nettoyage : au démarrage puis toutes les heures. */
async function nettoyer() {
  try { const n = await stock.nettoyer(); if (n) console.log(new Date().toISOString(), `nettoyage : ${n} envoi(s) supprimé(s)`); }
  catch (e) { console.error('nettoyage', e); }
}

if (require.main === module) {
  if (!C.hash) console.warn('ADMIN_HASH absent : la connexion est impossible tant qu’il n’est pas défini (voir INSTALLATION.md).');
  serveur.listen(C.port, C.hote, () => console.log(`ENDENOMA Transfert sur http://${C.hote}:${C.port} (${C.base})`));
  nettoyer();
  setInterval(nettoyer, 3600 * 1000).unref();
}

module.exports = { serveur, stock, C };
