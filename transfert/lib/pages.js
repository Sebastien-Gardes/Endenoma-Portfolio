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

const ICONES = {
  dossier: '<svg class="ico ico-dossier" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2h8.4A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>',
  fichier: '<svg class="ico ico-fichier" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3h7l4 4v12.5a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5 19.5v-15A1.5 1.5 0 0 1 6.5 3zM13 3v4.5h4.5"/></svg>',
  chevron: '<svg class="ico ico-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 10l4 4 4-4"/></svg>',
};

/* Range les fichiers en arborescence de dossiers / sous-dossiers. */
function arbre(fichiers) {
  const racine = { dossiers: new Map(), fichiers: [] };
  for (const f of fichiers) {
    const parts = f.name.split('/');
    let n = racine;
    for (const p of parts.slice(0, -1)) {
      if (!n.dossiers.has(p)) n.dossiers.set(p, { nom: p, dossiers: new Map(), fichiers: [] });
      n = n.dossiers.get(p);
    }
    n.fichiers.push({ f, nom: parts[parts.length - 1] });
  }
  (function compter(n) {
    n.nb = n.fichiers.length;
    n.poids = n.fichiers.reduce((s, x) => s + x.f.size, 0);
    for (const d of n.dossiers.values()) { compter(d); n.nb += d.nb; n.poids += d.poids; }
  })(racine);
  return racine;
}

/* Liste HTML de l'arborescence : dossiers dépliables (<details>, sans JavaScript). */
function listeArbre(n, id, profondeur = 0) {
  let h = '';
  for (const d of n.dossiers.values()) {
    const ouvert = profondeur === 0 || d.nb <= 40;
    h += `<li class="dossier-ligne"><details${ouvert ? ' open' : ''}><summary>${ICONES.chevron}${ICONES.dossier}<span class="nom">${esc(d.nom)}</span><span class="poids">${d.nb} fichier${d.nb > 1 ? 's' : ''} · ${esc(poids(d.poids))}</span></summary><ul class="fichiers sous">${listeArbre(d, id, profondeur + 1)}</ul></details></li>`;
  }
  for (const { f, nom } of n.fichiers) {
    h += `<li>${ICONES.fichier}<span class="nom" title="${esc(f.name)}">${esc(nom)}</span><span class="poids">${esc(poids(f.size))}</span><a class="btn btn-sec btn-mini" href="/d/${id}/f/${f.id}" download>Télécharger</a></li>`;
  }
  return h;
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
    <div><label for="client">Client (facultatif)</label><input id="client" maxlength="120" placeholder="Ex. Maison Dupont" autocomplete="off"></div>
    <div><label for="reference">Référence devis / projet (facultatif)</label><input id="reference" maxlength="120" placeholder="Ex. D-2026-014" autocomplete="off"></div>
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
  const lignes = listeArbre(arbre(e.fichiers), e.id);
  return gabarit({
    titre: e.titre || 'Vos fichiers',
    scripts: ['/static/client.js'],
    corps: `<section class="verre">
  <p class="surtitre">// Fichiers de ENDENOMA Studio</p>
  <h1>${e.titre ? esc(e.titre) : 'Vos <span>fichiers</span>'}</h1>
  <p class="discret">${e.fichiers.length} fichier${e.fichiers.length > 1 ? 's' : ''} · ${esc(poids(total))} · disponible jusqu'au ${esc(dateFr(e.expireLe))}</p>
  ${e.message ? `<div class="message">${esc(e.message)}</div>` : ''}
  <ul class="fichiers">${lignes}</ul>
  ${e.fichiers.length > 1 || e.fichiers[0].name.includes('/') ? `<div class="actions"><a class="btn" href="/d/${e.id}/zip" download>Tout télécharger (.zip)</a></div>` : `<div class="actions"><a class="btn" href="/d/${e.id}/f/${e.fichiers[0].id}" download>Télécharger</a></div>`}
</section>
<div class="jeu cache" id="jeu" role="dialog" aria-modal="true" aria-labelledby="jeu-titre">
  <div class="jeu-boite verre">
    <p class="surtitre">// Téléchargement lancé</p>
    <h2 id="jeu-titre">Tes fichiers sont <span>en route</span></h2>
    <canvas id="ecran" width="192" height="64" aria-label="Animation : un fichier fonce dans l'espace en esquivant astéroïdes, pizzas, chats et fromages"></canvas>
    <div class="jeu-infos"><span id="jeu-mode">Pilote automatique</span><button type="button" class="btn-son" id="jeu-son" aria-pressed="false" aria-label="Activer la musique" title="Musique"><svg class="son-off" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg><svg class="son-on" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19.5 5.5a9 9 0 0 1 0 13"/></svg></button><span id="jeu-score">0 objet esquivé</span></div>
    <p class="discret">Le téléchargement continue dans ton navigateur. Pour jouer en attendant : flèches ↑ ↓ ou touche le haut / le bas de l'écran.</p>
    <div class="actions"><button class="btn btn-sec btn-mini" type="button" id="jeu-fermer">Fermer</button></div>
  </div>
</div>`,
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
