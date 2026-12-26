use futures_util::StreamExt;
use serde::Deserialize;
use std::{net::IpAddr, process::Command, time::Duration};
use url::Url;

const MAX_SSE_BUFFER_BYTES: usize = 128 * 1024;
const MAX_SSE_EVENT_BYTES: usize = 128 * 1024;

#[derive(Debug, Deserialize)]
struct BridgeEvent {
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    seq: Option<u64>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(rename = "type", default)]
    event_type: Option<String>,
    #[serde(default)]
    source: Option<String>,
}

struct CliArgs {
    scheme: String,
    host: String,
    port: Option<u16>,
    token: String,
    json_output: bool,
    notify_send: bool,
}

fn print_usage() {
    eprintln!(
        "beacon-cli - Headless client for Nighty Remote Toast\n\n\
         Usage:\n\
           beacon-cli --url https://toast.example.com [--token <TOKEN>] [--json] [--notify-send]\n\
           beacon-cli --host <IP_OR_HOST> [--port 8787] [--scheme http|https] [--token <TOKEN>] [--json] [--notify-send]\n\n\
         Environment variables:\n\
           BEACON_URL, BEACON_HOST, BEACON_PORT, BEACON_SCHEME, BEACON_TOKEN"
    );
}

fn parse_args() -> Result<CliArgs, String> {
    let mut scheme = std::env::var("BEACON_SCHEME").unwrap_or_else(|_| "http".to_string());
    let mut host = std::env::var("BEACON_HOST").unwrap_or_default();
    let mut port: Option<u16> = std::env::var("BEACON_PORT")
        .ok()
        .and_then(|v| v.parse().ok());
    let mut token = std::env::var("BEACON_TOKEN").unwrap_or_default();
    let mut raw_url = std::env::var("BEACON_URL").unwrap_or_default();
    let mut json_output = false;
    let mut notify_send = false;

    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-h" | "--help" => {
                print_usage();
                std::process::exit(0);
            }
            "--url" => {
                i += 1;
                raw_url = args.get(i).cloned().ok_or("Missing value for --url")?;
            }
            "--host" => {
                i += 1;
                host = args.get(i).cloned().ok_or("Missing value for --host")?;
            }
            "--port" => {
                i += 1;
                let raw = args.get(i).ok_or("Missing value for --port")?;
                port = Some(raw.parse().map_err(|_| "Invalid --port number")?);
            }
            "--scheme" => {
                i += 1;
                scheme = args.get(i).cloned().ok_or("Missing value for --scheme")?;
            }
            "--token" => {
                i += 1;
                token = args.get(i).cloned().ok_or("Missing value for --token")?;
            }
            "--json" => json_output = true,
            "--notify-send" => notify_send = true,
            other => return Err(format!("Unknown argument: {}", other)),
        }
        i += 1;
    }

    if !raw_url.trim().is_empty() {
        let parsed = Url::parse(raw_url.trim()).map_err(|_| "Invalid --url")?;
        scheme = parsed.scheme().to_string();
        host = parsed.host_str().ok_or("Missing host in --url")?.to_string();
        port = parsed.port();
    } else if host.trim().starts_with("http://") || host.trim().starts_with("https://") {
        let parsed = Url::parse(host.trim()).map_err(|_| "Invalid --host URL")?;
        scheme = parsed.scheme().to_string();
        host = parsed.host_str().ok_or("Missing host")?.to_string();
        if parsed.port().is_some() {
            port = parsed.port();
        }
    }

    if host.trim().is_empty() {
        return Err("Missing --url or --host (or BEACON_URL / BEACON_HOST)".to_string());
    }

    Ok(CliArgs {
        scheme,
        host,
        port,
        token,
        json_output,
        notify_send,
    })
}

fn build_events_url(args: &CliArgs, last_seq: u64) -> Result<Url, String> {
    let scheme = if args.scheme.eq_ignore_ascii_case("https") {
        "https"
    } else {
        "http"
    };
    let raw_host = args
        .host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']');
    if raw_host.is_empty()
        || raw_host.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '@' | '/' | '?' | '#')
        })
    {
        return Err("Invalid host".to_string());
    }
    let formatted_host = if raw_host.parse::<IpAddr>().is_ok() && raw_host.contains(':') {
        format!("[{}]", raw_host)
    } else {
        raw_host.to_string()
    };

    let default_port = if scheme == "https" { 443 } else { 80 };
    let authority = match args.port {
        Some(p) if p > 0 && p != default_port => format!("{}:{}", formatted_host, p),
        _ => formatted_host,
    };

    let mut url = Url::parse(&format!("{}://{}/events", scheme, authority))
        .map_err(|_| "Invalid bridge URL".to_string())?;
    if last_seq > 0 {
        url.query_pairs_mut()
            .append_pair("since", &last_seq.to_string());
    }
    Ok(url)
}

fn send_libnotify(kind: &str, title: &str, body: &str) {
    let urgency = match kind {
        "ERROR" => "critical",
        "WARNING" => "normal",
        _ => "low",
    };
    let _ = Command::new("notify-send")
        .args(["-a", "Beacon", "-u", urgency, "--", title, body])
        .status();
}

