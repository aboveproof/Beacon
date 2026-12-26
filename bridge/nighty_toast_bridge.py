@nightyScript(
    name="Toast Bridge",
    author="aboveproof",
    description="Forwards Nighty notifications from a VPS to Beacon over SSE.",
    usage="/toastbridge status"
)
def ToastBridge():
    """
    BEACON NIGHTY BRIDGE (runs inside Nighty on your VPS)
    -----------------------------------------------------

    Captures Nighty notifications through three paths and publishes them as
    Server-Sent Events on /events for Beacon on your desktop:

      1. showToast: wraps Nighty's runtime global so scripts (showDM, etc.)
         forward to your PC.
      2. Notification Center: polls __all_notifications__ so pings, ghostpings,
         backups, and system notices work in web mode and nighty-linux-headless.
      3. Watched channels: forwards messages sent to private channels you list
         (for Custom Features).

    SLASH COMMANDS (Components V2):
    /toastbridge status             Bridge status card with quick actions
    /toastbridge test               Send a test toast to Beacon
    /toastbridge token              Show your private connection token
    /toastbridge filters            View and manage filter rules
    /toastbridge block <pattern>    Add a block rule
    /toastbridge unblock <rule>     Remove a block rule (autocomplete)
    /toastbridge settings           Show mirrored Nighty /settings values
    /toastbridge watch [channel_id] List or watch a channel for Custom Features
    /toastbridge unwatch <target>   Stop watching a channel (autocomplete)
    /toastbridge reload             Re-read toastBridge.json from disk

    NOTES:
    - Configurable from the "Toast Bridge" tab or /toastbridge slash commands.
    - Open the chosen port on the VPS firewall (default 8787). Port 80 belongs
      to Nighty's web UI.
    - The token is required: requests without it receive HTTP 401.
    """

    import asyncio
    import hashlib
    import inspect
    import json
    import os
    import re
    import secrets
    import time
    import traceback
    from collections import deque

    from aiohttp import web

    # ══════════════════════════════════════════════════════════════════════
    # State that survives a script reload
    #
    # Nighty re-executes the file when you save it. Without this, every save
    # would leave an orphan server holding the port and stack one showToast
    # wrapper on top of another.
    # ══════════════════════════════════════════════════════════════════════

    STATE = globals().setdefault("_TOAST_BRIDGE_STATE", {
        "runner": None,        # active web.AppRunner
        "clients": set(),      # queues of the open SSE connections
        "backlog": None,       # recent events, for reconnects
        "seq": 0,              # incrementing event counter
        "original": None,      # the real showToast, stored ONCE
        "loop": None,
        "serving": None,       # (host, port) the server came up on
        "error": None,
    })

    DATA_DIR = f"{getScriptsPath()}/scriptData"
    CONFIG_PATH = f"{DATA_DIR}/toastBridge.json"

    DEFAULTS = {
        "enabled": True,
        "host": "0.0.0.0",
        "port": 8787,
        "intercept": True,          # wrap showToast for other scripts
        "mirror_locally": True,     # still show the toast on the VPS itself
        "backlog": 50,              # events kept for reconnecting clients
        "token": "",

        # Filters match against "title | text", exactly how the Notification
        # Center displays it - so you can copy a line from there and paste it.
        "filters": {
            "block": [],            # if it matches, it does NOT reach your PC
            "only_allow": [],       # if non-empty, ONLY matches get through
            "regex": False,         # treat patterns as regular expressions
        },

        # Mirror /settings toastsettings and /settings toastnotifications
        "follow_nighty_settings": True,

        # Notification Center capture. This is the path that works in web mode,
        # where Nighty draws no toast at all but the center still fills up.
        "capture_center": True,
        "center_interval": 2.0,

        # Channel IDs whose messages become toasts. This is how Custom Features
        # reach your PC: give the feature a "Send Message" action pointing at a
        # private channel, and list that channel here.
        "watch_channels": [],
    }

    # data/notifications.json - where Nighty stores the /settings toast* values
    NOTIFICATIONS_PATH = os.path.abspath(
        os.path.join(getScriptsPath(), "..", "notifications.json")
    )

    def load_config():
        cfg = dict(DEFAULTS)
        try:
            if os.path.exists(CONFIG_PATH):
                with open(CONFIG_PATH, "r", encoding="utf-8-sig", errors="ignore") as f:
                    cfg.update(json.load(f) or {})
        except Exception:
            pass
        if not cfg.get("token"):
            cfg["token"] = secrets.token_urlsafe(24)
            save_config(cfg)
        return cfg

    def save_config(cfg):
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(CONFIG_PATH, "w", encoding="utf-8", errors="ignore") as f:
                json.dump(cfg, f, indent=2)
        except Exception as e:
            log(f"could not save config: {e}", "ERROR")

    def log(msg, level="INFO"):
        print(f"[ToastBridge] {msg}", type_=level)

    CFG = load_config()

    if STATE["backlog"] is None:
        STATE["backlog"] = deque(maxlen=max(10, int(CFG.get("backlog") or 50)))

    STATE.setdefault("settings", {})        # last snapshot of notifications.json
    STATE.setdefault("settings_mtime", 0)
    STATE.setdefault("watcher", None)
    STATE.setdefault("blocked", 0)
    STATE.setdefault("poller", None)        # task reading the Notification Center
    STATE.setdefault("center_ids", None)    # identities already seen
    STATE.setdefault("center_error", None)
    STATE.setdefault("center_total", 0)
    STATE.setdefault("center_source", None)
    STATE.setdefault("seen", {})            # hash -> ts, de-duplication
    STATE.setdefault("listener", None)      # on_message listener for watch_channels
    STATE.setdefault("channel_total", 0)
    if STATE["center_ids"] is None:
        STATE["center_ids"] = deque(maxlen=600)

    # ══════════════════════════════════════════════════════════════════════
    # Nighty's own settings
    #
    # /settings toastsettings side|duration_ms|image_url  and
    # /settings toastnotifications event_type toggle
    # both write to data/notifications.json. Reading that file lets the local
    # client obey the same commands you already use - no duplicated config.
    # ══════════════════════════════════════════════════════════════════════

    def read_nighty_settings():
        try:
            with open(NOTIFICATIONS_PATH, "r", encoding="utf-8-sig", errors="ignore") as f:
                data = json.load(f) or {}
        except Exception:
            return {}

        toast = data.get("toast") or {}
        tweaks = toast.get("settings") or {}

        # Per-event toggles (what /settings toastnotifications flips).
        events = {k: v for k, v in toast.items()
                  if isinstance(v, bool) and k != "toast"}

        return {
            "enabled": bool(toast.get("toast", True)),
            "title": tweaks.get("title"),
            "side": tweaks.get("side"),               # "left" | "right"
            "duration_ms": tweaks.get("duration_ms"),
            "image_url": tweaks.get("image_url"),
            "events": events,
        }

    def config_event():
        return {
            "v": 1,
            "kind": "config",
            "settings": STATE.get("settings") or {},
            "follow": bool(CFG.get("follow_nighty_settings", True)),
        }

    def check_settings(force=False):
        """True when something changed. The watcher uses it to notify clients."""
        try:
            mtime = os.path.getmtime(NOTIFICATIONS_PATH)
        except OSError:
            return False
        if not force and mtime == STATE.get("settings_mtime"):
            return False
        STATE["settings_mtime"] = mtime
        fresh = read_nighty_settings()
        if fresh == STATE.get("settings") and not force:
            return False
        STATE["settings"] = fresh
        return True

    check_settings(force=True)

    # ══════════════════════════════════════════════════════════════════════
    # Filters
    # ══════════════════════════════════════════════════════════════════════

    def _patterns(key):
        filters = CFG.get("filters") or {}
        values = filters.get(key) or []
        return [str(p) for p in values if str(p).strip()]

    def _matches(pattern, target):
        filters = CFG.get("filters") or {}
        if filters.get("regex"):
            try:
                return re.search(pattern, target, re.IGNORECASE) is not None
            except re.error:
                return False
        return pattern.lower() in target.lower()

    def allowed(event):
        """Matches against 'title | text', the Notification Center format."""
        target = f"{event.get('title') or ''} | {event.get('text') or ''}"

        only = _patterns("only_allow")
        if only and not any(_matches(p, target) for p in only):
            return False
        if any(_matches(p, target) for p in _patterns("block")):
            return False
        return True

    # ══════════════════════════════════════════════════════════════════════
    # De-duplication across the capture paths
    #
    # The same event can arrive through showToast AND the Notification Center.
    # A content hash kept for a few seconds prevents showing it twice.
    # ══════════════════════════════════════════════════════════════════════

    def _content_hash(title, text):
        base = f"{title or ''}|{text or ''}"
        return hashlib.sha1(base.encode("utf-8", "ignore")).hexdigest()

    def mark_seen(title, text):
        now = time.time()
        STATE["seen"][_content_hash(title, text)] = now
        if len(STATE["seen"]) > 400:
            cutoff = now - 120
            for k in [k for k, v in STATE["seen"].items() if v < cutoff]:
                STATE["seen"].pop(k, None)

    def seen_recently(title, text, window=20):
        ts = STATE["seen"].get(_content_hash(title, text))
        return ts is not None and (time.time() - ts) < window

    # ══════════════════════════════════════════════════════════════════════
    # Publishing
    # ══════════════════════════════════════════════════════════════════════

    def _deliver(event):
        """Runs on the bot loop. Stores in the backlog and pushes to clients."""
        STATE["backlog"].append(event)
        dead = []
        for q in list(STATE["clients"]):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                # Slow client: drop its oldest instead of stalling the loop.
                try:
                    q.get_nowait()
                    q.put_nowait(event)
                except Exception:
                    dead.append(q)
            except Exception:
                dead.append(q)
        for q in dead:
            STATE["clients"].discard(q)

    def publish(event, filtered=True):
        """Safe to call from any thread and from sync context."""
        if filtered and event.get("kind") == "toast" and not allowed(event):
            STATE["blocked"] += 1
            return False
        loop = STATE.get("loop") or getattr(bot, "loop", None)
        if loop is None or loop.is_closed():
            return False
        STATE["seq"] += 1
        event["seq"] = STATE["seq"]
        event.setdefault("ts", time.time())
        if event.get("kind") == "toast":
            mark_seen(event.get("title"), event.get("text"))
        try:
            loop.call_soon_threadsafe(_deliver, event)
        except RuntimeError:
            return False
        return True

    def _trim(value, limit=400):
        if value is None:
            return None
        s = str(value)
        return s if len(s) <= limit else s[: limit - 1] + "…"

    def build_event(text=None, title=None, url=None, kind=None, message=None,
                    source="showToast"):
        """Normalises a notification into a JSON payload, enriched when a
        discord.Message is available."""
        event = {
            "v": 1,
            "kind": "toast",
            "title": _trim(title, 120) or "Nighty",
            "text": _trim(text) or "",
            "url": _trim(url, 500),
            "type": (str(kind).upper() if kind else "INFO"),
            "source": source,
        }

        if message is not None:
            try:
                author = getattr(message, "author", None)
                if author is not None:
                    event["author"] = {
                        "name": getattr(author, "display_name", None) or getattr(author, "name", None),
                        "id": str(getattr(author, "id", "") or ""),
                    }
                    try:
                        avatar = getattr(author, "display_avatar", None) or getattr(author, "avatar", None)
                        if avatar is not None:
                            event["author"]["avatar"] = str(getattr(avatar, "url", "") or "")
                    except Exception:
                        pass

                guild = getattr(message, "guild", None)
                channel = getattr(message, "channel", None)
                event["context"] = {
                    "guild": getattr(guild, "name", None),
                    "guild_id": str(getattr(guild, "id", "") or "") or None,
                    "channel": getattr(channel, "name", None),
                    "channel_id": str(getattr(channel, "id", "") or "") or None,
                    "message_id": str(getattr(message, "id", "") or "") or None,
                }
                if not event.get("url"):
                    event["url"] = _trim(getattr(message, "jump_url", None), 500)
                try:
                    files = [str(a.url) for a in (getattr(message, "attachments", None) or [])]
                    if files:
                        event["attachments"] = files[:4]
                except Exception:
                    pass
            except Exception:
                # Enrichment is a bonus. It must never break the toast.
                pass

        return event

    # ══════════════════════════════════════════════════════════════════════
    # Capture path 1: showToast
    # ══════════════════════════════════════════════════════════════════════

    def install_patch():
        current = globals().get("showToast")
        if current is None:
            log("showToast does not exist in this build; interception disabled.", "ERROR")
            return False

        # Store the original ONCE. On reload, `current` is already our wrapper.
        if getattr(current, "_toast_bridge", False):
            original = STATE.get("original") or getattr(current, "_original", None)
        else:
            original = current
            STATE["original"] = original

        if original is None:
            log("could not find the original showToast.", "ERROR")
            return False

        def showToast_bridge(*args, **kwargs):
            # 1) Forward. Shielded: a failure here must not break the caller.
            try:
                if CFG.get("enabled") and CFG.get("intercept"):
                    text = args[0] if args else kwargs.get("text")
                    publish(build_event(
                        text=text,
                        title=kwargs.get("title"),
                        url=kwargs.get("url"),
                        kind=kwargs.get("type_") or kwargs.get("type"),
                        message=kwargs.get("message"),
                        source="showToast",
                    ))
            except Exception:
                pass

            # 2) Original behaviour preserved.
            if CFG.get("mirror_locally", True):
                return original(*args, **kwargs)
            return None

        showToast_bridge._toast_bridge = True
        showToast_bridge._original = original
        globals()["showToast"] = showToast_bridge
        return True

    def remove_patch():
        original = STATE.get("original")
        if original is not None:
            globals()["showToast"] = original

    # Explicit API for new scripts: remoteToast("text", title="...")
    def remoteToast(text=None, title=None, url=None, type_="INFO", message=None):
        """Send a toast ONLY to the local PC, skipping the VPS toast."""
        publish(build_event(text=text, title=title, url=url,
                            kind=type_, message=message, source="remoteToast"))

    globals()["remoteToast"] = remoteToast

    # ══════════════════════════════════════════════════════════════════════
    # Capture path 2: the Notification Center
    #
    # Confirmed format on build 2.6:
    #   {'type': 'INFO', 'text': 'You got pinged | someone | message',
    #    'id': '<uuid>', 'created_at': 1786319386, 'emojis': {},
    #    'discordChannel': 'Direct Message with ...', 'channel': {'name': ...},
    #    'url': 'discord://discord.com/channels/...'}
    #
    # Note there is NO title field: everything arrives in 'text', separated by
    # ' | ', which is how the Notification Center renders it. The other field
    # names below are kept as a safety net in case the format changes.
    # ══════════════════════════════════════════════════════════════════════

    TITLE_KEYS = ("title", "name", "header", "subject")
    TEXT_KEYS = ("text", "description", "message", "content", "body")
    URL_KEYS = ("url", "jump_url", "jumpUrl", "link", "href")
    ID_KEYS = ("id", "uuid", "key", "_id", "notification_id")
    TIME_KEYS = ("created_at", "createdAt", "timestamp", "time", "date")
    TYPE_KEYS = ("type", "level", "severity", "kind")
    CHANNEL_KEYS = ("discordChannel", "channel_name", "channel")

    def _field(item, keys):
        for k in keys:
            try:
                v = item.get(k) if isinstance(item, dict) else getattr(item, k, None)
            except Exception:
                v = None
            if v not in (None, ""):
                return v
        return None

    def _split_text(text):
        """'Daily backup | Full backup complete: x' -> ('Daily backup', 'Full ...').

        The center joins title and body with ' | '. With no separator, the whole
        string becomes the body and the title is left empty.
        """
        if not text:
            return None, text
        parts = str(text).split("|", 1)
        if len(parts) == 2 and parts[0].strip():
            return parts[0].strip(), parts[1].strip()
        return None, str(text).strip()

    def _when(item):
        ts = _field(item, TIME_KEYS)
        try:
            return float(ts)
        except (TypeError, ValueError):
            return 0.0

    def _flatten(data):
        """The source may return a list, or a dict grouped by category."""
        if data is None:
            return []
        if isinstance(data, (list, tuple)):
            return list(data)
        if isinstance(data, dict):
            out = []
            for v in data.values():
                if isinstance(v, (list, tuple)):
                    out.extend(v)
            return out if out else [data]
        return []

    def _identity(item):
        ident = _field(item, ID_KEYS)
        if ident is not None:
            return f"id:{ident}"
        base = (f"{_field(item, TITLE_KEYS)}|{_field(item, TEXT_KEYS)}"
                f"|{_field(item, TIME_KEYS)}")
        return "h:" + hashlib.sha1(base.encode("utf-8", "ignore")).hexdigest()

    async def _read_source(name):
        """Reads one possible source. None means unavailable in this build."""
        if name == "__all_notifications__":
            data = globals().get("__all_notifications__")
            if data is None:
                return None
        elif name == "main_api.getAllNotifications":
            api = globals().get("main_api")
            fn = getattr(api, "getAllNotifications", None) if api else None
            if fn is None:
                return None
            data = fn()
        else:
            fn = globals().get(name)
            if not callable(fn):
                return None
            data = fn()
        if inspect.isawaitable(data):
            data = await data
        return _flatten(data)

    # The global is the primary source: it is the very list backing the center,
    # with no layer in between. The others are fallbacks.
    SOURCES = ("__all_notifications__", "main_api.getAllNotifications", "getNotifications")

    async def read_center():
        preferred = STATE.get("center_source")
        order = ([preferred] + [s for s in SOURCES if s != preferred]) if preferred else list(SOURCES)

        problems = []
        for name in order:
            try:
                data = await _read_source(name)
            except Exception as e:
                problems.append(f"{name}: {type(e).__name__}: {e}")
                continue
            if data is None:
                continue
            if STATE.get("center_source") != name:
                STATE["center_source"] = name
                log(f"reading the center through {name}")
            STATE["center_error"] = None
            return data

        STATE["center_error"] = "; ".join(problems) or "no source available"
        return None

    async def watch_center():
        """Polls the center and forwards whatever is new."""
        # The first read only catalogues what is already there: nobody wants the
        # entire history dumped on them when the bridge starts.
        initial = await read_center()
        if initial is None:
            log(f"center unavailable ({STATE['center_error']}); "
                "capture will rely on showToast only.", "ERROR")
            return
        for item in initial:
            STATE["center_ids"].append(_identity(item))
        log(f"center connected: ignoring {len(initial)} existing notifications.")

        first_sample = True
        while True:
            try:
                await asyncio.sleep(max(0.5, float(CFG.get("center_interval") or 2.0)))
                if not CFG.get("capture_center", True) or not CFG.get("enabled"):
                    continue

                current = await read_center()
                if current is None:
                    await asyncio.sleep(10)
                    continue

                known = STATE["center_ids"]
                fresh = [i for i in current if _identity(i) not in known]
                if not fresh:
                    continue

                # created_at decides the order. Nighty's list is chronological,
                # but sorting explicitly protects against that changing.
                fresh.sort(key=_when)

                for item in fresh:
                    STATE["center_ids"].append(_identity(item))

                    if first_sample:
                        # Helps diagnose an unrecognised field layout.
                        fields = (list(item.keys()) if isinstance(item, dict)
                                  else [a for a in dir(item) if not a.startswith("_")][:20])
                        log(f"center format: {fields}")
                        first_sample = False

                    raw = _field(item, TEXT_KEYS)
                    title = _field(item, TITLE_KEYS)
                    if title:
                        text = raw
                    else:
                        title, text = _split_text(raw)

                    if not title and not text:
                        continue
                    if seen_recently(title, text):
                        continue          # already came through showToast

                    event = build_event(
                        text=text,
                        title=title,
                        url=_field(item, URL_KEYS),
                        kind=_field(item, TYPE_KEYS),
                        source="notificationCenter",
                    )

                    channel = _field(item, CHANNEL_KEYS)
                    if isinstance(channel, dict):
                        channel = channel.get("name")
                    if channel:
                        event["context"] = {"channel": str(channel)}

                    STATE["center_total"] += 1
                    publish(event)
            except asyncio.CancelledError:
                return
            except Exception:
                log("center reader error:\n" + traceback.format_exc(), "ERROR")
                await asyncio.sleep(10)

    # ══════════════════════════════════════════════════════════════════════
    # Capture path 3: watched channels  (the Custom Features bridge)
    #
    # Custom Features cannot make HTTP requests - every action it offers is a
    # Discord operation. But it CAN send a message. So: give your feature a
    # "Send Message" action pointing at a private channel, list that channel
    # here, and the message becomes a toast on your PC.
    # ══════════════════════════════════════════════════════════════════════

    def watched_ids():
        return {str(c).strip() for c in (CFG.get("watch_channels") or []) if str(c).strip()}

    def install_listener():
        previous = STATE.get("listener")
        if previous is not None:
            try:
                bot.remove_listener(previous, "on_message")
            except Exception:
                pass
            STATE["listener"] = None

        async def on_watched_message(message):
            try:
                if not CFG.get("enabled"):
                    return
                ids = watched_ids()
                if not ids:
                    return
                channel = getattr(message, "channel", None)
                if str(getattr(channel, "id", "")) not in ids:
                    return

                content = (getattr(message, "clean_content", None)
                           or getattr(message, "content", None) or "")
                if not content:
                    embeds = getattr(message, "embeds", None) or []
                    if embeds:
                        first = embeds[0]
                        content = (getattr(first, "description", None)
                                   or getattr(first, "title", None) or "(embed)")
                if not content:
                    return

                author = getattr(message, "author", None)
                name = (getattr(author, "display_name", None)
                        or getattr(author, "name", None) or "Custom Feature")

                STATE["channel_total"] += 1
                publish(build_event(text=content, title=name,
                                    message=message, source="watchedChannel"))
            except Exception:
                log("watched channel listener error:\n" + traceback.format_exc(), "ERROR")

        try:
            bot.add_listener(on_watched_message, "on_message")
            STATE["listener"] = on_watched_message
            return True
        except Exception as e:
            log(f"could not register the channel listener: {e}", "ERROR")
            return False

    # ══════════════════════════════════════════════════════════════════════
    # HTTP / SSE server
    # ══════════════════════════════════════════════════════════════════════

    def authorised(request):
        expected = CFG.get("token") or ""
        if not expected:
            return False
        given = request.query.get("token") or ""
        if not given:
            header = request.headers.get("Authorization", "")
            if header.lower().startswith("bearer "):
                given = header[7:].strip()
        return secrets.compare_digest(str(given), str(expected))

    async def handle_health(request):
        return web.json_response({
            "ok": True,
            "service": "nighty-remote-toast",
            "clients": len(STATE["clients"]),
            "seq": STATE["seq"],
        })

    async def handle_notify(request):
        """Lets anything push a toast (curl, another script, a webhook relay)."""
        if not authorised(request):
            return web.json_response({"error": "unauthorized"}, status=401)
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "invalid json"}, status=400)
        publish(build_event(
            text=body.get("text"),
            title=body.get("title"),
            url=body.get("url"),
            kind=body.get("type"),
            source=body.get("source") or "http",
        ))
        return web.json_response({"ok": True, "seq": STATE["seq"]})

    async def handle_events(request):
        """SSE stream. `?since=N` replays only what the client missed."""
        if not authorised(request):
            return web.json_response({"error": "unauthorized"}, status=401)

        response = web.StreamResponse(status=200, headers={
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",     # stops buffering behind a proxy
        })
        await response.prepare(request)

        q = asyncio.Queue(maxsize=200)
        STATE["clients"].add(q)

        async def write(event):
            data = json.dumps(event, ensure_ascii=False)
            name = event.get("kind") or "toast"
            # Only sequenced events carry an id: config must stay out of the
            # numbering, or it would break the Last-Event-ID resume.
            header = f"id: {event['seq']}\n" if event.get("seq") else ""
            await response.write(
                f"{header}event: {name}\ndata: {data}\n\n".encode("utf-8")
            )

        try:
            # Settings first, so the very first toast is drawn on the right
            # side, with the right duration, without a second round trip.
            check_settings()
            await write(config_event())

            try:
                since = int(request.query.get("since")
                            or request.headers.get("Last-Event-ID") or 0)
            except (TypeError, ValueError):
                since = 0
            if since:
                for event in list(STATE["backlog"]):
                    if event.get("seq", 0) > since:
                        await write(event)

            await response.write(f": connected seq={STATE['seq']}\n\n".encode("utf-8"))

            while True:
                try:
                    event = await asyncio.wait_for(q.get(), timeout=20)
                    await write(event)
                except asyncio.TimeoutError:
                    # Keepalive: holds the connection against proxy/NAT timeouts.
                    await response.write(b": ping\n\n")
        except (asyncio.CancelledError, ConnectionResetError, ConnectionError):
            pass
        except Exception as e:
            log(f"SSE client dropped: {type(e).__name__}: {e}", "INFO")
        finally:
            STATE["clients"].discard(q)
        return response

    def broadcast_config():
        """Sends config to everyone without spending a seq or hitting the backlog."""
        event = config_event()
        for q in list(STATE["clients"]):
            try:
                q.put_nowait(event)
            except Exception:
                pass

    async def watch_settings():
        """Detects /settings toastsettings|toastnotifications and propagates."""
        while True:
            try:
                await asyncio.sleep(4)
                if CFG.get("follow_nighty_settings", True) and check_settings():
                    log("toast settings changed; notifying clients.")
                    broadcast_config()
            except asyncio.CancelledError:
                return
            except Exception:
                await asyncio.sleep(10)

    async def stop_server():
        runner = STATE.get("runner")
        STATE["runner"] = None
        STATE["serving"] = None

        for key in ("watcher", "poller"):
            task = STATE.get(key)
            STATE[key] = None
            if task is not None:
                task.cancel()

        if runner is not None:
            try:
                await runner.cleanup()
            except Exception:
                pass

    async def start_server():
        await stop_server()
        if not CFG.get("enabled"):
            log("bridge disabled in config; server not started.")
            return

        app = web.Application()
        app.router.add_get("/health", handle_health)
        app.router.add_get("/events", handle_events)
        app.router.add_post("/notify", handle_notify)

        runner = web.AppRunner(app)
        await runner.setup()
        host = CFG.get("host") or "0.0.0.0"
        port = int(CFG.get("port") or 8787)
        try:
            site = web.TCPSite(runner, host, port, reuse_address=True)
            await site.start()
        except OSError as e:
            STATE["error"] = f"{type(e).__name__}: {e}"
            log(f"could not bind {host}:{port} -> {e}", "ERROR")
            try:
                await runner.cleanup()
            except Exception:
                pass
            return

        STATE["runner"] = runner
        STATE["serving"] = (host, port)
        STATE["error"] = None
        STATE["watcher"] = asyncio.ensure_future(watch_settings())
        if CFG.get("capture_center", True):
            STATE["poller"] = asyncio.ensure_future(watch_center())
        log(f"listening on http://{host}:{port}/events")

    def restart():
        loop = STATE.get("loop") or getattr(bot, "loop", None)
        if loop is not None:
            loop.create_task(start_server())

    # ══════════════════════════════════════════════════════════════════════
    # Boot
    # ══════════════════════════════════════════════════════════════════════

    STATE["loop"] = getattr(bot, "loop", None) or asyncio.get_event_loop()

    if CFG.get("intercept"):
        if install_patch():
            log("showToast intercepted - toasts from every script are forwarded.")
    else:
        remove_patch()

    install_listener()
    restart()

    # ══════════════════════════════════════════════════════════════════════
    # Components V2 Slash Commands (/toastbridge ...)
    # ══════════════════════════════════════════════════════════════════════

    ACCENT_INFO = 0x40A0C6
    ACCENT_SUCCESS = 0x43B581
    ACCENT_ERROR = 0xED4245

    async def send_v2(interaction, view, private=None):
        if private is None:
            private = bool(getConfigData().get("private"))

        if not interaction.response.is_done():
            return await interaction.response.send_message(
                view=view,
                ephemeral=private
            )

        deferred = (
            interaction.response.type
            == discord_bot.InteractionResponseType.deferred_channel_message
        )
        if deferred and not interaction.extras.get("v2_placeholder_used"):
            interaction.extras["v2_placeholder_used"] = True
            return await interaction.edit_original_response(view=view)

        return await interaction.followup.send(view=view, ephemeral=private)

    def _avatar_url():
        try:
            avatar = getattr(bot.user, "display_avatar", None) or getattr(bot.user, "avatar", None)
            if avatar is not None and getattr(avatar, "url", None):
                return str(avatar.url)
        except Exception:
            pass
        return None

    def _make_card_view(title, body, accent=ACCENT_INFO, buttons=None):
        class CardView(discord_bot.ui.LayoutView):
            def __init__(self):
                super().__init__(timeout=300)
                c = discord_bot.ui.Container(accent_color=accent)
                thumb = _avatar_url()
                if thumb:
                    c.add_item(
                        discord_bot.ui.Section(
                            discord_bot.ui.TextDisplay(f"## {title}\n{body}"),
                            accessory=discord_bot.ui.Thumbnail(thumb)
                        )
                    )
                else:
                    c.add_item(discord_bot.ui.TextDisplay(f"## {title}\n{body}"))
                if buttons:
                    c.add_item(discord_bot.ui.Separator())
                    c.add_item(discord_bot.ui.ActionRow(*buttons))
                self.add_item(c)
        return CardView()

    class StatusView(discord_bot.ui.LayoutView):
        def __init__(self):
            super().__init__(timeout=300)
            self.notice = ""
            self.render()

        def _body(self):
            serving = STATE.get("serving")
            s = STATE.get("settings") or {}
            where = f"`{serving[0]}:{serving[1]}`" if serving else "`not started`"
            lines = [
                f"**Bridge:** {'Online' if CFG.get('enabled') else 'Disabled'} on {where}",
                f"**Clients:** `{len(STATE['clients'])}` | **Events:** `{STATE['seq']}` | **Blocked:** `{STATE['blocked']}`",
                f"**showToast:** {'On' if CFG.get('intercept') else 'Off'} | **Center:** {'On' if CFG.get('capture_center') else 'Off'} (`{STATE['center_total']}` via `{STATE.get('center_source') or '-'}`)",
                f"**Watched channels:** `{len(watched_ids())}` (`{STATE['channel_total']}` forwarded)",
                f"**Follow /settings:** {'On' if CFG.get('follow_nighty_settings') else 'Off'} (side=`{s.get('side') or 'default'}`, dur=`{s.get('duration_ms') or 'default'}`)",
            ]
            if STATE.get("error"):
                lines.append(f"**Server error:** `{STATE['error']}`")
            if STATE.get("center_error"):
                lines.append(f"**Center error:** `{STATE['center_error']}`")
            if self.notice:
                lines.append(f"\n> {self.notice}")
            return "\n".join(lines)

        def render(self):
            self.clear_items()
            refresh_btn = discord_bot.ui.Button(
                label="Refresh",
                style=discord_bot.ButtonStyle.secondary
            )
            test_btn = discord_bot.ui.Button(
                label="Send Test",
                style=discord_bot.ButtonStyle.success
            )
            reload_btn = discord_bot.ui.Button(
                label="Reload Config",
                style=discord_bot.ButtonStyle.primary
            )
            refresh_btn.callback = self.on_refresh
            test_btn.callback = self.on_test
            reload_btn.callback = self.on_reload

            container = discord_bot.ui.Container(accent_color=ACCENT_INFO)
            thumb = _avatar_url()
            header = f"## Beacon Toast Bridge\n{self._body()}"
            if thumb:
                container.add_item(
                    discord_bot.ui.Section(
                        discord_bot.ui.TextDisplay(header),
                        accessory=discord_bot.ui.Thumbnail(thumb)
                    )
                )
            else:
                container.add_item(discord_bot.ui.TextDisplay(header))
            container.add_item(discord_bot.ui.Separator())
            container.add_item(discord_bot.ui.ActionRow(refresh_btn, test_btn, reload_btn))
            self.add_item(container)

        async def on_refresh(self, interaction):
            self.notice = "Status refreshed."
            self.render()
            await interaction.response.edit_message(view=self)

        async def on_test(self, interaction):
            remoteToast(
                text="Toast Bridge connected and forwarding to Beacon.",
                title="Beacon Test",
                type_="SUCCESS",
            )
            self.notice = f"Sent test toast to {len(STATE['clients'])} client(s)."
            self.render()
            await interaction.response.edit_message(view=self)

        async def on_reload(self, interaction):
            before = (CFG.get("host"), CFG.get("port"))
            fresh = load_config()
            CFG.clear()
            CFG.update(fresh)
            check_settings(force=True)
            broadcast_config()
            install_listener()
            if (CFG.get("host"), CFG.get("port")) != before:
                restart()
                self.notice = "Config reloaded and server restarted."
            else:
                self.notice = "Config reloaded from disk."
            self.render()
            await interaction.response.edit_message(view=self)

    class TokenView(discord_bot.ui.LayoutView):
        def __init__(self):
            super().__init__(timeout=180)
            self.notice = ""
            self.render()

        def render(self):
            self.clear_items()
            regen_btn = discord_bot.ui.Button(
                label="Regenerate Token",
                style=discord_bot.ButtonStyle.danger
            )
            regen_btn.callback = self.on_regen

            body = (
                f"Paste this token into Beacon under **Bridges**.\n"
                f"```\n{CFG.get('token')}\n```"
            )
            if self.notice:
                body += f"\n> {self.notice}"

            container = discord_bot.ui.Container(accent_color=ACCENT_INFO)
            container.add_item(discord_bot.ui.TextDisplay(f"## Bridge Token\n{body}"))
            container.add_item(discord_bot.ui.Separator())
            container.add_item(discord_bot.ui.ActionRow(regen_btn))
            self.add_item(container)

        async def on_regen(self, interaction):
            CFG["token"] = secrets.token_urlsafe(24)
            save_config(CFG)
            self.notice = "Generated new token. Update your Beacon bridge profile."
            self.render()
            await interaction.response.edit_message(view=self)

    class FiltersView(discord_bot.ui.LayoutView):
        def __init__(self):
            super().__init__(timeout=300)
            self.notice = ""
            self.render()

        def render(self):
            self.clear_items()
            filters = CFG.setdefault("filters", dict(DEFAULTS["filters"]))
            blocked = filters.get("block") or []
            only = filters.get("only_allow") or []

            block_lines = "\n".join(f"`{i}.` `{p}`" for i, p in enumerate(blocked, 1)) or "_None_"
            allow_lines = "\n".join(f"`{i}.` `{p}`" for i, p in enumerate(only, 1)) or "_All events pass_"

            body = (
                f"Patterns match against `title | text`.\n"
                f"**Regex:** `{'ON' if filters.get('regex') else 'OFF'}` | **Blocked count:** `{STATE['blocked']}`\n\n"
                f"**Block List**\n{block_lines}\n\n"
                f"**Only Allow**\n{allow_lines}"
            )
            if self.notice:
                body += f"\n\n> {self.notice}"

            regex_btn = discord_bot.ui.Button(
                label=f"Regex: {'ON' if filters.get('regex') else 'OFF'}",
                style=discord_bot.ButtonStyle.secondary
            )
            clear_btn = discord_bot.ui.Button(
                label="Clear Block List",
                style=discord_bot.ButtonStyle.danger,
                disabled=len(blocked) == 0
            )
            regex_btn.callback = self.on_toggle_regex
            clear_btn.callback = self.on_clear

            container = discord_bot.ui.Container(accent_color=ACCENT_INFO)
            container.add_item(discord_bot.ui.TextDisplay(f"## Toast Bridge Filters\n{body}"))
            container.add_item(discord_bot.ui.Separator())
            container.add_item(discord_bot.ui.ActionRow(regex_btn, clear_btn))
            self.add_item(container)

        async def on_toggle_regex(self, interaction):
            filters = CFG.setdefault("filters", dict(DEFAULTS["filters"]))
            filters["regex"] = not bool(filters.get("regex"))
            save_config(CFG)
            self.notice = f"Regex set to {'ON' if filters['regex'] else 'OFF'}."
            self.render()
            await interaction.response.edit_message(view=self)

        async def on_clear(self, interaction):
            filters = CFG.setdefault("filters", dict(DEFAULTS["filters"]))
            filters["block"] = []
            save_config(CFG)
            self.notice = "Cleared block list."
            self.render()
            await interaction.response.edit_message(view=self)

    class SettingsMirrorView(discord_bot.ui.LayoutView):
        def __init__(self):
            super().__init__(timeout=300)
            self.notice = ""
            self.render()

        def render(self):
            self.clear_items()
            check_settings(force=True)
            s = STATE.get("settings") or {}
            events = s.get("events") or {}
            on = [k for k, v in events.items() if v]
            off = [k for k, v in events.items() if not v]

            body = (
                f"**Toast enabled:** `{'YES' if s.get('enabled') else 'NO'}`\n"
                f"**Side:** `{s.get('side') or 'default'}` | **Duration:** `{s.get('duration_ms') or 'default'}`\n"
                f"**Image URL:** `{s.get('image_url') or 'default'}`\n"
                f"**Events ON:** {', '.join(f'`{k}`' for k in on) or '_None_'}\n"
                f"**Events OFF:** {', '.join(f'`{k}`' for k in off) or '_None_'}"
            )
            if self.notice:
                body += f"\n\n> {self.notice}"

            sync_btn = discord_bot.ui.Button(
                label="Re-read & Broadcast",
                style=discord_bot.ButtonStyle.primary
            )
            sync_btn.callback = self.on_sync

            container = discord_bot.ui.Container(accent_color=ACCENT_INFO)
            container.add_item(discord_bot.ui.TextDisplay(f"## Mirrored Nighty Settings\n{body}"))
            container.add_item(discord_bot.ui.Separator())
            container.add_item(discord_bot.ui.ActionRow(sync_btn))
            self.add_item(container)

        async def on_sync(self, interaction):
            check_settings(force=True)
            broadcast_config()
            self.notice = "Re-read notifications.json and pushed config to Beacon."
            self.render()
            await interaction.response.edit_message(view=self)

    @slashCommand(
        name="status",
        description="Show Toast Bridge status and quick actions",
        group="toastbridge",
        group_description="Beacon Nighty Toast Bridge controls"
    )
    async def slash_tb_status(interaction: discord_bot.Interaction):
        await send_v2(interaction, StatusView())

    @slashCommand(
        name="test",
        description="Send a test toast to connected Beacon clients",
        group="toastbridge"
    )
    async def slash_tb_test(interaction: discord_bot.Interaction):
        remoteToast(
            text="Toast Bridge connected and forwarding to Beacon.",
            title="Beacon Test",
            type_="SUCCESS",
        )
        view = _make_card_view(
            "Test Toast Sent",
            f"Delivered to `{len(STATE['clients'])}` connected client(s).",
            accent=ACCENT_SUCCESS,
        )
        await send_v2(interaction, view)

    @slashCommand(
        name="token",
        description="Show your private Beacon connection token",
        group="toastbridge"
    )
    async def slash_tb_token(interaction: discord_bot.Interaction):
        await send_v2(interaction, TokenView(), private=True)

    @slashCommand(
        name="filters",
        description="View and manage Toast Bridge filter rules",
        group="toastbridge"
    )
    async def slash_tb_filters(interaction: discord_bot.Interaction):
        await send_v2(interaction, FiltersView())

    @slashCommand(
        name="block",
        description="Add a filter pattern to block matching toasts",
        group="toastbridge"
    )
    @app_commands.describe(pattern="Text or regex matched against 'title | text'")
    async def slash_tb_block(interaction: discord_bot.Interaction, pattern: str):
        cleaned = pattern.strip()
        if not cleaned:
            await send_v2(
                interaction,
                _make_card_view("Invalid Pattern", "Provide a non-empty pattern.", accent=ACCENT_ERROR),
                private=True,
            )
            return
        filters = CFG.setdefault("filters", dict(DEFAULTS["filters"]))
        rules = filters.setdefault("block", [])
        if cleaned not in rules:
            rules.append(cleaned)
            save_config(CFG)
        await send_v2(
            interaction,
            _make_card_view("Block Rule Added", f"Blocking `{cleaned}`.", accent=ACCENT_SUCCESS),
        )

    @slashCommand(
        name="unblock",
        description="Remove a block rule or clear all block rules",
        group="toastbridge"
    )
    @app_commands.describe(rule="Rule to remove, or 'all' to clear")
    async def slash_tb_unblock(interaction: discord_bot.Interaction, rule: str):
        filters = CFG.setdefault("filters", dict(DEFAULTS["filters"]))
        rules = filters.setdefault("block", [])
        target = rule.strip()
        if target.lower() == "all":
            rules.clear()
            save_config(CFG)
            msg = "Cleared all block rules."
        elif target in rules:
            rules.remove(target)
            save_config(CFG)
            msg = f"Removed `{target}`."
        elif target.isdigit() and 1 <= int(target) <= len(rules):
            removed = rules.pop(int(target) - 1)
            save_config(CFG)
            msg = f"Removed `{removed}`."
        else:
            await send_v2(
                interaction,
                _make_card_view("Rule Not Found", f"No block rule matches `{target}`.", accent=ACCENT_ERROR),
                private=True,
            )
            return
        await send_v2(interaction, _make_card_view("Block List Updated", msg, accent=ACCENT_SUCCESS))

    @slash_tb_unblock.autocomplete("rule")
    async def slash_tb_unblock_ac(interaction: discord_bot.Interaction, current: str):
        query = current.casefold()
        rules = (CFG.get("filters") or {}).get("block") or []
        choices = [app_commands.Choice(name="all (clear all rules)", value="all")] if "all".startswith(query) or not query else []
        for r in rules:
            if query in r.casefold():
                choices.append(app_commands.Choice(name=r[:100], value=r[:100]))
        return choices[:25]

    @slashCommand(
        name="watch",
        description="List watched channels or add a channel for Custom Features",
        group="toastbridge"
    )
    @app_commands.describe(channel_id="Discord channel ID to watch (omit to list)")
    async def slash_tb_watch(interaction: discord_bot.Interaction, channel_id: str = ""):
        channels = CFG.setdefault("watch_channels", [])
        target = channel_id.strip()
        if not target:
            listed = "\n".join(f"- `{c}`" for c in channels) or "_None_"
            body = f"**Forwarded from channels:** `{STATE['channel_total']}`\n\n{listed}"
            await send_v2(interaction, _make_card_view("Watched Channels", body))
            return
        if not target.isdigit():
            await send_v2(
                interaction,
                _make_card_view("Invalid Channel ID", "Channel IDs contain digits only.", accent=ACCENT_ERROR),
                private=True,
            )
            return
        if target not in [str(c) for c in channels]:
            channels.append(target)
            save_config(CFG)
            install_listener()
        await send_v2(
            interaction,
            _make_card_view("Channel Watched", f"Forwarding messages from `{target}`.", accent=ACCENT_SUCCESS),
        )

    @slashCommand(
        name="unwatch",
        description="Stop watching a channel or clear all watched channels",
        group="toastbridge"
    )
    @app_commands.describe(target="Channel ID to remove, or 'all'")
    async def slash_tb_unwatch(interaction: discord_bot.Interaction, target: str):
        cleaned = target.strip()
        channels = CFG.setdefault("watch_channels", [])
        if cleaned.lower() == "all":
            channels.clear()
            msg = "Cleared all watched channels."
        else:
            CFG["watch_channels"] = [c for c in channels if str(c) != cleaned]
            msg = f"Stopped watching `{cleaned}`."
        save_config(CFG)
        install_listener()
        await send_v2(interaction, _make_card_view("Watch List Updated", msg, accent=ACCENT_SUCCESS))

    @slash_tb_unwatch.autocomplete("target")
    async def slash_tb_unwatch_ac(interaction: discord_bot.Interaction, current: str):
        query = current.casefold()
        channels = [str(c) for c in (CFG.get("watch_channels") or [])]
        choices = [app_commands.Choice(name="all (clear all channels)", value="all")] if "all".startswith(query) or not query else []
        for c in channels:
            if query in c.casefold():
                choices.append(app_commands.Choice(name=c, value=c))
        return choices[:25]

    @slashCommand(
        name="settings",
        description="Show mirrored Nighty /settings toast values",
        group="toastbridge"
    )
    async def slash_tb_settings(interaction: discord_bot.Interaction):
        await send_v2(interaction, SettingsMirrorView())

    @slashCommand(
        name="reload",
        description="Re-read toastBridge.json from disk",
        group="toastbridge"
    )
    async def slash_tb_reload(interaction: discord_bot.Interaction):
        before = (CFG.get("host"), CFG.get("port"))
        fresh = load_config()
        CFG.clear()
        CFG.update(fresh)
        check_settings(force=True)
        broadcast_config()
        install_listener()
        if (CFG.get("host"), CFG.get("port")) != before:
            restart()
            msg = "Config reloaded. Host or port changed; server restarted."
        else:
            msg = "Config reloaded from disk."
        await send_v2(interaction, _make_card_view("Config Reloaded", msg, accent=ACCENT_SUCCESS))

    # ══════════════════════════════════════════════════════════════════════
    # Tab UI (Clean 2-column dashboard, disallow_shrink=True, zero clipping)
    # ══════════════════════════════════════════════════════════════════════

    try:
        tab = Tab(name="Toast Bridge", title="Beacon Toast Bridge", icon="bell", gap=4)
        root = tab.create_container(type="rows", width="full", height="auto", gap=4)

        def filter_cfg():
            return CFG.setdefault("filters", dict(DEFAULTS["filters"]))

        # ---- Top Status Bar ----------------------------------------------
        hero = root.create_card(width="full", height="auto", gap=3, disallow_shrink=True)
        hero_top = hero.create_group(
            type="columns",
            vertical_align="center",
            horizontal_align="start",
            gap=4,
            full_width=True,
        )
        hero_info = hero_top.create_group(type="rows", gap=1, full_width=True)
        status_title = hero_info.create_ui_element(
            UI.Text, content="", size="lg", weight="bold"
        )
        status_sub = hero_info.create_ui_element(
            UI.Text, content="", size="sm", color="#94A3B8"
        )

        def status_lines():
            serving = STATE.get("serving")
            if serving:
                headline = f"Online on {serving[0]}:{serving[1]}"
            elif STATE.get("error"):
                headline = f"Error: {STATE['error']}"
            else:
                headline = "Stopped"
            center = STATE.get("center_error") or f"{STATE['center_total']} captured"
            detail = (
                f"Clients: {len(STATE['clients'])}   |   "
                f"Events: {STATE['seq']}   |   "
                f"Blocked: {STATE['blocked']}   |   "
                f"Center: {center}"
            )
            return headline, detail

        def refresh_status():
            try:
                h, d = status_lines()
                status_title.content = h
                status_sub.content = d
            except Exception:
                pass

        refresh_status()

        hero_actions = hero.create_group(type="columns", gap=2, full_width=False)

        def send_test():
            remoteToast(
                text="Toast Bridge connected and forwarding to Beacon.",
                title="Beacon Test",
                type_="SUCCESS",
            )
            refresh_status()
            tab.toast(
                "Test Sent",
                f"Delivered to {len(STATE['clients'])} connected client(s).",
                "SUCCESS",
            )

        def apply_changes():
            save_config(CFG)
            restart()
            refresh_status()
            tab.toast("Bridge Restarted", "Applied connection settings.", "SUCCESS")

        hero_actions.create_ui_element(
            UI.Button, label="Send Test", color="success", variant="solid", onClick=send_test
        )
        hero_actions.create_ui_element(
            UI.Button, label="Apply & Restart", color="primary", variant="solid", onClick=apply_changes
        )
        hero_actions.create_ui_element(
            UI.Button, label="Refresh", color="default", variant="bordered", onClick=refresh_status
        )

        # ---- Row 1: Connection + Capture & Nighty Sync -------------------
        row_main = root.create_container(type="columns", width="full", height="auto", gap=4)

        conn_card = row_main.create_card(width="full", height="auto", gap=3, disallow_shrink=True)
        conn_card.create_ui_element(UI.Text, content="Connection", size="base", weight="bold")

        port_input = conn_card.create_ui_element(
            UI.Input,
            label="Port",
            value=str(CFG.get("port")),
            placeholder="8787",
            description="Open this TCP port on your VPS firewall. Port 80 belongs to Nighty Web UI.",
            full_width=True,
        )

        def on_port(value):
            raw = str(value or "").strip()
            if not raw.isdigit() or not (1 <= int(raw) <= 65535) or int(raw) == 80:
                port_input.invalid = True
                port_input.error_message = "Enter a valid port (1 to 65535, not 80)."
                return
            port_input.invalid = False
            port_input.error_message = ""
            CFG["port"] = int(raw)
            save_config(CFG)

        port_input.onInput = on_port

        token_field = conn_card.create_ui_element(
            UI.Input,
            label="Bridge Token",
            value=str(CFG.get("token")),
            description="Paste into Beacon under Bridges, or run /toastbridge token in Discord.",
            full_width=True,
            readonly=True,
        )

        def new_token():
            CFG["token"] = secrets.token_urlsafe(24)
            save_config(CFG)
            try:
                token_field.value = CFG["token"]
            except Exception:
                pass
            tab.toast("Token Rotated", "Update your token inside Beacon.", "INFO")

        conn_card.create_ui_element(
            UI.Button,
            label="Regenerate Token",
            color="danger",
            variant="bordered",
            onClick=new_token,
        )

        # Capture & Nighty Sync card
        capture_card = row_main.create_card(width="full", height="auto", gap=3, disallow_shrink=True)
        capture_card.create_ui_element(UI.Text, content="Capture & Sync", size="base", weight="bold")

        def on_enabled(checked):
            CFG["enabled"] = bool(checked)
            save_config(CFG)
            restart()
            refresh_status()
            tab.toast("Bridge", f"Enabled: {bool(checked)}", "INFO")

        def on_intercept(checked):
            CFG["intercept"] = bool(checked)
            save_config(CFG)
            if checked:
                install_patch()
            else:
                remove_patch()
            tab.toast("showToast Capture", f"Set to {bool(checked)}", "INFO")

        def on_center(checked):
            CFG["capture_center"] = bool(checked)
            save_config(CFG)
            restart()
            tab.toast("Notification Center", f"Capture set to {bool(checked)}", "INFO")

        def on_mirror(checked):
            CFG["mirror_locally"] = bool(checked)
            save_config(CFG)
            tab.toast("Local Mirror", f"Set to {bool(checked)}", "INFO")

        def on_follow(checked):
            CFG["follow_nighty_settings"] = bool(checked)
            save_config(CFG)
            broadcast_config()
            tab.toast("Settings Sync", f"Follow /settings: {bool(checked)}", "INFO")

        capture_card.create_ui_element(
            UI.Toggle, label="Bridge enabled", checked=bool(CFG.get("enabled")), onChange=on_enabled
        )
        capture_card.create_ui_element(
            UI.Toggle,
            label="Capture script toasts (showToast / showDM)",
            checked=bool(CFG.get("intercept")),
            onChange=on_intercept,
        )
        capture_card.create_ui_element(
            UI.Toggle,
            label="Capture Notification Center (required for web / headless)",
            checked=bool(CFG.get("capture_center", True)),
            onChange=on_center,
        )
        capture_card.create_ui_element(
            UI.Toggle,
            label="Keep local toast on VPS",
            checked=bool(CFG.get("mirror_locally")),
            onChange=on_mirror,
        )
        capture_card.create_ui_element(
            UI.Toggle,
            label="Sync Nighty /settings toast values",
            checked=bool(CFG.get("follow_nighty_settings", True)),
            onChange=on_follow,
        )

        mirror_text = capture_card.create_ui_element(
            UI.Text, content="", size="tiny", color="#94A3B8"
        )

        def mirror_summary():
            s = STATE.get("settings") or {}
            events = s.get("events") or {}
            off = [k for k, v in events.items() if not v]
            return (
                f"Mirrored: side={s.get('side') or 'default'} | "
                f"duration_ms={s.get('duration_ms') or 'default'} | "
                f"disabled={', '.join(off) or 'none'}"
            )

        mirror_text.content = mirror_summary()

        def reload_settings():
            check_settings(force=True)
            broadcast_config()
            try:
                mirror_text.content = mirror_summary()
            except Exception:
                pass
            tab.toast("Settings Synced", "Re-read notifications.json and pushed to Beacon.", "SUCCESS")

        capture_card.create_ui_element(
            UI.Button,
            label="Re-read Nighty Settings",
            color="primary",
            variant="bordered",
            onClick=reload_settings,
        )

        # ---- Row 2: Filters + Watched Channels ---------------------------
        row_lists = root.create_container(type="columns", width="full", height="auto", gap=4)

        # Filters card
        filter_card = row_lists.create_card(width="full", height="auto", gap=3, disallow_shrink=True)
        filter_card.create_ui_element(UI.Text, content="Block Filters", size="base", weight="bold")
        filter_card.create_ui_element(
            UI.Text,
            size="tiny",
            color="#94A3B8",
            content="Matches against 'title | text'. Use /toastbridge filters in Discord for quick edits.",
        )

        filter_input = filter_card.create_ui_element(
            UI.Input,
            label="Block pattern",
            placeholder="Daily backup | Saved vanity invite",
            show_clear_button=True,
            full_width=True,
        )

        def on_regex(checked):
            filter_cfg()["regex"] = bool(checked)
            save_config(CFG)

        filter_card.create_ui_element(
            UI.Toggle,
            label="Use regular expressions",
            checked=bool(filter_cfg().get("regex")),
            onChange=on_regex,
        )

        filter_table = None

        def build_filter_rows():
            rules = filter_cfg().get("block") or []
            return [
                {"id": f"rule-{idx}", "cells": [{"text": p}, {"text": "Blocked", "color": "red"}]}
                for idx, p in enumerate(rules)
            ]

        def refresh_filter_table():
            if filter_table is not None:
                try:
                    filter_table.rows = build_filter_rows()
                except Exception:
                    pass

        def add_filter():
            pattern = str(filter_input.value or "").strip()
            if not pattern:
                filter_input.invalid = True
                filter_input.error_message = "Enter a pattern to block."
                return
            filter_input.invalid = False
            filter_input.error_message = ""
            rules = filter_cfg().setdefault("block", [])
            if pattern not in rules:
                rules.append(pattern)
                save_config(CFG)
            filter_input.value = ""
            refresh_filter_table()
            tab.toast("Filter Added", f"Blocking: {pattern}", "SUCCESS")

        def clear_filters():
            filter_cfg()["block"] = []
            save_config(CFG)
            refresh_filter_table()
            tab.toast("Filters Cleared", "Removed all block rules.", "INFO")

        filter_btns = filter_card.create_group(type="columns", gap=2)
        filter_btns.create_ui_element(
            UI.Button, label="Add Rule", color="primary", onClick=add_filter
        )
        filter_btns.create_ui_element(
            UI.Button, label="Clear All", color="danger", variant="bordered", onClick=clear_filters
        )

        filter_table = filter_card.create_ui_element(
            UI.Table,
            columns=[
                {"type": "text", "label": "Pattern"},
                {"type": "tag", "label": "Action"},
            ],
            rows=build_filter_rows(),
            search=False,
            items_per_page=6,
            selectable=False,
        )

        # Watched Channels card (Custom Features)
        cf_card = row_lists.create_card(width="full", height="auto", gap=3, disallow_shrink=True)
        cf_card.create_ui_element(UI.Text, content="Watched Channels", size="base", weight="bold")
        cf_card.create_ui_element(
            UI.Text,
            size="tiny",
            color="#94A3B8",
            content="Point a Custom Feature 'Send Message' action at a private channel and add its ID below.",
        )

        channel_input = cf_card.create_ui_element(
            UI.Input,
            label="Channel ID",
            placeholder="1319137168412901417",
            show_clear_button=True,
            full_width=True,
        )

        watch_table = None

        def build_watch_rows():
            return [
                {"id": f"ch-{cid}", "cells": [{"text": cid}, {"text": "Watching", "color": "green"}]}
                for cid in sorted(watched_ids())
            ]

        def refresh_watch_table():
            if watch_table is not None:
                try:
                    watch_table.rows = build_watch_rows()
                except Exception:
                    pass

        def add_channel():
            cid = str(channel_input.value or "").strip()
            if not cid.isdigit():
                channel_input.invalid = True
                channel_input.error_message = "Channel IDs contain digits only."
                return
            channel_input.invalid = False
            channel_input.error_message = ""
            channels = CFG.setdefault("watch_channels", [])
            if cid not in [str(c) for c in channels]:
                channels.append(cid)
                save_config(CFG)
                install_listener()
            channel_input.value = ""
            refresh_watch_table()
            tab.toast("Channel Watched", f"Forwarding messages from {cid}.", "SUCCESS")

        def clear_channels():
            CFG["watch_channels"] = []
            save_config(CFG)
            install_listener()
            refresh_watch_table()
            tab.toast("Channels Cleared", "Stopped watching all channels.", "INFO")

        cf_btns = cf_card.create_group(type="columns", gap=2)
        cf_btns.create_ui_element(
            UI.Button, label="Watch Channel", color="primary", onClick=add_channel
        )
        cf_btns.create_ui_element(
            UI.Button, label="Clear All", color="danger", variant="bordered", onClick=clear_channels
        )

        watch_table = cf_card.create_ui_element(
            UI.Table,
            columns=[
                {"type": "text", "label": "Channel ID"},
                {"type": "tag", "label": "Status"},
            ],
            rows=build_watch_rows(),
            search=False,
            items_per_page=6,
            selectable=False,
        )

        tab.render()
    except Exception:
        log("failed to build the tab:\n" + traceback.format_exc(), "ERROR")


ToastBridge()
