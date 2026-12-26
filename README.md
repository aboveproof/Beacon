<div align="center">

<img src="public/nighty_logo.png" alt="Beacon" width="76" height="76" />

<h1>Beacon</h1>

<p>
  <strong>Desktop notification client for Nighty Remote Toast.</strong><br />
  Native Rust and Tauri v2 app for Windows, Linux, and macOS. GPL-3.0.
</p>

<p>
  <a href="https://github.com/aboveproof/Beacon/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/aboveproof/Beacon/release.yml?style=flat-square&color=111726&labelColor=05070c&label=release%20build" alt="Release build" /></a>
  <a href="https://github.com/aboveproof/Beacon/releases/latest"><img src="https://img.shields.io/github/v/release/aboveproof/Beacon?style=flat-square&color=40A0C6&labelColor=05070c&label=latest" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-111726?style=flat-square&labelColor=05070c" alt="GPL-3.0" /></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20Linux%20%7C%20macOS-111726?style=flat-square&labelColor=05070c" alt="Platforms" />
</p>

<p>
  <a href="https://github.com/aboveproof/Beacon/releases/latest">
    <img src="https://img.shields.io/badge/Download_Latest-Windows_.exe_%7C_Linux_.AppImage_%7C_macOS_.dmg-40A0C6?style=for-the-badge&logoColor=05070c" alt="Download Beacon" />
  </a>
</p>

<p>
  <a href="#download">Download</a> &nbsp;&middot;&nbsp;
  <a href="#capabilities">Capabilities</a> &nbsp;&middot;&nbsp;
  <a href="#setup">Setup</a> &nbsp;&middot;&nbsp;
  <a href="#slash-commands">Slash Commands</a> &nbsp;&middot;&nbsp;
  <a href="#headless-linux">Headless Linux</a> &nbsp;&middot;&nbsp;
  <a href="#build-from-source">Build</a>
</p>

</div>

---

## Download

