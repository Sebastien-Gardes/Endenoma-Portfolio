/* ENDENOMA Transfert — espace studio : dépôt, envoi par morceaux, historique. */
(function () {
  'use strict';
  var MORCEAU = 8 * 1024 * 1024;   // 8 Mo par requête (même valeur que le serveur)
  var PARALLELE = 4;               // morceaux envoyés en même temps
  var $ = function (id) { return document.getElementById(id); };
  var zone = $('zone'), choix = $('choix'), choixDossier = $('choix-dossier'), liste = $('liste'), bouton = $('envoyer');
  var etat = $('etat'), barre = $('barre').firstElementChild, max = Number($('envoi').dataset.max);
  var fichiers = [], enCours = false;

  function poids(o) {
    if (o < 1024) return o + ' o';
    var u = ['Ko', 'Mo', 'Go', 'To'], v = o, i = -1;
    do { v /= 1024; i++; } while (v >= 1024 && i < u.length - 1);
    return v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 }) + ' ' + u[i];
  }
  function duree(s) {
    if (!isFinite(s) || s < 0) return '';
    if (s < 60) return Math.ceil(s) + ' s';
    if (s < 3600) return Math.round(s / 60) + ' min';
    return Math.floor(s / 3600) + ' h ' + Math.round((s % 3600) / 60) + ' min';
  }
  function texte(el, t) { el.textContent = t; return el; }
  function total() { return fichiers.reduce(function (s, f) { return s + f.size; }, 0); }
  /* Nom envoyé : chemin dans le dossier glissé, sinon nom du fichier. */
  function nomDe(f) { return f.chemin || f.webkitRelativePath || f.name; }
  /* Fichiers système à ne pas envoyer (.DS_Store, Thumbs.db…). */
  function ignore(nom) { return /^\./.test(nom) || /^(Thumbs\.db|desktop\.ini|Icon\r)$/i.test(nom); }

  /* Arborescence : { dossiers: {nom: nœud}, ordre: [noms], fichiers: [{i, nom, f}] }. */
  function arbre(liste) {
    var racine = { dossiers: {}, ordre: [], fichiers: [], chemin: '' };
    liste.forEach(function (f, i) {
      var parts = nomDe(f).split('/'), n = racine;
      for (var k = 0; k < parts.length - 1; k++) {
        var p = parts[k];
        if (!n.dossiers[p]) { n.dossiers[p] = { nom: p, dossiers: {}, ordre: [], fichiers: [], chemin: n.chemin + p + '/' }; n.ordre.push(p); }
        n = n.dossiers[p];
      }
      n.fichiers.push({ i: i, nom: parts[parts.length - 1], f: f });
    });
    (function compter(n) {
      n.nb = n.fichiers.length; n.poids = n.fichiers.reduce(function (s, x) { return s + x.f.size; }, 0); n.indices = n.fichiers.map(function (x) { return x.i; });
      n.ordre.forEach(function (p) { var d = compter(n.dossiers[p]); n.nb += d.nb; n.poids += d.poids; n.indices = n.indices.concat(d.indices); });
      return n;
    })(racine);
    return racine;
  }
  var ouverts = {};   // dossiers dépliés / repliés par l'utilisateur (gardé entre deux affichages)
  function icone(type) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ico ico-' + type); s.setAttribute('aria-hidden', 'true');
    var d = { dossier: 'M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2h8.4A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
      fichier: 'M6.5 3h7l4 4v12.5a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5 19.5v-15A1.5 1.5 0 0 1 6.5 3zM13 3v4.5h4.5',
      chevron: 'M8 10l4 4 4-4' }[type];
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', d); s.appendChild(path);
    return s;
  }
  function boutonRetirer(indices) {
    var x = texte(document.createElement('button'), 'Retirer');
    x.className = 'btn btn-sec btn-mini'; x.type = 'button';
    x.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var hors = {}; indices.forEach(function (i) { hors[i] = 1; });
      fichiers = fichiers.filter(function (_, j) { return !hors[j]; });
      afficher();
    });
    return x;
  }
  function rendre(n, ul, profondeur) {
    n.ordre.forEach(function (p) {
      var d = n.dossiers[p];
      var li = document.createElement('li'); li.className = 'dossier-ligne';
      var det = document.createElement('details');
      det.open = d.chemin in ouverts ? ouverts[d.chemin] : (profondeur === 0 || d.nb <= 40);
      det.addEventListener('toggle', function () { ouverts[d.chemin] = det.open; });
      var sum = document.createElement('summary');
      sum.appendChild(icone('chevron')); sum.appendChild(icone('dossier'));
      sum.appendChild(texte(document.createElement('span'), d.nom)).className = 'nom';
      sum.appendChild(texte(document.createElement('span'), d.nb + ' fichier' + (d.nb > 1 ? 's' : '') + ' · ' + poids(d.poids))).className = 'poids';
      if (!enCours) sum.appendChild(boutonRetirer(d.indices));
      det.appendChild(sum);
      var sous = document.createElement('ul'); sous.className = 'fichiers sous';
      rendre(d, sous, profondeur + 1);
      det.appendChild(sous); li.appendChild(det); ul.appendChild(li);
    });
    var MAX = 300;
    n.fichiers.slice(0, MAX).forEach(function (x) {
      var li = document.createElement('li');
      li.appendChild(icone('fichier'));
      var nom = texte(document.createElement('span'), x.nom); nom.className = 'nom'; nom.title = nomDe(x.f); li.appendChild(nom);
      li.appendChild(texte(document.createElement('span'), poids(x.f.size))).className = 'poids';
      if (!enCours) li.appendChild(boutonRetirer([x.i]));
      ul.appendChild(li);
    });
    if (n.fichiers.length > MAX) {
      var plus = texte(document.createElement('li'), '… et ' + (n.fichiers.length - MAX) + ' autres fichiers');
      plus.className = 'discret'; ul.appendChild(plus);
    }
  }

  function afficher() {
    liste.innerHTML = '';
    rendre(arbre(fichiers), liste, 0);
    var t = total();
    bouton.disabled = enCours || !fichiers.length || t > max;
    if (!enCours) {
      etat.className = 'etat' + (t > max ? ' erreur' : '');
      texte(etat, fichiers.length ? (fichiers.length + ' fichier' + (fichiers.length > 1 ? 's' : '') + ' · ' + poids(t) + (t > max ? ' — dépasse la limite de ' + poids(max) : '')) : '');
    }
  }
  function ajouter(liste) {
    for (var i = 0; i < liste.length; i++) {
      var f = liste[i];
      if (!ignore(f.name)) fichiers.push(f);
    }
    afficher();
  }

  /* Parcourt un dossier glissé, sous-dossiers compris, en gardant le chemin
     relatif de chaque fichier (« Rushes/Jour 1/A001.mov »). */
  function lireEntree(entree, chemin, sortie) {
    return new Promise(function (ok) {
      if (ignore(entree.name)) return ok();
      if (entree.isFile) {
        entree.file(function (f) { f.chemin = chemin + entree.name; sortie.push(f); ok(); }, function () { ok(); });
      } else if (entree.isDirectory) {
        var lecteur = entree.createReader(), enfants = [];
        (function lot() {
          // readEntries rend les éléments par paquets : on relit jusqu'au paquet vide
          lecteur.readEntries(function (paquet) {
            if (!paquet.length) {
              Promise.all(enfants.map(function (c) { return lireEntree(c, chemin + entree.name + '/', sortie); })).then(ok);
            } else { enfants = enfants.concat([].slice.call(paquet)); lot(); }
          }, function () { ok(); });
        })();
      } else ok();
    });
  }

  $('btn-dossier').addEventListener('click', function (e) {
    e.stopPropagation(); e.preventDefault();
    if (!enCours) choixDossier.click();
  });
  zone.addEventListener('click', function (e) {
    if (enCours || (e.target && e.target.closest && e.target.closest('#btn-dossier'))) return;
    choix.click();
  });
  choixDossier.addEventListener('change', function () { ajouter(choixDossier.files); choixDossier.value = ''; });
  zone.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && !enCours) { e.preventDefault(); choix.click(); } });
  choix.addEventListener('change', function () { ajouter(choix.files); choix.value = ''; });
  ['dragenter', 'dragover'].forEach(function (t) { zone.addEventListener(t, function (e) { e.preventDefault(); zone.classList.add('survol'); }); });
  ['dragleave', 'drop'].forEach(function (t) { zone.addEventListener(t, function (e) { e.preventDefault(); zone.classList.remove('survol'); }); });
  zone.addEventListener('drop', function (e) {
    if (enCours || !e.dataTransfer) return;
    var items = e.dataTransfer.items;
    // Les entrées doivent être lues pendant l'événement : on les récupère d'abord.
    var entrees = [];
    if (items) for (var k = 0; k < items.length; k++) {
      var it = items[k];
      if (it.kind !== 'file') continue;
      var en = it.webkitGetAsEntry ? it.webkitGetAsEntry() : (it.getAsEntry ? it.getAsEntry() : null);
      if (en) entrees.push(en);
    }
    if (!entrees.some(function (x) { return x.isDirectory; })) {
      // Sans lecture de dossier possible, un dossier arrive comme un « fichier » vide : on le refuse.
      var vrais = [].filter.call(e.dataTransfer.files, function (f) { return f.size > 0 || f.type; });
      if (vrais.length < e.dataTransfer.files.length) {
        ajouter(vrais);
        etat.className = 'etat erreur';
        texte(etat, 'Ce navigateur ne peut pas lire ce dossier par glisser-déposer : utilise « choisir un dossier ».');
        return;
      }
      ajouter(e.dataTransfer.files); return;
    }
    texte(etat, 'Lecture des dossiers…');
    var trouves = [];
    Promise.all(entrees.map(function (x) { return lireEntree(x, '', trouves); })).then(function () {
      trouves.forEach(function (f) { fichiers.push(f); });
      afficher();
    });
  });

  function api(methode, url, corps, brut) {
    return fetch(url, {
      method: methode, credentials: 'same-origin',
      headers: brut ? { 'Content-Type': 'application/octet-stream' } : { 'Content-Type': 'application/json' },
      body: brut ? corps : (corps ? JSON.stringify(corps) : undefined),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) { location.reload(); throw new Error('session expirée'); }
        return { statut: r.status, corps: j };
      });
    });
  }
  var attendre = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* Envoie un morceau ; en cas de coupure, on réessaie (un morceau déjà reçu
     est simplement ignoré par le serveur, on peut donc le renvoyer sans risque). */
  function envoyerMorceau(id, fid, f, debut) {
    var essais = 0, morceau = f.slice(debut, Math.min(debut + MORCEAU, f.size));
    function essai() {
      return api('PUT', '/api/envois/' + id + '/fichiers/' + fid + '?decalage=' + debut, morceau, true)
        .then(function (r) {
          if (r.statut === 200) return;
          if (r.statut >= 500 && ++essais <= 8) return attendre(Math.min(30000, 1000 * Math.pow(2, essais))).then(essai);
          throw new Error(r.corps.erreur || ('erreur ' + r.statut));
        }, function (err) {
          if (++essais > 8) throw err;
          texte(etat, 'Connexion perdue, reprise dans quelques secondes…');
          return attendre(Math.min(30000, 1000 * Math.pow(2, essais))).then(essai);
        });
    }
    return essai();
  }

  bouton.addEventListener('click', function () {
    if (!fichiers.length || enCours) return;
    enCours = true; afficher();
    var t = total(), debut = Date.now(), envoye = 0;
    etat.className = 'etat';
    function avance() {
      var s = (Date.now() - debut) / 1000, vitesse = envoye / Math.max(s, 0.5);
      barre.style.width = (t ? (envoye / t) * 100 : 100) + '%';
      texte(etat, poids(envoye) + ' / ' + poids(t) + ' · ' + poids(vitesse) + '/s' + (envoye < t ? ' · encore ' + duree((t - envoye) / vitesse) : ''));
    }
    var id;
    api('POST', '/api/envois', { titre: $('titre').value, message: $('message').value, jours: $('jours').value, motDePasse: $('mdp').value, client: $('client').value, reference: $('reference').value })
      .then(function (r) {
        if (r.statut !== 201) throw new Error(r.corps.erreur || 'création impossible');
        id = r.corps.id;
        // File d'attente : chaque morceau de chaque fichier, dans l'ordre.
        var taches = [];
        fichiers.forEach(function (f, n) {
          var nb = Math.ceil(f.size / MORCEAU);
          if (!nb) taches.push({ n: n, debut: -1 });   // fichier vide : juste le déclarer
          for (var k = 0; k < nb; k++) taches.push({ n: n, debut: k * MORCEAU });
        });
        // Les fichiers sont déclarés au serveur un par un, dans l'ordre de la liste.
        var declares = {}, chaineDecl = Promise.resolve();
        function declarer(n) {
          if (!declares[n]) {
            var f = fichiers[n];
            declares[n] = chaineDecl = chaineDecl.then(function () {
              return api('POST', '/api/envois/' + id + '/fichiers', { nom: nomDe(f), taille: f.size });
            }).then(function (r) {
              if (r.statut !== 201) throw new Error(r.corps.erreur || 'fichier refusé');
              return r.corps.id;
            });
          }
          return declares[n];
        }
        // PARALLELE ouvriers prennent les morceaux un à un dans la file.
        var suivant = 0, arret = false;
        function ouvrier() {
          if (arret || suivant >= taches.length) return Promise.resolve();
          var tache = taches[suivant++], f = fichiers[tache.n];
          return declarer(tache.n).then(function (fid) {
            if (tache.debut < 0) return;
            return envoyerMorceau(id, fid, f, tache.debut).then(function () {
              envoye += Math.min(MORCEAU, f.size - tache.debut); avance();
            });
          }).then(ouvrier, function (err) { arret = true; throw err; });
        }
        var ouvriers = [];
        for (var o = 0; o < PARALLELE; o++) ouvriers.push(ouvrier());
        return Promise.all(ouvriers);
      })
      .then(function () { return api('POST', '/api/envois/' + id + '/finaliser'); })
      .then(function (r) {
        if (r.statut !== 200) throw new Error(r.corps.erreur || 'finalisation impossible');
        barre.style.width = '100%';
        etat.className = 'etat ok';
        texte(etat, 'Terminé : ' + poids(t) + ' envoyés.');
        $('lien').value = r.corps.lien;
        $('resultat').classList.remove('cache');
        $('nouveau').classList.remove('cache');
        bouton.classList.add('cache');
        historique();
      })
      .catch(function (err) {
        enCours = false; afficher();
        etat.className = 'etat erreur';
        texte(etat, 'Échec : ' + err.message + '. Tu peux relancer l’envoi.');
        if (id) api('DELETE', '/api/envois/' + id);
      });
  });

  $('nouveau').addEventListener('click', function () {
    fichiers = []; enCours = false;
    ['titre', 'message', 'mdp', 'client', 'reference'].forEach(function (k) { $(k).value = ''; });
    $('resultat').classList.add('cache'); $('nouveau').classList.add('cache'); bouton.classList.remove('cache');
    barre.style.width = '0'; afficher();
  });

  function copier(valeur, btn) {
    var fin = function () { var t = btn.textContent; btn.textContent = 'Copié ✓'; setTimeout(function () { btn.textContent = t; }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(valeur).then(fin, fin);
    else { var i = document.createElement('input'); i.value = valeur; document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); fin(); }
  }
  $('copier').addEventListener('click', function () { copier($('lien').value, this); });

  function historique() {
    var corps = $('historique');
    api('GET', '/api/envois').then(function (r) {
      corps.innerHTML = '';
      if (!r.corps.length) {
        var tr = document.createElement('tr'), td = texte(document.createElement('td'), 'Aucun envoi en cours.');
        td.colSpan = 5; td.className = 'discret'; tr.appendChild(td); corps.appendChild(tr); return;
      }
      r.corps.forEach(function (e) {
        var tr = document.createElement('tr');
        var nom = document.createElement('td');
        nom.appendChild(texte(document.createElement('strong'), e.titre || e.noms[0] || e.id));
        nom.appendChild(document.createElement('br'));
        nom.appendChild(texte(document.createElement('span'), (e.client ? e.client + (e.reference ? ' (' + e.reference + ')' : '') + ' · ' : '') + e.nb + ' fichier' + (e.nb > 1 ? 's' : '') + (e.protege ? ' · protégé' : ''))).className = 'discret';
        tr.appendChild(nom);
        tr.appendChild(texte(document.createElement('td'), poids(e.taille)));
        tr.appendChild(texte(document.createElement('td'), new Date(e.expireLe).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })));
        var dl = document.createElement('td');
        dl.appendChild(texte(document.createElement('span'), e.telechargements ? String(e.telechargements) : 'Non')).className = 'puce ' + (e.telechargements ? 'puce-ok' : 'puce-att');
        if (e.dernierTelechargement) {
          dl.appendChild(document.createElement('br'));
          dl.appendChild(texte(document.createElement('span'), 'le ' + new Date(e.dernierTelechargement).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + ' à ' + new Date(e.dernierTelechargement).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))).className = 'discret';
        }
        tr.appendChild(dl);
        var act = document.createElement('td');
        var c = texte(document.createElement('button'), 'Copier le lien'); c.className = 'btn btn-sec btn-mini';
        c.addEventListener('click', function () { copier(e.lien, c); });
        var s = texte(document.createElement('button'), 'Supprimer'); s.className = 'btn btn-sec btn-mini';
        s.addEventListener('click', function () {
          if (confirm('Supprimer cet envoi ? Le lien ne fonctionnera plus.')) api('DELETE', '/api/envois/' + e.id).then(historique);
        });
        act.appendChild(c); act.appendChild(document.createTextNode(' ')); act.appendChild(s);
        tr.appendChild(act);
        corps.appendChild(tr);
      });
    });
  }
  historique();
  afficher();
})();
