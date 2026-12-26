#!/usr/bin/env bash
set -euo pipefail

# Universal Linux installer for Beacon (headless CLI + Nighty bridge script).
# Works on Ubuntu, Debian, Fedora, Arch, openSUSE, Alpine, and ARM64/x86_64 hosts.

REPO="aboveproof/Beacon"
INSTALL_BIN="/usr/local/bin/beacon-cli"

ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
  x86_64|amd64)  ARCH="x86_64" ;;
  aarch64|arm64) ARCH="aarch64" ;;
  *)
    echo "Unsupported architecture: $ARCH_RAW"
    exit 1
    ;;
esac

ASSET="beacon-cli-linux-${ARCH}"
URL="https://github.com/${REPO}/releases/latest/download/${ASSET}"

echo "Detected Linux (${ARCH}). Downloading ${ASSET}..."
TMP_BIN="$(mktemp)"
trap 'rm -f "$TMP_BIN"' EXIT

if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$URL" -o "$TMP_BIN"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$TMP_BIN" "$URL"
else
  echo "Install curl or wget first."
  exit 1
fi

chmod +x "$TMP_BIN"
if [ "$(id -u)" -eq 0 ]; then
  mv "$TMP_BIN" "$INSTALL_BIN"
else
  sudo mv "$TMP_BIN" "$INSTALL_BIN"
fi

echo "Installed ${INSTALL_BIN}"

# Offer to copy nighty_toast_bridge.py if nighty-linux-headless is present
for CANDIDATE in "$HOME/nighty-linux-headless/data/scripts" "$HOME/.local/share/nighty/data/scripts"; do
  if [ -d "$CANDIDATE" ]; then
    echo "Found Nighty scripts directory: ${CANDIDATE}"
    curl -fsSL "https://github.com/${REPO}/releases/latest/download/nighty_toast_bridge.py" \
      -o "${CANDIDATE}/nighty_toast_bridge.py"
    echo "Installed nighty_toast_bridge.py into ${CANDIDATE}"
  fi
done

cat <<'EOF'

Next steps:
  1. Run beacon-cli directly:
     beacon-cli --host YOUR_VPS_IP --port 8787 --token YOUR_TOKEN

  2. Optional systemd user service (headless background daemon):
     mkdir -p ~/.config/systemd/user
     cat > ~/.config/beacon-cli.env <<'ENV'
     BEACON_HOST=YOUR_VPS_IP
     BEACON_PORT=8787
     BEACON_SCHEME=http
     BEACON_TOKEN=YOUR_TOKEN
     ENV
     chmod 600 ~/.config/beacon-cli.env
     curl -fsSL https://raw.githubusercontent.com/aboveproof/Beacon/main/linux/beacon-cli.service \
       -o ~/.config/systemd/user/beacon-cli.service
     systemctl --user daemon-reload
     systemctl --user enable --now beacon-cli.service
EOF
