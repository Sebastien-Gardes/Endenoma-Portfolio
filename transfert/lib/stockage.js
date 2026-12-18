'use strict';
/*
 * Stockage des envois sur le disque :
 *   <DATA_DIR>/envois/<id>/envoi.json   description de l'envoi
 *   <DATA_DIR>/envois/<id>/f/<n>        contenu de chaque fichier
 * Aucun nom fourni par l'utilisateur n'entre dans un chemin : les
 * identifiants sont tirés au hasard et vérifiés par expression régulière.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { crc32 } = require('./zip');

/* Taille des morceaux envoyés par le navigateur (8 Mo). */
const MORCEAU = 8 * 1024 * 1024;

const ID_RE = /^[A-Za-z0-9]{10}$/;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function nouvelId(n = 10) {
  const octets = crypto.randomBytes(n * 2);
  let s = '';
  for (let i = 0; s.length < n; i++) {
    const v = octets[i % octets.length];
    if (v < 248) s += ALPHA[v % ALPHA.length]; // pas de biais modulo
    if (i > n * 8) return nouvelId(n);
  }
  return s;
}

/* Nom affichable : sans caractères de contrôle, longueur bornée. */
function nomPropre(nom) {
  let n = String(nom || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (n.length > 120) {
    const i = n.lastIndexOf('.');
    const ext = i > 0 && n.length - i <= 12 ? n.slice(i) : '';
    n = n.slice(0, 120 - ext.length) + ext;
  }
  return n;
}

/* Chemin relatif d'un fichier venu d'un dossier glissé (« Rushes/Jour 1/A001.mov »).
   Il ne sert qu'à l'affichage et aux noms dans le ZIP : jamais à un chemin
   sur le disque. On retire quand même « . », « .. », les segments vides et
   les points de tête, pour qu'aucun logiciel de décompression ne sorte du
   dossier d'arrivée. */
function cheminPropre(nom) {
  const segments = String(nom || '').split(/[\\/]+/)
    .map((x) => nomPropre(x).replace(/^\.+/, ''))
    .filter((x) => x && x !== '.' && x !== '..');
  return segments.slice(-20).join('/') || 'fichier';
}

class Stockage {
  constructor(dossier) {
    this.racine = path.join(dossier, 'envois');
    fs.mkdirSync(this.racine, { recursive: true, mode: 0o700 });
    this.verrous = new Map();
  }

  dossierEnvoi(id) {
    if (!ID_RE.test(id)) throw Object.assign(new Error('identifiant invalide'), { statut: 404 });
    return path.join(this.racine, id);
  }

  cheminFichier(id, fid) {
    if (!/^\d{1,4}$/.test(String(fid))) throw Object.assign(new Error('fichier inconnu'), { statut: 404 });
    return path.join(this.dossierEnvoi(id), 'f', String(fid));
  }

  async lire(id) {
    try {
      return JSON.parse(await fsp.readFile(path.join(this.dossierEnvoi(id), 'envoi.json'), 'utf8'));
    } catch (e) {
      if (e.statut) throw e;
      return null;
    }
  }

  async ecrire(envoi) {
    const f = path.join(this.dossierEnvoi(envoi.id), 'envoi.json');
    const tmp = f + '.' + process.pid + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(envoi), { mode: 0o600 });
    await fsp.rename(tmp, f); // écriture atomique
  }

  /* Exécute fn en exclusion pour un envoi (envois de morceaux concurrents). */
  async verrou(id, fn) {
    const avant = this.verrous.get(id) || Promise.resolve();
    let liberer;
    const suivant = new Promise((r) => (liberer = r));
    this.verrous.set(id, avant.then(() => suivant));
    await avant;
    try { return await fn(); } finally {
      liberer();
      if (this.verrous.get(id) === suivant) this.verrous.delete(id);
    }
  }

  async creer({ titre, message, jours, motDePasse, client, reference }) {
    let id;
    do { id = nouvelId(); } while (fs.existsSync(path.join(this.racine, id)));
    await fsp.mkdir(path.join(this.racine, id, 'f'), { recursive: true, mode: 0o700 });
    const maintenant = Date.now();
    const envoi = {
      id,
      titre: String(titre || '').slice(0, 120),
      message: String(message || '').slice(0, 2000),
      client: nomPropre(client || ''),        // pour retrouver le livrable dans le CRM
      reference: nomPropre(reference || ''),
      jours,
      creeLe: maintenant,
      expireLe: null,          // fixé à la finalisation
      etat: 'brouillon',
      motDePasse: motDePasse ? hacher(motDePasse) : null,
      fichiers: [],
      telechargements: 0,
      dernierTelechargement: null,
    };
    await this.ecrire(envoi);
    return envoi;
  }

  async ajouterFichier(id, { nom, taille, maxTotal }) {
    return this.verrou(id, async () => {
      const e = await this.lire(id);
      if (!e || e.etat !== 'brouillon') throw Object.assign(new Error('envoi introuvable'), { statut: 404 });
      if (e.fichiers.length >= 2000) throw Object.assign(new Error('trop de fichiers'), { statut: 400 });
      const t = Number(taille);
      if (!Number.isSafeInteger(t) || t < 0) throw Object.assign(new Error('taille invalide'), { statut: 400 });
      const total = e.fichiers.reduce((s, f) => s + f.size, 0) + t;
      if (total > maxTotal) throw Object.assign(new Error('envoi trop volumineux'), { statut: 413 });
      const fid = e.fichiers.length;
      e.fichiers.push({ id: fid, name: cheminPropre(nom), size: t, recu: 0, crc: 0 });
      await fsp.writeFile(this.cheminFichier(id, fid), '', { mode: 0o600 });
      await this.ecrire(e);
      return e.fichiers[fid];
    });
  }

  /* Ajoute un morceau à la position attendue. Une position différente est
     refusée avec la position réelle, pour que le client reprenne de là. */
  /* Reçoit un morceau. Les morceaux font tous MORCEAU octets (sauf le dernier) et
     peuvent arriver dans le désordre, plusieurs à la fois : le navigateur en envoie
     plusieurs en parallèle pour aller plus vite. Renvoyer un morceau déjà reçu est
     sans effet (reprise après coupure). Le CRC du ZIP est calculé au fil de l'eau
     sur la partie déjà complète du fichier, donc la finalisation reste instantanée. */
  async ajouterMorceau(id, fid, decalage, morceau) {
    return this.verrou(id, async () => {
      const e = await this.lire(id);
      if (!e || e.etat !== 'brouillon') throw Object.assign(new Error('envoi introuvable'), { statut: 404 });
      const f = e.fichiers[fid];
      if (!f) throw Object.assign(new Error('fichier inconnu'), { statut: 404 });
      if (decalage % MORCEAU) throw Object.assign(new Error('décalage invalide'), { statut: 400 });
      const k = decalage / MORCEAU;
      const attendu = Math.min(MORCEAU, f.size - decalage);
      if (attendu <= 0 || morceau.length !== attendu) throw Object.assign(new Error('morceau de taille inattendue'), { statut: 400 });
      f.morceaux = f.morceaux || [];
      if (f.crcPos === undefined) f.crcPos = 0;
      const recus = new Set(f.morceaux);
      if (recus.has(k)) return { recu: f.recu };
      const h = await fsp.open(this.cheminFichier(id, fid), 'r+');
      try {
        await h.write(morceau, 0, morceau.length, decalage);
        f.morceaux.push(k); recus.add(k);
        f.recu += morceau.length;
        while (f.crcPos < f.size && recus.has(f.crcPos / MORCEAU)) {
          const n = Math.min(MORCEAU, f.size - f.crcPos);
          let buf = morceau;
          if (f.crcPos !== decalage) { buf = Buffer.alloc(n); await h.read(buf, 0, n, f.crcPos); }
          f.crc = crc32(buf, f.crc);
          f.crcPos += n;
        }
      } finally { await h.close(); }
      await this.ecrire(e);
      return { recu: f.recu };
    });
  }

  async finaliser(id) {
    return this.verrou(id, async () => {
      const e = await this.lire(id);
      if (!e || e.etat !== 'brouillon') throw Object.assign(new Error('envoi introuvable'), { statut: 404 });
      if (!e.fichiers.length) throw Object.assign(new Error('aucun fichier'), { statut: 400 });
      const incomplet = e.fichiers.find((f) => f.recu !== f.size || (f.size > 0 && f.crcPos !== f.size));
      if (incomplet) throw Object.assign(new Error(`« ${incomplet.name} » est incomplet`), { statut: 409 });
      for (const f of e.fichiers) { delete f.morceaux; delete f.crcPos; }
      e.etat = 'pret';
      e.expireLe = Date.now() + e.jours * 86400000;
      await this.ecrire(e);
      return e;
    });
  }

  async modifier(id, fn) {
    return this.verrou(id, async () => {
      const e = await this.lire(id);
      if (!e) throw Object.assign(new Error('envoi introuvable'), { statut: 404 });
      fn(e);
      await this.ecrire(e);
      return e;
    });
  }

  async supprimer(id) {
    await fsp.rm(this.dossierEnvoi(id), { recursive: true, force: true });
  }

  async tous() {
    const ids = (await fsp.readdir(this.racine)).filter((n) => ID_RE.test(n));
    const out = [];
    for (const id of ids) { const e = await this.lire(id); if (e) out.push(e); }
    return out.sort((a, b) => b.creeLe - a.creeLe);
  }

  /* Supprime les envois expirés et les brouillons abandonnés depuis 24 h. */
  async nettoyer(maintenant = Date.now()) {
    let n = 0;
    for (const e of await this.tous()) {
      const expire = e.etat === 'pret' && e.expireLe <= maintenant;
      const abandonne = e.etat === 'brouillon' && e.creeLe <= maintenant - 86400000;
      if (expire || abandonne) { await this.supprimer(e.id); n++; }
    }
    return n;
  }
}

/* Mots de passe : scrypt, sel aléatoire, comparaison à temps constant. */
function hacher(mdp) {
  const sel = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(mdp), sel, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${sel.toString('base64')}$${h.toString('base64')}`;
}

function verifier(mdp, stocke) {
  if (typeof stocke !== 'string') return false;
  const [algo, N, r, p, sel, h] = stocke.split('$');
  if (algo !== 'scrypt' || !sel || !h) return false;
  const attendu = Buffer.from(h, 'base64');
  const calcule = crypto.scryptSync(String(mdp), Buffer.from(sel, 'base64'), attendu.length,
    { N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return attendu.length === calcule.length && crypto.timingSafeEqual(attendu, calcule);
}

module.exports = { MORCEAU, Stockage, hacher, verifier, nomPropre, cheminPropre, ID_RE };
