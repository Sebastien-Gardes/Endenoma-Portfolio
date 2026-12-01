#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
#  (Ré)installe le raccourci « SSH Hub » (terminal Matrix) sur le
#  Bureau d'un Mac. À lancer dans le Terminal :
#    curl -fsSL https://raw.githubusercontent.com/Sebastien-Gardes/Endenoma-Portfolio/main/deploy/ssh-hub-mac.sh | bash
#
#  Remet en place : l'entrée « hub » dans ~/.ssh/config, l'icône, la
#  musique et le raccourci « SSH Hub.command ». Ne touche pas à une clé
#  SSH existante.
# ─────────────────────────────────────────────────────────────
set -euo pipefail
BASE="https://raw.githubusercontent.com/Sebastien-Gardes/Endenoma-Portfolio/main/deploy"
SSHD="$HOME/.ssh"
CLE="$SSHD/id_ed25519"
RACCOURCI="$HOME/Desktop/SSH Hub.command"

mkdir -p "$SSHD" && chmod 700 "$SSHD"

# Clé SSH : on garde celle du Mac ; on n'en crée une que si elle manque.
NOUVELLE_CLE=0
if [ ! -f "$CLE" ]; then
  ssh-keygen -q -t ed25519 -N "" -f "$CLE" -C "$(whoami)@$(scutil --get ComputerName 2>/dev/null | tr ' ' '-')"
  NOUVELLE_CLE=1
fi

# Entrée « hub » dans ~/.ssh/config
touch "$SSHD/config" && chmod 600 "$SSHD/config"
if ! grep -qE '^Host hub[[:space:]]*$' "$SSHD/config"; then
  printf '\nHost hub\n  HostName 13.140.182.127\n  User root\n  IdentityFile ~/.ssh/id_ed25519\n  ServerAliveInterval 30\n' >> "$SSHD/config"
fi

# Icône et musique d'ouverture
curl -fsSL "$BASE/ssh-hub-icone.png" -o "$SSHD/ssh-hub-icone.png"
curl -fsSL "$BASE/ssh-hub-son.mp3"   -o "$SSHD/matrix.mp3"

# Le raccourci lui-même
cat > "$RACCOURCI" <<'RACCOURCI_FIN'
#!/bin/bash
# SSH Hub ENDENOMA : écran noir, musique, chargement, pluie Matrix, session tmux.
osascript -e 'tell application "Terminal" to set background color of front window to {0, 0, 0}' \
          -e 'tell application "Terminal" to set normal text color of front window to {0, 60000, 16000}' >/dev/null 2>&1
clear
afplay "$HOME/.ssh/matrix.mp3" >/dev/null 2>&1 &
SON=$!
tput civis
COLS=$(tput cols); LIGNES=$(tput lines)
X=$(( COLS / 2 - 14 )); Y=$(( LIGNES / 2 ))
[ "$X" -lt 0 ] && X=0
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
  tput cup "$Y" $(( X + 12 ))
  case $(( i % 4 )) in 0) P='   ';; 1) P='.  ';; 2) P='.. ';; 3) P='...';; esac
  printf '\033[32m%s' "$P"
  sleep 0.25
done
tput cup "$Y" "$X"; printf '%30s' ''; tput cup "$Y" "$X"
TEXTE="CONNEXION AU HUB ENDENOMA_"
for (( i = 0; i < ${#TEXTE}; i++ )); do printf '\033[32m%s' "${TEXTE:$i:1}"; sleep 0.045; done
sleep 0.5
printf '\033[0m'; clear; tput cnorm

ssh -q hub -t 'clear; timeout --foreground 4 cmatrix -b -u 4; tmux new -A -s main "bash; tmux kill-session -t main" 2>/dev/null || bash'

kill "$SON" >/dev/null 2>&1
osascript -e 'tell application "Terminal" to close front window' >/dev/null 2>&1 &
exit
RACCOURCI_FIN
chmod +x "$RACCOURCI"

# Icône personnalisée sur le raccourci
osascript -l JavaScript -e '
ObjC.import("AppKit");
var home = ObjC.unwrap($.NSHomeDirectory());
var img = $.NSImage.alloc.initWithContentsOfFile(home + "/.ssh/ssh-hub-icone.png");
$.NSWorkspace.sharedWorkspace.setIconForFileOptions(img, home + "/Desktop/SSH Hub.command", 0);
' >/dev/null 2>&1 || echo "(L'icône n'a pas pu être appliquée, le raccourci fonctionne quand même.)"

echo
echo "✔ Raccourci « SSH Hub » remis sur le Bureau."
if [ "$NOUVELLE_CLE" = 1 ]; then
  echo
  echo "⚠ Ce Mac n'avait plus de clé SSH : une nouvelle a été créée."
  echo "  Le serveur ne la connaît pas encore. Voici la clé PUBLIQUE à lui ajouter"
  echo "  (sans danger à copier, ce n'est pas la clé privée) :"
  echo
  cat "$CLE.pub"
  echo
  echo "  À coller dans ~/.ssh/authorized_keys du serveur, depuis un autre appareil"
  echo "  déjà autorisé ou depuis la console VNC du panneau Contabo."
elif ssh -o BatchMode=yes -o ConnectTimeout=8 hub true </dev/null 2>/dev/null; then
  echo "✔ Connexion au VPS vérifiée : double-clique sur l'icône du Bureau."
else
  echo "⚠ La connexion au VPS n'a pas répondu. Le raccourci est en place, mais"
  echo "  vérifie ta connexion internet ou envoie-moi le message affiché par :"
  echo "  ssh hub"
fi
