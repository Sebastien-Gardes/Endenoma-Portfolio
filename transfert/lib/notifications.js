'use strict';
/*
 * Notifications quand un client télécharge :
 *  - un e-mail (SMTP sur TLS, port 465 — par exemple Gmail avec un « mot de passe
 *    d'application ») ;
 *  - un webhook JSON signé vers le CRM / la facturation, qui peut ainsi marquer
 *    l'étape « livrables » du client comme téléchargée.
 * Rien n'est obligatoire : sans configuration, ces fonctions ne font rien.
 * Une erreur de notification n'empêche jamais un téléchargement.
 */
const tls = require('tls');
const os = require('os');
const crypto = require('crypto');

const env = (k, d = '') => process.env[k] || d;

function config() {
  return {
    smtpHote: env('SMTP_HOTE'),
    smtpPort: Number(env('SMTP_PORT', '465')),
    smtpUtilisateur: env('SMTP_UTILISATEUR'),
    smtpMdp: env('SMTP_MDP'),
    destinataire: env('NOTIF_EMAIL'),
    // Au plus un e-mail par envoi toutes les N minutes (un client qui télécharge
    // dix fichiers d'affilée ne doit pas remplir la boîte).
    intervalle: Number(env('NOTIF_INTERVALLE_MIN', '15')) * 60000,
    webhook: env('WEBHOOK_URL'),
    webhookSecret: env('WEBHOOK_SECRET'),
    tlsNonVerifie: env('SMTP_TLS_NON_VERIFIE') === '1',   // tests uniquement
  };
}

/* ── Envoi d'un e-mail texte (SMTP + TLS implicite, AUTH PLAIN) ── */
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const enteteUtf8 = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

function envoyerMail({ sujet, texte }, c = config()) {
  return new Promise((ok, ko) => {
    if (!c.smtpHote || !c.smtpUtilisateur || !c.smtpMdp || !c.destinataire) return ok(false);
    const socket = tls.connect({ host: c.smtpHote, port: c.smtpPort, servername: c.smtpHote, rejectUnauthorized: !c.tlsNonVerifie });
    socket.setTimeout(20000, () => socket.destroy(new Error('SMTP : délai dépassé')));
    let tampon = '', attente = null;
    socket.on('data', (d) => {
      tampon += d.toString('utf8');
      // Une réponse se termine par une ligne « 250 texte » (et non « 250-texte »).
      const lignes = tampon.split('\r\n');
      for (let i = 0; i < lignes.length - 1; i++) {
        if (/^\d{3} /.test(lignes[i])) {
          const rep = lignes.slice(0, i + 1).join('\n');
          tampon = lignes.slice(i + 1).join('\r\n');
          const a = attente; attente = null;
          if (a) a(rep);
          return;
        }
      }
    });
    socket.on('error', ko);
    const reponse = () => new Promise((r) => { attente = r; });
    async function commande(ligne, attendu) {
      if (ligne !== null) socket.write(ligne + '\r\n');
      const rep = await reponse();
      if (!rep.startsWith(String(attendu))) throw new Error(`SMTP : réponse inattendue à « ${(ligne || 'accueil').split(' ')[0]} » : ${rep.split('\n').pop()}`);
      return rep;
    }
    (async () => {
      await commande(null, 220);
      await commande(`EHLO ${os.hostname() || 'transfert'}`, 250);
      await commande(`AUTH PLAIN ${b64(`\0${c.smtpUtilisateur}\0${c.smtpMdp}`)}`, 235);
      await commande(`MAIL FROM:<${c.smtpUtilisateur}>`, 250);
      await commande(`RCPT TO:<${c.destinataire}>`, 250);
      await commande('DATA', 354);
      const corps = b64(texte).replace(/.{1,76}/g, '$&\r\n');
      const message = [
        `From: ${enteteUtf8('ENDENOMA Transfert')} <${c.smtpUtilisateur}>`,
        `To: <${c.destinataire}>`,
        `Subject: ${enteteUtf8(sujet)}`,
        `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
        `Message-ID: <${crypto.randomUUID()}@transfert.endenoma.studio>`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        corps,
      ].join('\r\n');
      await commande(`${message}\r\n.`, 250);
      socket.write('QUIT\r\n');
      socket.end();
      ok(true);
    })().catch((err) => { socket.destroy(); ko(err); });
  });
}

/* ── Webhook signé (HMAC-SHA256 du corps, en-tête X-Transfert-Signature) ── */
async function envoyerWebhook(donnees, c = config()) {
  if (!c.webhook) return false;
  const corps = JSON.stringify(donnees);
  const entetes = { 'Content-Type': 'application/json', 'User-Agent': 'ENDENOMA-Transfert' };
  if (c.webhookSecret) entetes['X-Transfert-Signature'] = 'sha256=' + crypto.createHmac('sha256', c.webhookSecret).update(corps).digest('hex');
  const r = await fetch(c.webhook, { method: 'POST', headers: entetes, body: corps, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`webhook : statut ${r.status}`);
  return true;
}

const dateFr = (ms) => new Date(ms).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' });
const derniersMails = new Map();

function resume(e, lien) {
  return { id: e.id, titre: e.titre || '', client: e.client || '', reference: e.reference || '', lien,
    nb_fichiers: e.fichiers.length, taille: e.fichiers.reduce((s, f) => s + f.size, 0), expire_le: e.expireLe ? new Date(e.expireLe).toISOString() : null };
}

/* Un client vient de terminer un téléchargement. `quoi` : « zip » ou le chemin du fichier. */
function telechargement(e, quoi, lien, c = config()) {
  const maintenant = Date.now();
  const nom = e.titre || e.client || (e.fichiers[0] && e.fichiers[0].name.split('/')[0]) || e.id;
  envoyerWebhook({
    evenement: 'telechargement', date: new Date(maintenant).toISOString(),
    envoi: resume(e, lien), contenu: quoi === 'zip' ? 'tout (zip)' : quoi, telechargements: e.telechargements,
  }, c).catch((err) => console.error(new Date().toISOString(), 'notification', err.message));

  const dernier = derniersMails.get(e.id) || 0;
  if (maintenant - dernier < c.intervalle) return;
  derniersMails.set(e.id, maintenant);
  const lignes = [
    `Ton client vient de télécharger « ${nom} ».`,
    '',
    e.client ? `Client : ${e.client}` : null,
    e.reference ? `Référence : ${e.reference}` : null,
    `Téléchargé : ${quoi === 'zip' ? 'tous les fichiers (ZIP)' : quoi}`,
    `Le : ${dateFr(maintenant)}`,
    `Nombre de téléchargements : ${e.telechargements}`,
    `Lien : ${lien}`,
    e.expireLe ? `Disponible jusqu'au : ${dateFr(e.expireLe)}` : null,
    '',
    '— ENDENOMA Transfert',
  ].filter((l) => l !== null);
  envoyerMail({ sujet: `📥 Téléchargé : ${nom}`, texte: lignes.join('\n') }, c)
    .catch((err) => console.error(new Date().toISOString(), 'e-mail', err.message));
}

/* Un envoi vient d'être créé (lien prêt) : utile au CRM pour enregistrer le livrable. */
function envoiPret(e, lien, c = config()) {
  envoyerWebhook({ evenement: 'envoi_pret', date: new Date().toISOString(), envoi: resume(e, lien) }, c)
    .catch((err) => console.error(new Date().toISOString(), 'notification', err.message));
}

module.exports = { envoyerMail, envoyerWebhook, telechargement, envoiPret, config };
