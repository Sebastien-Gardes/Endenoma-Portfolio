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
     Coupée par défaut ; l'icône haut-parleur l'active. 140 BPM, la mineur
     (Am – F – C – G) : nappe d'accords désaccordée, arpèges en onde « pulse »,
     basse doublée, batterie, mélodie harmonisée à la tierce un tour sur deux,
     le tout passé dans un écho stéréo, une réverbération et un compresseur. */
  var Musique = (function () {
    var ac = null, bus = null, envoiEcho = null, envoiReverb = null, bruit = null, pulse = null;
    var minuterie = null, pas = 0, prochainTemps = 0;
    var DOUBLE = 60 / 140 / 4;   // durée d'une double croche
    var ACCORDS = [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]];   // Am F C G
    var ARPEGE = [0, 1, 2, 3, 4, 5, 4, 3, 0, 1, 2, 3, 4, 5, 4, 3];
    var MELODIE = [
      [76, 0, 0, 74, 0, 0, 72, 0, 74, 0, 76, 0, 0, 0, 0, 0],
      [72, 0, 0, 74, 0, 0, 76, 0, 77, 0, 76, 0, 74, 0, 0, 0],
      [76, 0, 0, 79, 0, 0, 76, 0, 74, 0, 72, 0, 0, 0, 0, 0],
      [74, 0, 0, 71, 0, 0, 74, 0, 76, 0, 74, 0, 71, 0, 0, 0],
    ];
    var GAMME = [0, 2, 3, 5, 7, 8, 10];   // la mineur naturel, à partir de la
    var hz = function (n) { return 440 * Math.pow(2, (n - 69) / 12); };
    /* Tierce inférieure dans la gamme (harmonie de la mélodie). */
    function tierceDessous(n) {
      var r = ((n - 57) % 12 + 12) % 12, i = GAMME.indexOf(r);
      if (i < 0) return n - 3;
      var j = i - 2, oct = 0; if (j < 0) { j += 7; oct = -12; }
      return n - r + GAMME[j] + oct;
    }

    function construire() {
      var AC = window.AudioContext || window.webkitAudioContext;
      ac = new AC();
      var comp = ac.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
      var maitre = ac.createGain(); maitre.gain.value = 0.55;
      comp.connect(maitre); maitre.connect(ac.destination);
      bus = ac.createGain(); bus.connect(comp);
      // Écho stéréo (croche pointée) avec réinjection
      var g = ac.createDelay(1), d = ac.createDelay(1), fb = ac.createGain(), pg = ac.createStereoPanner(), pd = ac.createStereoPanner(), filtre = ac.createBiquadFilter();
      g.delayTime.value = DOUBLE * 3; d.delayTime.value = DOUBLE * 3; fb.gain.value = 0.38;
      filtre.type = 'lowpass'; filtre.frequency.value = 3200; pg.pan.value = -0.6; pd.pan.value = 0.6;
      envoiEcho = ac.createGain(); envoiEcho.connect(filtre); filtre.connect(g);
      g.connect(pg); pg.connect(comp); g.connect(d); d.connect(pd); pd.connect(comp); d.connect(fb); fb.connect(g);
      // Réverbération : réponse impulsionnelle de bruit qui décroît (1,6 s)
      var rev = ac.createConvolver(), lg = Math.floor(ac.sampleRate * 1.6), ir = ac.createBuffer(2, lg, ac.sampleRate);
      for (var c = 0; c < 2; c++) { var x = ir.getChannelData(c); for (var i = 0; i < lg; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / lg, 3); }
      rev.buffer = ir; envoiReverb = ac.createGain(); envoiReverb.gain.value = 0.9;
      envoiReverb.connect(rev); rev.connect(comp);
      // Bruit (batterie) et onde « pulse » 25 % (plus riche en harmoniques que le carré)
      bruit = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      var b = bruit.getChannelData(0); for (var k = 0; k < b.length; k++) b[k] = Math.random() * 2 - 1;
      var re = new Float32Array(64), im = new Float32Array(64);
      for (var n = 1; n < 64; n++) re[n] = 2 * Math.sin(n * Math.PI * 0.25) / (n * Math.PI);
      pulse = ac.createPeriodicWave(re, im);
    }

    /* Une voix : plusieurs oscillateurs désaccordés, filtre, enveloppe, panoramique, envois. */
    function voix(t, freq, duree, o) {
      var g = ac.createGain(), f = ac.createBiquadFilter(), p = ac.createStereoPanner();
      f.type = 'lowpass'; f.frequency.setValueAtTime(o.filtre || 8000, t); f.Q.value = o.q || 0.7;
      if (o.balayage) f.frequency.exponentialRampToValueAtTime(o.balayage, t + duree);
      var att = o.attaque || 0.004;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(o.vol, t + att);
      g.gain.setValueAtTime(o.vol, t + Math.max(att, duree * (o.tenue || 0.3)));
      g.gain.exponentialRampToValueAtTime(0.0001, t + duree);
      p.pan.value = o.pan || 0;
      f.connect(g); g.connect(p); p.connect(bus);
      if (o.echo) { var e = ac.createGain(); e.gain.value = o.echo; p.connect(e); e.connect(envoiEcho); }
      if (o.reverb) { var r = ac.createGain(); r.gain.value = o.reverb; p.connect(r); r.connect(envoiReverb); }
      (o.desaccords || [0]).forEach(function (cents) {
        var osc = ac.createOscillator();
        if (o.onde === 'pulse') osc.setPeriodicWave(pulse); else osc.type = o.onde;
        osc.frequency.setValueAtTime(freq, t); osc.detune.value = cents;
        osc.connect(f); osc.start(t); osc.stop(t + duree + 0.05);
      });
    }
    function grosseCaisse(t) {
      var o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.connect(g); g.connect(bus); o.start(t); o.stop(t + 0.2);
    }
    function souffle(t, duree, vol, type, freq, reverb) {
      var s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      s.buffer = bruit; f.type = type; f.frequency.value = freq;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + duree);
      s.connect(f); f.connect(g); g.connect(bus);
      if (reverb) { var r = ac.createGain(); r.gain.value = reverb; g.connect(r); r.connect(envoiReverb); }
      s.start(t); s.stop(t + duree + 0.02);
    }

    function jouerPas(i, t) {
      var mesure = Math.floor(i / 16) % 4, k = i % 16, tour = Math.floor(i / 64);
      var a = ACCORDS[mesure], tons = [a[0], a[1], a[2], a[0] + 12, a[1] + 12, a[2] + 12];
      // Nappe : l'accord tenu toute la mesure, voix désaccordées, attaque douce
      if (k === 0) a.forEach(function (n, j) {
        voix(t, hz(n + 12), DOUBLE * 16, { onde: 'sawtooth', vol: 0.028, desaccords: [-9, 0, 9], filtre: 1500, attaque: 0.18, tenue: 0.8, pan: (j - 1) * 0.5, reverb: 0.5 });
      });
      // Arpège rapide en onde pulse, envoyé dans l'écho
      voix(t, hz(tons[ARPEGE[k]] + 12), DOUBLE * 0.9, { onde: 'pulse', vol: 0.05, desaccords: [-5, 5], filtre: 4200, balayage: 1400, pan: -0.25, echo: 0.35, reverb: 0.15 });
      // Basse : triangle + carré filtré une octave au-dessus
      if (k % 2 === 0) {
        var r = a[0] - (k % 4 ? 12 : 24);
        voix(t, hz(r), DOUBLE * 1.8, { onde: 'triangle', vol: 0.26 });
        voix(t, hz(r + 12), DOUBLE * 1.6, { onde: 'square', vol: 0.035, filtre: 900, balayage: 300 });
      }
      // Batterie
      if (k === 0 || k === 8 || (k === 14 && mesure === 3) || (k === 10 && mesure % 2 === 1)) grosseCaisse(t);
      if (k === 4 || k === 12) souffle(t, 0.16, 0.22, 'bandpass', 1900, 0.35);
      if (k % 2 === 1) souffle(t, 0.04, 0.05, 'highpass', 7500);
      if (k === 15 && mesure === 3) souffle(t, 0.5, 0.08, 'highpass', 5000, 0.4);   // cymbale de fin de phrase
      // Mélodie un tour sur deux, harmonisée à la tierce inférieure
      if (tour % 2 === 1) {
        var m = MELODIE[mesure][k];
        if (m) {
          var n = 1; while (k + n < 16 && !MELODIE[mesure][k + n] && n < 3) n++;
          var d = DOUBLE * n * 0.98;
          voix(t, hz(m), d, { onde: 'square', vol: 0.06, desaccords: [-7, 7], filtre: 3000, tenue: 0.6, pan: 0.15, echo: 0.3, reverb: 0.35 });
          voix(t, hz(m - 12), d, { onde: 'sawtooth', vol: 0.025, filtre: 1800, tenue: 0.6 });
          voix(t, hz(tierceDessous(m)), d, { onde: 'pulse', vol: 0.032, desaccords: [-4, 4], filtre: 2400, tenue: 0.6, pan: -0.2, reverb: 0.35 });
        }
      }
    }
    function planifier() {
      while (prochainTemps < ac.currentTime + 0.12) { jouerPas(pas, prochainTemps); pas++; prochainTemps += DOUBLE; }
    }
    return {
      demarrer: function () {
        if (!(window.AudioContext || window.webkitAudioContext)) return false;
        if (!ac) construire();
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
