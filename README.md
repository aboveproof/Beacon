# Beacon

Desktop notification client for Nighty Remote Toast.

Run Nighty on a VPS or inside [nighty-linux-headless](https://github.com/glowxx/nighty-linux-headless), and view its toasts on your own desktop in Nighty's gradient style. Click a toast to jump to the message in Discord.

## Features

- **Nighty toast rendering**: Matches Nighty's dark horizontal gradients, status icons (`INFO`, `SUCCESS`, `WARNING`, `ERROR`), logo, avatar support, and guild/channel footer.
- **Native SSE client**: Connects to `nighty_toast_bridge.py` on `/events` with `Authorization: Bearer` auth, `Last-Event-ID` resume, and automatic reconnect.
- **Multi-bridge support**: Connect to multiple Nighty VPS instances at the same time and inspect live `/health` status and sequence counters.
- **Nighty settings sync**: Mirrors `/settings toastsettings` (`side`, `duration_ms`, `image_url`) and `/settings toastnotifications` toggles from your VPS when enabled.
- **Client-side filters**: Filter by toast type, capture source (`showToast`, `notificationCenter`, `watchedChannel`, `remoteToast`, `http`), block rules, allow-only rules, and regular expressions.
- **Display and behavior controls**: Choose target monitor, screen corner, margins, width, opacity, corner radius, duration, stack limit, progress bar, sound volume, pause on hover, fullscreen suppression, Do Not Disturb, Discord desktop (`discord://`) link handling, and Windows startup.
- **History and tray**: Search past notifications, replay any toast on screen, copy message links or text, and keep Beacon running in the system tray.

## Setup

### 1. Install the bridge script in Nighty

Copy [`bridge/nighty_toast_bridge.py`](bridge/nighty_toast_bridge.py) into Nighty's `data/scripts` folder (or copy it from the **Bridges** tab inside Beacon) and enable **Toast Bridge** in the Scripts tab.

Get your connection token in Discord:

```text
<p>toastbridge token
```

Open TCP port `8787` on your VPS firewall. Do not use port `80` (Nighty Web UI uses port `80`).

### 2. Using with nighty-linux-headless

When running Nighty inside [nighty-linux-headless](https://github.com/glowxx/nighty-linux-headless), Nighty runs without a desktop window and disables local toasts. `nighty_toast_bridge.py` still captures Notification Center entries (`__all_notifications__`) and watched channels (`<p>toastbridge watch <channel_id>`).

If you run `nighty-linux-headless` in Docker, expose port `8787` in `docker-compose.yml`:

```yaml
ports:
  - "8787:8787"
```

### 3. Connect Beacon

Download the installer for your OS from [Releases](https://github.com/aboveproof/Beacon/releases), open **Bridges**, and enter your VPS IP/hostname, port (`8787`), and token.

## Nighty References

- [Nighty Documentation](https://docs.nighty.one)
- [Nighty Community Docs](https://github.com/aboveproof/nighty-docs)
- [nighty-linux-headless](https://github.com/glowxx/nighty-linux-headless)

## Build From Source

Requirements: Node.js 20+ and Rust stable.

```powershell
npm ci
npm run tauri dev
```

Build a release installer:

```powershell
npm run tauri build
```

## License

MIT