GitHub Actions builds installers for Windows, Linux, and macOS on each push to `main` and publishes SHA-256 verified binaries on [Releases](https://github.com/aboveproof/Beacon/releases/latest).

<table>
  <thead>
    <tr>
      <th align="left">Platform</th>
      <th align="left">File</th>
      <th align="left">Notes</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Windows x64</strong></td>
      <td><code>Beacon_*_x64-setup.exe</code></td>
      <td>NSIS installer with WebView2 support and optional startup launch.</td>
    </tr>
    <tr>
      <td><strong>Linux Desktop (x64)</strong></td>
      <td><code>Beacon_*_amd64.AppImage</code>, <code>.deb</code>, <code>.rpm</code></td>
      <td>Ubuntu, Debian, Fedora, Arch, openSUSE, and other desktop distros.</td>
    </tr>
    <tr>
      <td><strong>Linux Headless (x64 / ARM64)</strong></td>
      <td><code>beacon-cli-linux-x86_64</code>, <code>beacon-cli-linux-aarch64</code></td>
      <td>Zero-GUI binary for headless Ubuntu, Debian, Fedora, Arch, Alpine, Raspberry Pi, and Docker.</td>
    </tr>
    <tr>
      <td><strong>macOS</strong></td>
      <td><code>Beacon_*_*.dmg</code></td>
      <td>Mount the DMG and drag <code>Beacon.app</code> into Applications.</td>
    </tr>
    <tr>
      <td><strong>Nighty Script</strong></td>
      <td><a href="bridge/nighty_toast_bridge.py"><code>nighty_toast_bridge.py</code></a></td>
      <td>Install under <code>data/scripts</code> on your Nighty VPS or <code>nighty-linux-headless</code> host.</td>
    </tr>
  </tbody>
</table>

---

## Architecture

```mermaid
flowchart LR
    A["Nighty on VPS / nighty-linux-headless"] --> B["nighty_toast_bridge.py (:8787)"]
    B -- "SSE /events (Bearer auth + Last-Event-ID)" --> C["Beacon Desktop (Rust + Tauri v2)"]
    C --> D["Nighty Gradient Toast Overlay"]
    C --> E["System Tray & Searchable Feed"]
    D -- "Click" --> F["Discord Desktop (discord://)"]
```

---

## Capabilities

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Nighty Toast Overlay</h3>
      <ul>
        <li>Renders Nighty's horizontal dark gradients and status icons for <code>INFO</code>, <code>SUCCESS</code>, <code>WARNING</code>, and <code>ERROR</code>.</li>
        <li>Displays the Nighty logo, VPS <code>image_url</code>, or circular/square Discord avatars with guild and channel footers.</li>
        <li>Click a toast to jump to the message in Discord Desktop (<code>discord://</code>) or your browser.</li>
        <li>Right-click any toast to copy the message link, copy text, or close all toasts.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>SSE Bridge &amp; Multi-VPS</h3>
      <ul>
        <li>Native Rust SSE client connects to one or more <code>nighty_toast_bridge.py</code> instances with <code>Authorization: Bearer</code> headers.</li>
        <li>Tracks sequence numbers with <code>Last-Event-ID</code> resume and detects bridge restarts via <code>: connected seq=N</code>.</li>
        <li>Mirrors Nighty's <code>/settings toastsettings</code> (side, duration, image URL) and <code>/settings toastnotifications</code> toggles.</li>
        <li>Built-in <code>/health</code> check, remote ping test, and one-click bridge script copy or export.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Display &amp; Behavior Controls</h3>
      <ul>
        <li>Pick target display, screen corner, horizontal/vertical margins, width, opacity, corner radius, duration, and stack limit.</li>
        <li>Toggle countdown progress bar, entrance animation, hover timer pause, and synthesized sound with volume control.</li>
        <li>Windows fullscreen detection suppresses popups during games or fullscreen video while ignoring <code>WorkerW</code> desktop focus.</li>
        <li>Do Not Disturb mode, Windows startup toggle, and tray background mode.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>Filters &amp; History</h3>
      <ul>
        <li>Toggle notifications by type (<code>INFO</code>, <code>SUCCESS</code>, <code>WARNING</code>, <code>ERROR</code>) and capture path (<code>showToast</code>, <code>notificationCenter</code>, <code>watchedChannel</code>, <code>remoteToast</code>, <code>http</code>).</li>
        <li>Add block lists and allow-only lists matching <code>title | text</code> with optional linear-time regex.</li>
        <li>Search stored history by title, text, server, or channel.</li>
        <li>Replay any past notification on screen or copy its link.</li>
      </ul>
    </td>
  </tr>
</table>

<details>
<summary><strong>Compare Beacon vs Python tkinter Client</strong></summary>
<br />

| Area | Beacon (Rust + Tauri v2) | Python tkinter Client |
| :--- | :--- | :--- |
| Runtime | Native binary, no Python install | Requires Python + tkinter |
| Multiple VPS bridges | Supported | Single host config |
| Settings UI | Built-in live preview, monitor picker, filters | Manual JSON editing |
| Notification history | Searchable feed with replay | None |
| Slash commands | Components V2 `/toastbridge` commands + buttons | Prefix `<p>toastbridge` |
| Security | Strict CSP, Bearer header auth, no query tokens | Token in query string |

</details>

---

## Setup

1. **Install the bridge script in Nighty.** Copy [`bridge/nighty_toast_bridge.py`](bridge/nighty_toast_bridge.py) into Nighty's `data/scripts` folder (or copy it from the **Bridges** tab inside Beacon) and enable **Toast Bridge** in the Nighty Scripts tab.
2. **Get your token.** Run `/toastbridge token` in Discord (ephemeral Components V2 card) or open the **Toast Bridge** tab in Nighty.
3. **Open port `8787` on your VPS.** Do not use port `80` (Nighty Web UI binds port `80`).
4. **Connect Beacon.** Open **Bridges** in Beacon, add your VPS IP or hostname, port `8787`, and token, then click **Add Bridge**.

---

## Slash Commands

`bridge/nighty_toast_bridge.py` registers native Nighty Components V2 slash commands under `/toastbridge`. Press `Ctrl+R` in Discord if new commands do not appear after loading the script.

| Command | Description |
| :--- | :--- |
| `/toastbridge status` | Interactive Components V2 status card with Refresh, Send Test, and Reload Config buttons. |
| `/toastbridge test` | Sends a test toast to connected Beacon clients. |
| `/toastbridge token` | Ephemeral card showing your connection token with a Regenerate Token button. |
| `/toastbridge filters` | Shows active block and allow-only rules with Regex toggle and Clear Block List buttons. |
| `/toastbridge block <pattern>` | Adds a block rule matched against `title \| text`. |
| `/toastbridge unblock <rule>` | Removes a block rule or clears all rules (with autocomplete). |
| `/toastbridge watch [channel_id]` | Lists watched channels or adds a channel ID for Custom Features. |
| `/toastbridge unwatch <target>` | Stops watching a channel ID or clears all watched channels (with autocomplete). |
| `/toastbridge settings` | Shows mirrored Nighty `/settings toastsettings` and `/settings toastnotifications` values with a Re-read button. |
| `/toastbridge reload` | Re-reads `toastBridge.json` from disk and restarts the server if host or port changed. |

---

## Headless Linux & Distro Support

Beacon runs across desktop and headless Linux environments:

| Environment | Package / Binary | Supported Distros |
| :--- | :--- | :--- |
| **Desktop (Debian family)** | `.deb` | Ubuntu, Debian, Linux Mint, Pop!\_OS, Kali |
| **Desktop (RPM family)** | `.rpm` | Fedora, RHEL, Rocky, AlmaLinux, openSUSE |
| **Desktop (Universal)** | `.AppImage` | Arch, CachyOS, EndeavourOS, NixOS, Gentoo, Void |
| **Headless / Minimal WM** | `beacon-cli` (`x86_64`, `aarch64`) | Headless Ubuntu/Debian/Fedora/Arch/Alpine, Raspberry Pi, Docker, SSH, Sway/Hyprland/i3 (`--notify-send`) |

Install `beacon-cli` (and auto-install `nighty_toast_bridge.py` if `nighty-linux-headless` is present):

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/aboveproof/Beacon/main/scripts/install-linux.sh)
```

Run in a terminal, pipe NDJSON (`--json`), or forward to `notify-send` (`--notify-send`):

```bash
beacon-cli --host YOUR_VPS_IP --port 8787 --token YOUR_TOKEN
beacon-cli --host YOUR_VPS_IP --token YOUR_TOKEN --json
beacon-cli --host YOUR_VPS_IP --token YOUR_TOKEN --notify-send
```

<details>
<summary><strong>Headless systemd service &amp; nighty-linux-headless Docker setup</strong></summary>
<br />

Run `beacon-cli` as a background `systemd` user service using [`linux/beacon-cli.service`](linux/beacon-cli.service):

```bash
mkdir -p ~/.config/systemd/user
cat > ~/.config/beacon-cli.env <<'EOF'
BEACON_HOST=YOUR_VPS_IP
BEACON_PORT=8787
BEACON_SCHEME=http
BEACON_TOKEN=YOUR_TOKEN
EOF
chmod 600 ~/.config/beacon-cli.env
cp linux/beacon-cli.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now beacon-cli.service
```

In [nighty-linux-headless](https://github.com/glowxx/nighty-linux-headless), Nighty runs without a renderable desktop and disables local Qt toasts. `nighty_toast_bridge.py` captures Notification Center entries (`__all_notifications__`) and watched channels so pings, backups, and Custom Features reach your desktop.

When running `nighty-linux-headless` in Docker, publish port `8787` in `docker-compose.yml`:

```yaml
ports:
  - "8787:8787"
```

</details>

### Nighty References

- [Nighty Documentation](https://docs.nighty.one)
- [Nighty Community Docs](https://github.com/aboveproof/nighty-docs)
- [nighty-linux-headless](https://github.com/glowxx/nighty-linux-headless)

---

## Build from Source

Requirements: Node.js 20+ and Rust stable. On Debian/Ubuntu, install the Tauri system libraries first:

```bash
sudo apt install --no-install-recommends libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
```

```bash
npm ci
npm run tauri dev
```

Build a release installer for your current OS:

```bash
npm run tauri build
```

## License

Released under the [GNU General Public License v3.0](LICENSE).
