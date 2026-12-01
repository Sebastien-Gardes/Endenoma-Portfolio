#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
#  Installe ou met à jour ENDENOMA Transfert depuis la branche main
#  du dépôt, puis redémarre le service.
#  Usage (root) : bash mettre-a-jour.sh
# ─────────────────────────────────────────────────────────────
set -euo pipefail
DEPOT="Sebastien-Gardes/Endenoma-Portfolio"
CIBLE="/opt/endenoma-transfert"
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT

curl -fsSL "https://codeload.github.com/$DEPOT/tar.gz/refs/heads/main" -o "$TMP/depot.tgz"
tar -xzf "$TMP/depot.tgz" -C "$TMP" --wildcards '*/transfert/*'
SRC="$(find "$TMP" -maxdepth 2 -type d -name transfert | head -1)"
[ -f "$SRC/server.js" ] || { echo "transfert/ introuvable dans l'archive" >&2; exit 1; }

mkdir -p "$CIBLE"
cp -a "$SRC/." "$CIBLE/"
chown -R root:root "$CIBLE"
chmod -R a+rX "$CIBLE"

systemctl restart endenoma-transfert
sleep 1
systemctl --no-pager --lines=3 status endenoma-transfert
