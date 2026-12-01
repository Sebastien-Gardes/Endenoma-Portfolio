#!/usr/bin/env node
'use strict';
/*
 * Crée l'empreinte du mot de passe de l'espace studio (variable ADMIN_HASH).
 * À lancer sur le serveur : node outils/mot-de-passe.js
 * Le mot de passe est saisi sans s'afficher et n'est jamais enregistré en clair.
 */
const readline = require('readline');
const { hacher } = require('../lib/stockage');

function demander(question) {
  return new Promise((ok) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, (r) => { rl.close(); process.stdout.write('\n'); ok(r); });
  });
}

(async () => {
  const a = await demander('Nouveau mot de passe : ');
  if (a.length < 12) { console.error('Au moins 12 caractères, s’il te plaît.'); process.exit(1); }
  const b = await demander('Confirme le mot de passe : ');
  if (a !== b) { console.error('Les deux saisies ne correspondent pas.'); process.exit(1); }
  console.log('\nÀ copier dans le fichier de configuration (ligne ADMIN_HASH=…) :\n');
  console.log(hacher(a));
})();
