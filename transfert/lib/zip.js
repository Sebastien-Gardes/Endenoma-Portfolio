'use strict';
/*
 * ZIP sans compression, écrit en flux : « Tout télécharger » sans fichier
 * temporaire sur le disque. Toujours au format ZIP64, pour accepter des
 * fichiers et des archives de plus de 4 Go.
 * Le CRC de chaque fichier est calculé pendant l'envoi : l'archive est donc
 * écrite d'un seul passage et sa taille exacte est connue d'avance, ce qui
 * donne une vraie barre de progression au client.
 */
const fs = require('fs');
const zlib = require('zlib');

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/* CRC32 incrémental. zlib.crc32 existe à partir de Node 20.15 / 22.2. */
function crc32(buf, crc = 0) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf, crc);
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function u64(buf, value, offset) {
  buf.writeBigUInt64LE(BigInt(value), offset);
}

function enteteLocale(nom, f, dt) {
  const n = Buffer.from(nom, 'utf8');
  const b = Buffer.alloc(30 + n.length + 20);
  b.writeUInt32LE(0x04034b50, 0);
  b.writeUInt16LE(45, 4);            // version minimale : ZIP64
  b.writeUInt16LE(0x0800, 6);        // noms en UTF-8
  b.writeUInt16LE(0, 8);             // stocké, sans compression
  b.writeUInt16LE(dt.time, 10);
  b.writeUInt16LE(dt.date, 12);
  b.writeUInt32LE(f.crc >>> 0, 14);
  b.writeUInt32LE(0xffffffff, 18);
  b.writeUInt32LE(0xffffffff, 22);
  b.writeUInt16LE(n.length, 26);
  b.writeUInt16LE(20, 28);
  n.copy(b, 30);
  const x = 30 + n.length;
  b.writeUInt16LE(0x0001, x);        // extension ZIP64
  b.writeUInt16LE(16, x + 2);
  u64(b, f.size, x + 4);
  u64(b, f.size, x + 12);
  return b;
}

function enteteCentrale(nom, f, dt, decalage) {
  const n = Buffer.from(nom, 'utf8');
  const b = Buffer.alloc(46 + n.length + 28);
  b.writeUInt32LE(0x02014b50, 0);
  b.writeUInt16LE((3 << 8) | 45, 4); // créé sous Unix : droits lus par macOS (Utilitaire d'archive)
  b.writeUInt16LE(45, 6);
  b.writeUInt16LE(0x0800, 8);
  b.writeUInt16LE(0, 10);
  b.writeUInt16LE(dt.time, 12);
  b.writeUInt16LE(dt.date, 14);
  b.writeUInt32LE(f.crc >>> 0, 16);
  b.writeUInt32LE(0xffffffff, 20);
  b.writeUInt32LE(0xffffffff, 24);
  b.writeUInt16LE(n.length, 28);
  b.writeUInt16LE(28, 30);
  // Droits Unix : dossier drwxr-xr-x (+ attribut DOS « répertoire »), fichier -rw-r--r--
  b.writeUInt32LE(f.dossier ? ((0o40755 << 16) | 0x10) >>> 0 : (0o100644 << 16) >>> 0, 38);
  b.writeUInt32LE(0xffffffff, 42);   // décalage dans l'extension ZIP64
  n.copy(b, 46);
  const x = 46 + n.length;
  b.writeUInt16LE(0x0001, x);
  b.writeUInt16LE(24, x + 2);
  u64(b, f.size, x + 4);
  u64(b, f.size, x + 12);
  u64(b, decalage, x + 20);
  return b;
}

function fin(nb, tailleCentrale, debutCentrale) {
  const b = Buffer.alloc(56 + 20 + 22);
  // Fin de répertoire central ZIP64
  b.writeUInt32LE(0x06064b50, 0);
  u64(b, 44, 4);
  b.writeUInt16LE(45, 12);
  b.writeUInt16LE(45, 14);
  u64(b, nb, 24);
  u64(b, nb, 32);
  u64(b, tailleCentrale, 40);
  u64(b, debutCentrale, 48);
  // Localisateur ZIP64
  b.writeUInt32LE(0x07064b50, 56);
  u64(b, debutCentrale + tailleCentrale, 64);
  b.writeUInt32LE(1, 72);
  // Fin de répertoire central classique, renvoyant au ZIP64
  b.writeUInt32LE(0x06054b50, 76);
  b.writeUInt16LE(0xffff, 84);
  b.writeUInt16LE(0xffff, 86);
  b.writeUInt32LE(0xffffffff, 88);
  b.writeUInt32LE(0xffffffff, 92);
  return b;
}

/* Noms uniques dans l'archive (deux fichiers peuvent porter le même nom). */
function nomsUniques(fichiers) {
  const vus = new Map();
  return fichiers.map((f) => {
    let nom = f.name;
    const k = nom.toLowerCase();
    const n = vus.get(k) || 0;
    vus.set(k, n + 1);
    if (n) {
      const i = nom.lastIndexOf('.');
      nom = i > 0 ? `${nom.slice(0, i)} (${n + 1})${nom.slice(i)}` : `${nom} (${n + 1})`;
    }
    return nom;
  });
}

/* Liste des entrées de l'archive : chaque dossier (« Rushes/ », « Rushes/Jour 1/ »)
   a sa propre entrée avant ses fichiers, comme dans un ZIP créé par le Finder,
   pour que l'arborescence soit recréée telle quelle à l'ouverture. */
function entrees(fichiers) {
  const noms = nomsUniques(fichiers);
  const vus = new Set();
  const liste = [];
  fichiers.forEach((f, i) => {
    const parties = noms[i].split('/');
    for (let k = 1; k < parties.length; k++) {
      const d = parties.slice(0, k).join('/') + '/';
      if (!vus.has(d)) { vus.add(d); liste.push({ nom: d, f: { size: 0, crc: 0, dossier: true } }); }
    }
    liste.push({ nom: noms[i], f });
  });
  return liste;
}

function tailleArchive(fichiers) {
  let total = 0;
  for (const { nom, f } of entrees(fichiers)) {
    const n = Buffer.byteLength(nom, 'utf8');
    total += 30 + n + 20 + f.size + 46 + n + 28;
  }
  return total + 98;
}

/* Écrit l'archive dans `sortie` ; `chemin(f)` donne le fichier sur le disque. */
async function ecrireArchive(fichiers, chemin, sortie, date = new Date()) {
  const dt = dosDateTime(date);
  const liste = entrees(fichiers);
  const centrales = [];
  let pos = 0;
  const ecrire = (buf) => new Promise((ok, ko) => {
    if (sortie.destroyed) return ko(new Error('connexion fermée'));
    pos += buf.length;
    if (sortie.write(buf)) ok(); else sortie.once('drain', ok);
  });
  for (const { nom, f } of liste) {
    centrales.push(enteteCentrale(nom, f, dt, pos));
    await ecrire(enteteLocale(nom, f, dt));
    if (f.dossier) continue;
    for await (const morceau of fs.createReadStream(chemin(f), { highWaterMark: 1 << 20 })) {
      await ecrire(morceau);
    }
  }
  const debut = pos;
  let taille = 0;
  for (const c of centrales) { taille += c.length; await ecrire(c); }
  await ecrire(fin(liste.length, taille, debut));
}

module.exports = { crc32, tailleArchive, ecrireArchive };