#[tokio::main]
async fn main() {
    let args = match parse_args() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("Error: {}", e);
            print_usage();
            std::process::exit(2);
        }
    };

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("failed to build HTTP client");

    let mut last_seq: u64 = 0;
    let mut backoff = Duration::from_secs(1);

    loop {
        let url = match build_events_url(&args, last_seq) {
            Ok(u) => u,
            Err(e) => {
                eprintln!("[beacon-cli] {}", e);
                std::process::exit(2);
            }
        };

        let mut req = client
            .get(url)
            .header("Accept", "text/event-stream")
            .header("Cache-Control", "no-cache");
        if !args.token.is_empty() {
            req = req.header("Authorization", format!("Bearer {}", args.token));
        }
        if last_seq > 0 {
            req = req.header("Last-Event-ID", last_seq.to_string());
        }

        match req.send().await {
            Ok(resp) if resp.status().as_u16() == 401 => {
                eprintln!("[beacon-cli] Token rejected (HTTP 401). Retrying in 30s.");
                backoff = Duration::from_secs(30);
            }
            Ok(resp) if !resp.status().is_success() => {
                eprintln!("[beacon-cli] Bridge returned HTTP {}.", resp.status().as_u16());
            }
            Ok(resp) => {
                backoff = Duration::from_secs(1);
                eprintln!(
                    "[beacon-cli] Connected to {}",
                    build_events_url(&args, 0)
                        .map(|u| u.to_string())
                        .unwrap_or_else(|_| args.host.clone())
                );
                let mut stream = resp.bytes_stream();
                let mut raw_buf: Vec<u8> = Vec::with_capacity(4096);
                let mut data_lines: Vec<String> = Vec::new();
                let mut data_bytes: usize = 0;

                loop {
                    match tokio::time::timeout(Duration::from_secs(65), stream.next()).await {
                        Ok(Some(Ok(bytes))) => {
                            if raw_buf.len() + bytes.len() > MAX_SSE_BUFFER_BYTES {
                                eprintln!("[beacon-cli] SSE line buffer exceeded; reconnecting.");
                                break;
                            }
                            raw_buf.extend_from_slice(&bytes);

                            while let Some(pos) = raw_buf.iter().position(|&b| b == b'\n') {
                                let mut line_bytes = raw_buf.drain(..=pos).collect::<Vec<u8>>();
                                if line_bytes.last() == Some(&b'\n') {
                                    line_bytes.pop();
                                }
                                if line_bytes.last() == Some(&b'\r') {
                                    line_bytes.pop();
                                }
                                let line = String::from_utf8_lossy(&line_bytes);

                                if line.is_empty() {
                                    if !data_lines.is_empty() {
                                        let joined = data_lines.join("\n");
                                        data_lines.clear();
                                        data_bytes = 0;
                                        if let Ok(ev) = serde_json::from_str::<BridgeEvent>(&joined) {
                                            if let Some(seq) = ev.seq {
                                                last_seq = seq;
                                            }
                                            if ev.kind.as_deref().unwrap_or("toast") != "config" {
                                                let kind = ev
                                                    .event_type
                                                    .as_deref()
                                                    .unwrap_or("INFO")
                                                    .to_uppercase();
                                                let title = ev.title.as_deref().unwrap_or("Nighty");
                                                let text = ev.text.as_deref().unwrap_or("");
                                                if args.json_output {
                                                    println!("{}", joined);
                                                } else {
                                                    let src = ev.source.as_deref().unwrap_or("bridge");
                                                    let link = ev
                                                        .url
                                                        .as_deref()
                                                        .map(|u| format!(" ({})", u))
                                                        .unwrap_or_default();
                                                    println!("[{}][{}] {}: {}{}", kind, src, title, text, link);
                                                }
                                                if args.notify_send {
                                                    send_libnotify(&kind, title, text);
                                                }
                                            }
                                        }
                                    }
                                    continue;
                                }

                                if let Some(comment) = line.strip_prefix(':') {
                                    if let Some(rest) = comment.trim().strip_prefix("connected seq=") {
                                        if let Ok(server_seq) = rest.trim().parse::<u64>() {
                                            if server_seq < last_seq {
                                                last_seq = server_seq;
                                            }
                                        }
                                    }
                                    continue;
                                }

                                if let Some(rest) = line.strip_prefix("data:") {
                                    let payload_line = rest.trim_start();
                                    data_bytes += payload_line.len();
                                    if data_bytes > MAX_SSE_EVENT_BYTES {
                                        data_lines.clear();
                                        data_bytes = 0;
                                        continue;
                                    }
                                    data_lines.push(payload_line.to_string());
                                } else if let Some(rest) = line.strip_prefix("id:") {
                                    if let Ok(n) = rest.trim().parse::<u64>() {
                                        last_seq = n;
                                    }
                                }
                            }
                        }
                        Ok(Some(Err(e))) => {
                            eprintln!("[beacon-cli] Stream error: {}", e.without_url());
                            break;
                        }
                        Ok(None) => {
                            eprintln!("[beacon-cli] Stream closed by bridge.");
                            break;
                        }
                        Err(_) => {
                            eprintln!("[beacon-cli] Keepalive timeout.");
                            break;
                        }
                    }
                }
            }
            Err(e) => {
                eprintln!("[beacon-cli] Connection failed: {}", e.without_url());
            }
        }

        tokio::time::sleep(backoff).await;
        backoff = (backoff * 2).min(Duration::from_secs(30));
    }
}
