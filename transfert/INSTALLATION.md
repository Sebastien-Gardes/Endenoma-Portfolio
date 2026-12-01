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
