'use strict';
/* Pages HTML rendues côté serveur. Tout texte variable passe par esc(). */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* Empreinte du fichier ajoutée à l'URL (?v=…) : après une mise à jour, les
   navigateurs (Safari surtout) rechargent le nouveau script au lieu de garder l'ancien en cache. */
const VERSIONS = {};
function versionne(url) {
  if (!VERSIONS[url]) {
    try {
      const contenu = fs.readFileSync(path.join(__dirname, '..', url));
      VERSIONS[url] = `${url}?v=${crypto.createHash('sha1').update(contenu).digest('hex').slice(0, 10)}`;
    } catch { VERSIONS[url] = url; }
  }
  return VERSIONS[url];
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function poids(o) {
  if (o < 1024) return `${o} o`;
  const u = ['Ko', 'Mo', 'Go', 'To'];
  let v = o, i = -1;
  do { v /= 1024; i++; } while (v >= 1024 && i < u.length - 1);
  return `${v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${u[i]}`;
}

function dateFr(ms) {
  return new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
}

/* « Rushes/Jour 1/A001.mov » : le dossier en discret, le nom en clair. */
function nomAffiche(chemin) {
  const i = chemin.lastIndexOf('/');
  return i < 0 ? esc(chemin) : `<span class="dossier">${esc(chemin.slice(0, i + 1))}</span>${esc(chemin.slice(i + 1))}`;
}

function gabarit({ titre, corps, scripts = [] }) {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="same-origin">
<title>${esc(titre)} · ENDENOMA Transfert</title>
<link rel="icon" href="https://endenoma.studio/favicon.ico">
<link rel="stylesheet" href="${versionne('/static/style.css')}">
</head>
<body>
<header class="haut"><a class="logo" href="https://endenoma.studio">ENDENOMA<span>.STUDIO</span><small>TRANSFERT</small></a></header>
<main class="page">
${corps}
<p class="pied">Envoyé avec ENDENOMA Transfert · <a href="https://endenoma.studio">endenoma.studio</a></p>
</main>
${scripts.map((s) => `<script src="${versionne(s)}" defer></script>`).join('\n')}
</body>
</html>`;
}

function pageConnexion(erreur) {
  return gabarit({
    titre: 'Connexion',
    corps: `<section class="verre etroit">
  <p class="surtitre">// Espace studio</p>
  <h1>Connexion</h1>
  ${erreur ? `<p class="erreur">${esc(erreur)}</p>` : ''}
  <form method="post" action="/connexion">
    <label for="u">Identifiant</label>
    <input id="u" name="utilisateur" autocomplete="username" required>
    <div class="espace"></div>
    <label for="p">Mot de passe</label>
    <input id="p" name="motdepasse" type="password" autocomplete="current-password" required>
    <div class="actions"><button class="btn" type="submit">Se connecter</button></div>
  </form>
</section>`,
  });
}

function pageAdmin({ joursDefaut, joursMax, maxTotal }) {
  const options = [1, 3, 7, 14, 30].filter((j) => j <= joursMax)
    .map((j) => `<option value="${j}"${j === joursDefaut ? ' selected' : ''}>${j} jour${j > 1 ? 's' : ''}</option>`).join('');
  return gabarit({
    titre: 'Nouvel envoi',
    scripts: ['/static/admin.js'],
    corps: `<section class="verre" id="envoi" data-max="${maxTotal}">
  <p class="surtitre">// Nouvel envoi</p>
  <h1>Envoyer des <span>fichiers</span></h1>
  <p class="discret">Jusqu'à ${esc(poids(maxTotal))} par envoi. Le lien expire automatiquement.</p>
  <div class="zone" id="zone" tabindex="0" role="button" aria-label="Choisir des fichiers">
    <strong>Glisse tes fichiers ou dossiers ici</strong>
    <span class="discret">ou clique pour choisir des fichiers · <button type="button" class="lien-texte" id="btn-dossier">choisir un dossier</button></span>
  </div>
  <input type="file" id="choix" multiple class="cache">
  <input type="file" id="choix-dossier" webkitdirectory multiple class="cache">
  <ul class="fichiers" id="liste"></ul>
  <div class="grille">
    <div class="large"><label for="titre">Titre (facultatif)</label><input id="titre" maxlength="120" placeholder="Ex. Montage final — Maison Dupont"></div>
    <div class="large"><label for="message">Message pour le client (facultatif)</label><textarea id="message" maxlength="2000" placeholder="Bonjour, voici les fichiers…"></textarea></div>
    <div><label for="jours">Disponible pendant</label><select id="jours">${options}</select></div>
    <div><label for="mdp">Mot de passe (facultatif)</label><input id="mdp" type="text" autocomplete="off" placeholder="Laisser vide pour aucun"></div>
  </div>
  <div class="barre" id="barre" aria-hidden="true"><i></i></div>
  <p class="etat" id="etat" aria-live="polite"></p>
  <div class="actions"><button class="btn" id="envoyer" disabled>Envoyer</button><button class="btn btn-sec cache" id="nouveau">Nouvel envoi</button></div>
  <div class="cache" id="resultat">
    <p class="ok pret">Envoi prêt. Partage ce lien avec ton client :</p>
    <div class="lien"><input id="lien" readonly><button class="btn btn-mini" id="copier">Copier</button></div>
  </div>
</section>
<h2>Envois en cours</h2>
<section class="verre tableau"><table>
  <thead><tr><th>Envoi</th><th>Taille</th><th>Expire le</th><th>Téléch.</th><th></th></tr></thead>
  <tbody id="historique"><tr><td colspan="5" class="discret">Chargement…</td></tr></tbody>
</table></section>
<div class="actions"><form method="post" action="/deconnexion"><button class="btn btn-sec btn-mini" type="submit">Se déconnecter</button></form></div>`,
  });
}

function pageTelechargement(e) {
  const total = e.fichiers.reduce((s, f) => s + f.size, 0);
  const lignes = e.fichiers.map((f) => `<li><span class="nom" title="${esc(f.name)}">${nomAffiche(f.name)}</span><span class="poids">${esc(poids(f.size))}</span><a class="btn btn-sec btn-mini" href="/d/${e.id}/f/${f.id}" download>Télécharger</a></li>`).join('');
  return gabarit({
    titre: e.titre || 'Vos fichiers',
    corps: `<section class="verre">
  <p class="surtitre">// Fichiers de ENDENOMA Studio</p>
  <h1>${e.titre ? esc(e.titre) : 'Vos <span>fichiers</span>'}</h1>
  <p class="discret">${e.fichiers.length} fichier${e.fichiers.length > 1 ? 's' : ''} · ${esc(poids(total))} · disponible jusqu'au ${esc(dateFr(e.expireLe))}</p>
  ${e.message ? `<div class="message">${esc(e.message)}</div>` : ''}
  <ul class="fichiers">${lignes}</ul>
  ${e.fichiers.length > 1 || e.fichiers[0].name.includes('/') ? `<div class="actions"><a class="btn" href="/d/${e.id}/zip" download>Tout télécharger (.zip)</a></div>` : `<div class="actions"><a class="btn" href="/d/${e.id}/f/${e.fichiers[0].id}" download>Télécharger</a></div>`}
</section>`,
  });
}

function pageMotDePasse(e, erreur) {
  return gabarit({
    titre: 'Fichiers protégés',
    corps: `<section class="verre etroit">
  <p class="surtitre">// Fichiers de ENDENOMA Studio</p>
  <h1>Fichiers <span>protégés</span></h1>
  <p class="discret">Saisissez le mot de passe communiqué avec ce lien.</p>
  ${erreur ? `<p class="erreur">${esc(erreur)}</p>` : ''}
  <form method="post" action="/d/${e.id}/deverrouiller">
    <label for="p">Mot de passe</label>
    <input id="p" name="motdepasse" type="password" required autofocus>
    <div class="actions"><button class="btn" type="submit">Accéder aux fichiers</button></div>
  </form>
</section>`,
  });
}

function pageIntrouvable() {
  return gabarit({
    titre: 'Lien expiré',
    corps: `<section class="verre etroit">
  <p class="surtitre">// Lien indisponible</p>
  <h1>Lien <span>expiré</span></h1>
  <p>Ce lien n'existe pas ou n'est plus disponible : les fichiers sont supprimés automatiquement après leur date d'expiration.</p>
  <p class="discret">Besoin des fichiers ? Écrivez à <a href="mailto:contact@endenoma.studio">contact@endenoma.studio</a>.</p>
</section>`,
  });
}

module.exports = { pageConnexion, pageAdmin, pageTelechargement, pageMotDePasse, pageIntrouvable, poids, esc };
