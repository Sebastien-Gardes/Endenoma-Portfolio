# ENDENOMA Transfert — installation sur le VPS

Service d'envoi de fichiers volumineux : Sébastien dépose ses fichiers sur
`https://transfert.endenoma.studio/admin`, le service génère un lien
`/d/<id>` à envoyer au client, valable 7 jours par défaut, puis supprimé
automatiquement.

- Node 18.15 ou plus, **aucune dépendance npm**.
- Données : `/var/lib/endenoma-transfert` (un dossier par envoi).
- Le service écoute sur `127.0.0.1:3020`, derrière nginx.
- Le dossier `transfert/` n'est **pas** publié par le déploiement du site
  (`endenoma-deploy` ne copie que les fichiers du site).

## Prérequis : DNS

Chez OVH, zone `endenoma.studio` : enregistrement **A** `transfert` →
adresse IP du VPS. Attendre qu'il réponde avant le certificat :

```bash
dig +short transfert.endenoma.studio
```

## 1. Vérifications

```bash
node --version          # 18.15 minimum
df -h /var/lib          # place disponible : MAX_GO doit rester bien en dessous
```

## 2. Utilisateur, dossiers, code

```bash
useradd --system --home /var/lib/endenoma-transfert --shell /usr/sbin/nologin transfert
install -d -o transfert -g transfert -m 700 /var/lib/endenoma-transfert
bash /chemin/vers/transfert/deploy/mettre-a-jour.sh   # échoue au redémarrage tant que l'étape 4 n'est pas faite : normal
```

Le script télécharge `transfert/` depuis la branche `main` et le copie dans
`/opt/endenoma-transfert`.

## 3. Configuration

```bash
install -m 600 /opt/endenoma-transfert/deploy/config.env.exemple /etc/endenoma-transfert.env
```

Mot de passe de l'espace studio : **c'est Sébastien qui le tape**, dans le
terminal du serveur. Il ne doit jamais passer par une conversation :

```bash
node /opt/endenoma-transfert/outils/mot-de-passe.js
```

Copier la ligne affichée (`scrypt$…`) après `ADMIN_HASH=` dans
`/etc/endenoma-transfert.env`. Ajuster `MAX_GO` selon la place disponible.

## 4. Service systemd

```bash
cp /opt/endenoma-transfert/deploy/endenoma-transfert.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now endenoma-transfert
curl -sI http://127.0.0.1:3020/admin | head -1      # HTTP/1.1 200 OK
```

## 5. nginx et HTTPS

```bash
echo 'limit_req_zone $binary_remote_addr zone=transfert_mdp:10m rate=10r/m;' > /etc/nginx/conf.d/endenoma-transfert-limites.conf
```

Certificat d'abord (le vhost HTTPS en a besoin) : servir provisoirement le
bloc `listen 80` seul, puis

```bash
certbot certonly --webroot -w /var/www/endenoma.studio -d transfert.endenoma.studio
cp /opt/endenoma-transfert/deploy/nginx-transfert.conf /etc/nginx/sites-available/transfert.endenoma.studio
ln -sf /etc/nginx/sites-available/transfert.endenoma.studio /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

## 6. Test

- `https://transfert.endenoma.studio/admin` : page de connexion.
- Se connecter, envoyer un petit fichier, ouvrir le lien dans une fenêtre
  privée : la page de téléchargement s'affiche, le fichier se télécharge.

## Mises à jour

```bash
bash /opt/endenoma-transfert/deploy/mettre-a-jour.sh
```

## Exploitation

- Journal : `journalctl -u endenoma-transfert -f`
- Nettoyage automatique toutes les heures : envois expirés et envois
  abandonnés en cours d'envoi depuis plus de 24 h.
- Sauvegarde : inutile, les fichiers sont temporaires par nature.
- Tests (sur une copie du code) : `npm test`.

## Notifications de téléchargement (e-mail + CRM)

### E-mail
Dans `/etc/endenoma-transfert.env`, renseigner `SMTP_HOTE`, `SMTP_PORT`, `SMTP_UTILISATEUR`, `SMTP_MDP` et `NOTIF_EMAIL` (voir `deploy/config.env.exemple`), puis `systemctl restart endenoma-transfert`.

Avec Gmail : `smtp.gmail.com`, port `465`, l'adresse Gmail comme utilisateur et un **mot de passe d'application** (Compte Google › Sécurité › Validation en deux étapes › Mots de passe des applications). Ce mot de passe se tape uniquement sur le serveur, jamais dans une conversation.

Au plus un e-mail par envoi toutes les `NOTIF_INTERVALLE_MIN` minutes (15 par défaut).

### Webhook vers le CRM / la facturation
`WEBHOOK_URL` reçoit un `POST` JSON ; si `WEBHOOK_SECRET` est défini, l'en-tête `X-Transfert-Signature: sha256=<hex>` contient le HMAC-SHA256 du corps brut avec ce secret (à vérifier côté CRM en temps constant).

Événement à la création d'un lien :
```json
{ "evenement": "envoi_pret", "date": "2026-12-02T10:00:00.000Z",
  "envoi": { "id": "Ab3dE5gH7j", "titre": "", "client": "Maison Dupont", "reference": "D-2026-014",
             "lien": "https://transfert.endenoma.studio/d/Ab3dE5gH7j", "nb_fichiers": 12,
             "taille": 1610612736, "expire_le": "2026-12-09T10:00:00.000Z" } }
```
Événement à chaque téléchargement terminé (ZIP complet, ou fichier reçu jusqu'au dernier octet) :
```json
{ "evenement": "telechargement", "date": "2026-12-03T08:12:00.000Z",
  "envoi": { "...": "comme ci-dessus" },
  "contenu": "tout (zip)", "telechargements": 1 }
```
`contenu` vaut `tout (zip)` ou le chemin du fichier (`Livraison finale/01 Montage/final.mp4`). Les champs `client` et `reference` sont ceux saisis dans le formulaire d'envoi : c'est par eux que le CRM retrouve le client et l'étape « livrables ».

Une notification qui échoue est seulement écrite dans le journal (`journalctl -u endenoma-transfert`) ; le téléchargement n'est jamais bloqué.
