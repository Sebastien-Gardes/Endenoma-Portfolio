/* ENDENOMA Transfert — espace studio : dépôt, envoi par morceaux, historique. */
(function () {
  'use strict';
  var MORCEAU = 8 * 1024 * 1024;   // 8 Mo par requête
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

  function afficher() {
    liste.innerHTML = '';
    var MAX_LIGNES = 200;
    fichiers.slice(0, MAX_LIGNES).forEach(function (f, i) {
      var li = document.createElement('li');
      li.appendChild(texte(document.createElement('span'), nomDe(f))).className = 'nom';
      li.appendChild(texte(document.createElement('span'), poids(f.size))).className = 'poids';
      if (!enCours) {
        var x = texte(document.createElement('button'), 'Retirer');
        x.className = 'btn btn-sec btn-mini'; x.type = 'button';
        x.addEventListener('click', function () { fichiers.splice(i, 1); afficher(); });
        li.appendChild(x);
      }
      liste.appendChild(li);
    });
    if (fichiers.length > MAX_LIGNES) {
      var plus = texte(document.createElement('li'), '… et ' + (fichiers.length - MAX_LIGNES) + ' autres fichiers');
      plus.className = 'discret'; liste.appendChild(plus);
    }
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

  /* Envoie un fichier morceau par morceau. En cas de coupure, on réessaie ;
     le serveur indique toujours où reprendre (réponse 409). */
  function envoyerFichier(id, fid, f, avance) {
    var pos = 0, essais = 0;
    function suite() {
      if (pos >= f.size) return Promise.resolve();
      var morceau = f.slice(pos, Math.min(pos + MORCEAU, f.size));
      return api('PUT', '/api/envois/' + id + '/fichiers/' + fid + '?decalage=' + pos, morceau, true)
        .then(function (r) {
          if (r.statut === 200 || r.statut === 409) { pos = r.corps.recu; essais = 0; avance(); return suite(); }
          throw new Error(r.corps.erreur || ('erreur ' + r.statut));
        }, function (err) {
          if (++essais > 8) throw err;
          texte(etat, 'Connexion perdue, reprise dans quelques secondes…');
          return attendre(Math.min(30000, 1000 * Math.pow(2, essais))).then(suite);
        });
    }
    avance.lire = function () { return pos; };
    return suite();
  }

  bouton.addEventListener('click', function () {
    if (!fichiers.length || enCours) return;
    enCours = true; afficher();
    var t = total(), debut = Date.now(), dejaFini = 0, courant = null;
    etat.className = 'etat';
    function avance() {
      var envoye = dejaFini + (courant ? courant.lire() : 0);
      var s = (Date.now() - debut) / 1000, vitesse = envoye / Math.max(s, 0.5);
      barre.style.width = (t ? (envoye / t) * 100 : 100) + '%';
      texte(etat, poids(envoye) + ' / ' + poids(t) + ' · ' + poids(vitesse) + '/s' + (envoye < t ? ' · encore ' + duree((t - envoye) / vitesse) : ''));
    }
    var id;
    api('POST', '/api/envois', { titre: $('titre').value, message: $('message').value, jours: $('jours').value, motDePasse: $('mdp').value })
      .then(function (r) {
        if (r.statut !== 201) throw new Error(r.corps.erreur || 'création impossible');
        id = r.corps.id;
        var chaine = Promise.resolve();
        fichiers.forEach(function (f) {
          chaine = chaine.then(function () {
            return api('POST', '/api/envois/' + id + '/fichiers', { nom: nomDe(f), taille: f.size }).then(function (r) {
              if (r.statut !== 201) throw new Error(r.corps.erreur || 'fichier refusé');
              courant = function () { avance(); };
              return envoyerFichier(id, r.corps.id, f, courant).then(function () { dejaFini += f.size; courant = null; avance(); });
            });
          });
        });
        return chaine;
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
    ['titre', 'message', 'mdp'].forEach(function (k) { $(k).value = ''; });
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
        nom.appendChild(texte(document.createElement('span'), e.nb + ' fichier' + (e.nb > 1 ? 's' : '') + (e.protege ? ' · protégé' : ''))).className = 'discret';
        tr.appendChild(nom);
        tr.appendChild(texte(document.createElement('td'), poids(e.taille)));
        tr.appendChild(texte(document.createElement('td'), new Date(e.expireLe).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })));
        var dl = document.createElement('td');
        dl.appendChild(texte(document.createElement('span'), e.telechargements ? String(e.telechargements) : 'Non')).className = 'puce ' + (e.telechargements ? 'puce-ok' : 'puce-att');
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
