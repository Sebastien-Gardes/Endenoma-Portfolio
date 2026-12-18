/* ENDENOMA Transfert — page client : pendant le téléchargement, un petit fichier
   en pixel art file dans l'espace en esquivant astéroïdes, pizzas, chats et
   fromages. Pilote automatique par défaut ; flèches / toucher pour jouer. */
(function () {
  'use strict';
  var jeu = document.getElementById('jeu'), ecran = document.getElementById('ecran');
  if (!jeu || !ecran) return;
  var ctx = ecran.getContext('2d');
  var L = ecran.width, H = ecran.height;          // 192 × 64 pixels « rétro » (moins large sur téléphone)
  var scoreEl = document.getElementById('jeu-score'), modeEl = document.getElementById('jeu-mode');
  var calme = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── Sprites : une lettre = une couleur, « . » = transparent ── */
  var COULEURS = {
    W: '#f4f4f4', g: '#b9b9c6', K: '#8d8da0', M: '#FA06F2', B: '#14101c',
    A: '#9a93a8', a: '#5f5870', Y: '#f6c945', h: '#c99a1e', R: '#e0413a', C: '#c47a2c',
    O: '#f29a3a', o: '#c46a16', P: '#ff8fc8', V: '#39B54A',
  };
  var SPRITES = {
    fichier: [
      'WWWWWWWg...',
      'WWWWWWWgg..',
      'WWWWWWWggg.',
      'WWWWWWWWWWW',
      'WMMMMMMMMMW',
      'WWBWWWWBWWW',
      'WWBWWWWBWWW',
      'WWWWWWWWWWW',
      'WKKKKKKKWWW',
      'WWWWWWWWWWW',
      'WKKKKKWWWWW',
      'WWWWWWWWWWW',
    ],
    asteroide: [
      '...AAAA...',
      '.AAaAAAAA.',
      'AAAAAAaAAA',
      'AaAAAAAAAA',
      'AAAAAaAAaA',
      'AAAaAAAAAA',
      '.AAAAAaAA.',
      '...AAAA...',
    ],
    pizza: [
      '........CC',
      '......YYCC',
      '.....YRYCC',
      '...YYYYYCC',
      '..YRYYRYCC',
      'YYYYYYYYCC',
      '..YYYRYYCC',
      '...YRYYYCC',
      '.....YYYCC',
      '......YYCC',
      '........CC',
    ],
    chat: [
      '.O...O......',
      '.OO.OO......',
      '.OOOOO......',
      'OBOOBOO.....',
      'OOOPOOOOOOO.',
      '.OOOOOoOoOOO',
      '..OOOOOOOOOO',
      '..OO.OO.OO.O',
      '..o..o..o..O',
    ],
    fromage: [
      '......YYYY',
      '....YYYYYY',
      '..YYYhYYYY',
      'YYYYYYYYYY',
      'YhYYYYYhYY',
      'YYYYhYYYYY',
      'YYYYYYYYYY',
    ],
  };
  // Chaque sprite est pré-dessiné une fois sur un petit canvas.
  var IMG = {};
  Object.keys(SPRITES).forEach(function (k) {
    var lignes = SPRITES[k], c = document.createElement('canvas');
    c.width = lignes[0].length; c.height = lignes.length;
    var x = c.getContext('2d');
    lignes.forEach(function (l, y) {
      for (var i = 0; i < l.length; i++) {
        if (l[i] === '.') continue;
        x.fillStyle = COULEURS[l[i]]; x.fillRect(i, y, 1, 1);
      }
    });
    IMG[k] = c;
  });
  var OBJETS = ['asteroide', 'asteroide', 'pizza', 'chat', 'fromage'];

  /* ── État ── */
  var VOIES = [14, 32, 50];                  // trois couloirs (centre vertical)
  var heros, objets, etoiles, vitesse, distance, esquives, prochain, auto, derniereAction, flash, invincible, secousse, fil, actif = false, avant = 0;

  function init() {
    heros = { x: 26, y: VOIES[1], voie: 1 };
    objets = []; vitesse = 70; distance = 0; esquives = 0; prochain = 0.6;
    auto = true; derniereAction = 0; flash = 0; invincible = 0; secousse = 0; fil = [];
    etoiles = [];
    for (var i = 0; i < 40; i++) etoiles.push({ x: Math.random() * L, y: Math.random() * H, p: 0.2 + Math.random() * 0.8 });
    majTextes();
  }

  function majTextes() {
    if (scoreEl) scoreEl.textContent = esquives + ' objet' + (esquives > 1 ? 's' : '') + ' esquivé' + (esquives > 1 ? 's' : '');
    if (modeEl) modeEl.textContent = auto ? 'Pilote automatique' : 'À toi de jouer';
  }

  /* Nouvelle vague : un ou deux objets, jamais les trois couloirs bloqués. */
  function vague() {
    var libres = [0, 1, 2].sort(function () { return Math.random() - 0.5; });
    var n = Math.random() < 0.35 ? 2 : 1;
    for (var i = 0; i < n; i++) {
      var type = OBJETS[Math.floor(Math.random() * OBJETS.length)], img = IMG[type];
      objets.push({ type: type, x: L + 4 + i * 6, y: VOIES[libres[i]] - img.height / 2, voie: libres[i], w: img.width, h: img.height,
        tourne: type === 'asteroide' ? (Math.random() - 0.5) * 4 : 0, angle: 0, compte: false, oscille: Math.random() * 6 });
    }
  }

  /* Pilote automatique : rejoint le couloir libre le plus proche. */
  function pilote() {
    var danger = [false, false, false];
    objets.forEach(function (o) {
      var d = o.x - heros.x;
      if (d > -14 && d < 26 + vitesse * 0.35) danger[o.voie] = true;
    });
    if (!danger[heros.voie]) return;
    var choix = [heros.voie - 1, heros.voie + 1, heros.voie - 2, heros.voie + 2].filter(function (v) { return v >= 0 && v < 3 && !danger[v]; });
    if (choix.length) heros.voie = choix[0];
  }

  function touche(o) {
    var hx = heros.x + 1, hy = heros.y - 5, hw = 9, hh = 10;
    return o.x + 1 < hx + hw && o.x + o.w - 1 > hx && o.y + 1 < hy + hh && o.y + o.h - 1 > hy;
  }

  function etape(dt, t) {
    vitesse = Math.min(150, vitesse + dt * 2.5);
    distance += vitesse * dt;
    if (!auto && t - derniereAction > 5000) { auto = true; majTextes(); }
    if (auto) pilote();
    heros.y += (VOIES[heros.voie] - heros.y) * Math.min(1, dt * 14);
    prochain -= dt;
    if (prochain <= 0) { vague(); prochain = 0.55 + Math.random() * 0.6 - Math.min(0.3, vitesse / 600); }
    etoiles.forEach(function (e) { e.x -= vitesse * e.p * dt * 0.6; if (e.x < 0) { e.x += L; e.y = Math.random() * H; } });
    objets.forEach(function (o) {
      o.x -= vitesse * dt; o.angle += o.tourne * dt; o.oscille += dt * 5;
      if (!o.compte && o.x + o.w < heros.x) { o.compte = true; esquives++; majTextes(); }
      if (invincible <= 0 && touche(o)) {
        if (auto) { heros.voie = (o.voie + 1) % 3; }   // ne devrait pas arriver : on s'écarte
        else { flash = 0.25; secousse = 0.3; invincible = 1.2; esquives = 0; majTextes(); }
      }
    });
    objets = objets.filter(function (o) { return o.x > -20; });
    fil.unshift({ x: heros.x, y: heros.y }); if (fil.length > 14) fil.pop();
    flash = Math.max(0, flash - dt); secousse = Math.max(0, secousse - dt); invincible = Math.max(0, invincible - dt);
  }

  function dessiner(t) {
    ctx.save();
    if (secousse > 0) ctx.translate(Math.round((Math.random() - 0.5) * 3), Math.round((Math.random() - 0.5) * 3));
    ctx.fillStyle = '#07040d'; ctx.fillRect(-4, -4, L + 8, H + 8);
    // Étoiles et traits de vitesse
    etoiles.forEach(function (e) {
      ctx.fillStyle = e.p > 0.75 ? '#ffffff' : e.p > 0.45 ? '#8f7bb5' : '#43305f';
      var lg = e.p > 0.75 ? Math.max(1, Math.round(vitesse / 40)) : 1;
      ctx.fillRect(Math.round(e.x), Math.round(e.y), lg, 1);
    });
    // Sol de grille rétro
    ctx.fillStyle = 'rgba(250,6,242,0.22)'; ctx.fillRect(0, H - 2, L, 1);
    var dec = (distance * 0.5) % 12;
    for (var gx = -dec; gx < L; gx += 12) ctx.fillRect(Math.round(gx), H - 1, 1, 1);
    // Traînée du fichier (magenta → vert)
    fil.forEach(function (p, i) {
      if (i % 2) return;
      ctx.fillStyle = i < 6 ? '#FA06F2' : '#39B54A';
      ctx.globalAlpha = 1 - i / fil.length;
      ctx.fillRect(Math.round(p.x - 3 - i * 2), Math.round(p.y - 2 + (i % 4 ? 1 : 0)), 3, 1);
      ctx.fillRect(Math.round(p.x - 2 - i * 2), Math.round(p.y + 2), 2, 1);
    });
    ctx.globalAlpha = 1;
    // Objets
    objets.forEach(function (o) {
      var img = IMG[o.type], y = Math.round(o.y + (o.type === 'chat' ? Math.sin(o.oscille) * 1.5 : 0));
      if (o.tourne) {
        ctx.save(); ctx.translate(Math.round(o.x + o.w / 2), y + o.h / 2);
        ctx.rotate(Math.round(o.angle * 4) / 4 * Math.PI / 2);
        ctx.drawImage(img, -o.w / 2, -o.h / 2); ctx.restore();
      } else ctx.drawImage(img, Math.round(o.x), y);
    });
    // Le fichier héros (clignote quand il est touché)
    if (!(invincible > 0 && Math.floor(t / 80) % 2)) {
      var bob = Math.round(Math.sin(t / 120));
      ctx.drawImage(IMG.fichier, Math.round(heros.x), Math.round(heros.y - 6 + bob));
    }
    if (flash > 0) { ctx.fillStyle = 'rgba(224,65,58,' + (flash * 1.6) + ')'; ctx.fillRect(0, 0, L, H); }
    ctx.restore();
  }

  function boucle(t) {
    if (!actif) return;
    var dt = Math.min(0.05, (t - (avant || t)) / 1000);
    avant = t;
    etape(dt, t); dessiner(t);
    requestAnimationFrame(boucle);
  }

  /* ── Commandes ── */
  function bouger(sens) {
    if (!actif) return;
    auto = false; derniereAction = performance.now(); majTextes();
    heros.voie = Math.max(0, Math.min(2, heros.voie + sens));
  }
  document.addEventListener('keydown', function (e) {
    if (!actif) return;
    if (e.key === 'Escape') return fermer();
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'z') { e.preventDefault(); bouger(-1); }
    if (e.key === 'ArrowDown' || e.key === 's') { e.preventDefault(); bouger(1); }
  });
  ecran.addEventListener('pointerdown', function (e) {
    var r = ecran.getBoundingClientRect();
    bouger(e.clientY - r.top < r.height / 2 ? -1 : 1);
  });


  /* ── Musique chiptune (synthétisée par le navigateur, aucun fichier) ──
     Coupée par défaut ; l'icône haut-parleur l'active. 140 BPM, la mineur :
     arpèges rapides, basse, petite batterie, et une mélodie un tour sur deux. */
  var Musique = (function () {
    var ac = null, maitre = null, bruit = null, minuterie = null, pas = 0, prochainTemps = 0;
    var DOUBLE = 60 / 140 / 4;   // durée d'une double croche
    var ACCORDS = [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]];   // Am F C G
    var ARPEGE = [0, 1, 2, 3, 4, 5, 4, 3, 0, 1, 2, 3, 4, 5, 4, 3];
    var MELODIE = [
      [76, 0, 0, 74, 0, 0, 72, 0, 74, 0, 76, 0, 0, 0, 0, 0],
      [72, 0, 0, 74, 0, 0, 76, 0, 77, 0, 76, 0, 74, 0, 0, 0],
      [76, 0, 0, 79, 0, 0, 76, 0, 74, 0, 72, 0, 0, 0, 0, 0],
      [74, 0, 0, 71, 0, 0, 74, 0, 76, 0, 74, 0, 71, 0, 0, 0],
    ];
    var hz = function (n) { return 440 * Math.pow(2, (n - 69) / 12); };

    function note(t, freq, duree, type, vol, filtre) {
      var o = ac.createOscillator(), g = ac.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + duree);
      var sortie = g;
      if (filtre) { var f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filtre; g.connect(f); sortie = f; }
      o.connect(g); sortie.connect(maitre);
      o.start(t); o.stop(t + duree + 0.02);
    }
    function grosseCaisse(t) {
      var o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
      g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      o.connect(g); g.connect(maitre); o.start(t); o.stop(t + 0.16);
    }
    function souffle(t, duree, vol, type, freq) {
      var s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      s.buffer = bruit; f.type = type; f.frequency.value = freq;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + duree);
      s.connect(f); f.connect(g); g.connect(maitre); s.start(t); s.stop(t + duree + 0.02);
    }
    function jouerPas(i, t) {
      var mesure = Math.floor(i / 16) % 4, k = i % 16, tour = Math.floor(i / 64);
      var a = ACCORDS[mesure], tons = [a[0], a[1], a[2], a[0] + 12, a[1] + 12, a[2] + 12];
      note(t, hz(tons[ARPEGE[k]] + 12), DOUBLE * 0.9, 'square', 0.045);                 // arpège
      if (k % 2 === 0) note(t, hz(a[0] - (k % 4 ? 12 : 24)), DOUBLE * 1.8, 'triangle', 0.22);   // basse
      if (k === 0 || k === 8 || (k === 14 && mesure === 3)) grosseCaisse(t);
      if (k === 4 || k === 12) souffle(t, 0.12, 0.18, 'bandpass', 1800);                  // caisse claire
      if (k % 2 === 1) souffle(t, 0.04, 0.06, 'highpass', 7000);                          // charleston
      if (tour % 2 === 1) {                                                                // mélodie un tour sur deux
        var m = MELODIE[mesure][k];
        if (m) { var n = 1; while (k + n < 16 && !MELODIE[mesure][k + n] && n < 3) n++; note(t, hz(m), DOUBLE * n * 0.95, 'square', 0.07, 2600); }
      }
    }
    function planifier() {
      while (prochainTemps < ac.currentTime + 0.12) { jouerPas(pas, prochainTemps); pas++; prochainTemps += DOUBLE; }
    }
    return {
      demarrer: function () {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        if (!ac) {
          ac = new AC();
          maitre = ac.createGain(); maitre.gain.value = 0.35; maitre.connect(ac.destination);
          bruit = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
          var d = bruit.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        }
        ac.resume();
        pas = 0; prochainTemps = ac.currentTime + 0.05;
        clearInterval(minuterie); minuterie = setInterval(planifier, 25);
        return true;
      },
      arreter: function () {
        clearInterval(minuterie); minuterie = null;
        if (ac) ac.suspend();
      },
    };
  })();
  var boutonSon = document.getElementById('jeu-son');
  function son(actif) {
    boutonSon.setAttribute('aria-pressed', String(actif));
    boutonSon.setAttribute('aria-label', actif ? 'Couper la musique' : 'Activer la musique');
    if (actif) { if (!Musique.demarrer()) son(false); } else Musique.arreter();
  }
  boutonSon.addEventListener('click', function () { son(boutonSon.getAttribute('aria-pressed') !== 'true'); });

  /* ── Ouverture / fermeture ── */
  function ouvrir() {
    jeu.classList.remove('cache');
    // Sur un écran étroit, terrain moins large : les pixels restent gros.
    L = ecran.width = ecran.clientWidth < 560 ? 112 : 192;
    init();
    document.getElementById('jeu-fermer').focus({ preventScroll: true });
    if (calme) { dessiner(0); return; }
    if (!actif) { actif = true; avant = 0; requestAnimationFrame(boucle); }
  }
  function fermer() { actif = false; son(false); jeu.classList.add('cache'); }   // la musique se coupe toujours en sortant
  document.getElementById('jeu-fermer').addEventListener('click', fermer);
  jeu.addEventListener('click', function (e) { if (e.target === jeu) fermer(); });

  // Le téléchargement part normalement ; l'animation s'affiche par-dessus.
  [].forEach.call(document.querySelectorAll('a[download]'), function (a) {
    a.addEventListener('click', function () { setTimeout(ouvrir, 150); });
  });
})();
