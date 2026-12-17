// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Interface for Claude Code. Claude starts `core-studio.exe --mcp`, which speaks the Model Context
//! Protocol on stdin and stdout and hands every tool call to the running window. The two processes
//! talk over a named pipe of this PC; nothing listens on the network. The window itself carries out
//! the calls (src/claude-tools.ts), and only while the user has allowed it in the settings.

use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{self, BufRead, BufReader, Read, Write},
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};
use tauri::Emitter;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::{NamedPipeServer, ServerOptions},
    sync::oneshot,
};

const TOOLS: &str = include_str!("../../src/claude-tools.json");
const PROTOCOLS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];
/// Longest request the window accepts.
const LIMIT: u64 = 4 * 1024 * 1024;
const CLOSED: &str = "OpenMCI ist nicht erreichbar. Bitte den Benutzer, OpenMCI zu öffnen und unter «Einstellungen» den Zugriff für Claude Code einzuschalten.";
const INSTRUCTIONS: &str = "OpenMCI ist eine IDE für ESP32- und Arduino-Boards. Diese Werkzeuge bedienen das offene Fenster; der Benutzer sieht jede Änderung. \
Beginne mit `status`. Ablauf: Sketch öffnen oder anlegen, Board setzen, Dateien lesen und ändern, `compile`, Fehler beheben. \
Mit `simulate` läuft das Programm ohne Board. Vor grösseren Umbauten sichert `save_version` den Stand. \
FreeRTOS: Schreibe jeden Task als eigene Funktion `void name(void *)` mit sprechendem Task-Namen und starte alle in setup(). \
OpenMCI zeigt dann jeden Task als eigenen Block; `status` nennt unter `erkannte_tasks`, welche es erkannt hat. \
Trage nach dem Schreiben mit `set_pins` ein, welche Pins der Sketch als Eingang, Ausgang usw. benutzt; `status` zeigt unter `pins_im_code`, was OpenMCI im Code liest. \
`upload` überschreibt die Firmware eines echten Boards: nur aufrufen, wenn der Benutzer das ausdrücklich verlangt; er muss es in OpenMCI zusätzlich bestätigen.";

fn pipe_name() -> String {
    let user: String = std::env::var("USERNAME")
        .unwrap_or_default()
        .chars()
        .map(|letter| if letter.is_alphanumeric() { letter } else { '_' })
        .collect();
    format!(r"\\.\pipe\openmci-claude-{user}")
}

// ---------------------------------------------------------------- the program Claude starts

/// Answers Claude until it closes the connection.
pub fn serve() {
    let out = Arc::new(Mutex::new(io::stdout()));
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let out = out.clone();
        // A build takes minutes; other messages are answered meanwhile.
        std::thread::spawn(move || {
            if let Some(reply) = answer(&line, &ask_window) {
                let mut out = out.lock().unwrap_or_else(PoisonError::into_inner);
                let _ = writeln!(out, "{reply}").and_then(|()| out.flush());
            }
        });
    }
}

type Call<'a> = &'a dyn Fn(&str, &Value) -> Result<String, String>;

/// Reply to one message of the protocol; notifications get none.
fn answer(line: &str, call: Call) -> Option<Value> {
    let failed = |id: Value, code: i32, message: &str| Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }));
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        return failed(Value::Null, -32700, "Parse error");
    };
    let id = message.get("id")?.clone();
    let params = &message["params"];
    let result = match message["method"].as_str().unwrap_or_default() {
        "initialize" => {
            let wanted = params["protocolVersion"].as_str().unwrap_or_default();
            let version = PROTOCOLS.iter().find(|known| **known == wanted).unwrap_or(&PROTOCOLS[0]);
            json!({
                "protocolVersion": version,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "openmci", "version": env!("CARGO_PKG_VERSION") },
                "instructions": INSTRUCTIONS,
            })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or_default();
            if !tools().as_array().is_some_and(|tools| tools.iter().any(|tool| tool["name"] == name)) {
                return failed(id, -32602, "Unknown tool");
            }
            let (text, error) = match call(name, &params["arguments"]) {
                Ok(text) => (text, false),
                Err(text) => (text, true),
            };
            json!({ "content": [{ "type": "text", "text": text }], "isError": error })
        }
        _ => return failed(id, -32601, "Method not found"),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

fn tools() -> Value {
    serde_json::from_str(TOOLS).unwrap_or_default()
}

fn ask_window(tool: &str, arguments: &Value) -> Result<String, String> {
    ask_pipe(&pipe_name(), tool, arguments)
}

fn ask_pipe(name: &str, tool: &str, arguments: &Value) -> Result<String, String> {
    const BUSY: i32 = 231;
    let mut attempt = 0;
    let mut pipe = loop {
        match std::fs::File::options().read(true).write(true).open(name) {
            Ok(pipe) => break pipe,
            Err(error) if error.raw_os_error() == Some(BUSY) && attempt < 40 => {
                attempt += 1;
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => return Err(CLOSED.into()),
        }
    };
    let lost = |_| "Die Verbindung zu OpenMCI ist abgebrochen. Prüfe mit `status`, was schon erledigt ist.".to_string();
    writeln!(pipe, "{}", json!({ "tool": tool, "arguments": arguments })).map_err(lost)?;
    let mut line = String::new();
    BufReader::new(pipe.take(8 * LIMIT)).read_line(&mut line).map_err(lost)?;
    let reply: Value = serde_json::from_str(&line).map_err(|_| lost(io::ErrorKind::UnexpectedEof.into()))?;
    let text = reply["text"].as_str().unwrap_or_default().to_string();
    if reply["ok"] == true { Ok(text) } else { Err(text) }
}

// ---------------------------------------------------------------- the window

type Reply = (bool, String);

#[derive(Default)]
pub struct Claude {
    server: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    calls: Mutex<Calls>,
}

#[derive(Default)]
struct Calls {
    last: u32,
    waiting: HashMap<u32, oneshot::Sender<Reply>>,
}

/// One tool call for the window.
#[derive(Clone, Serialize)]
struct Request {
    id: u32,
    tool: Value,
    arguments: Value,
}

impl Claude {
    fn calls(&self) -> std::sync::MutexGuard<'_, Calls> {
        self.calls.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

async fn handle(pipe: NamedPipeServer, claude: &Claude, forward: impl Fn(Request) -> bool) {
    let mut stream = tokio::io::BufReader::new(pipe);
    let mut line = String::new();
    if (&mut stream).take(LIMIT).read_line(&mut line).await.is_err() {
        return;
    }
    let Ok(mut message) = serde_json::from_str::<Value>(&line) else { return };
    let (sender, receiver) = oneshot::channel();
    let id = {
        let mut calls = claude.calls();
        calls.last = calls.last.wrapping_add(1);
        let id = calls.last;
        calls.waiting.insert(id, sender);
        id
    };
    if !forward(Request { id, tool: message["tool"].take(), arguments: message["arguments"].take() }) {
        claude.calls().waiting.remove(&id);
    }
    let (ok, text) = receiver.await.unwrap_or((false, CLOSED.into()));
    let reply = format!("{}\n", json!({ "ok": ok, "text": text }));
    let _ = stream.write_all(reply.as_bytes()).await;
    let _ = stream.flush().await;
    // Closing a pipe drops what the other side has not read yet, so it closes first.
    let _ = tokio::io::AsyncReadExt::read(&mut stream, &mut [0]).await;
}

/// Opens the pipe. A second window of OpenMCI finds the name taken.
fn listen(name: String, claude: Arc<Claude>, forward: impl Fn(Request) -> bool + Clone + Send + Sync + 'static) -> Result<tauri::async_runtime::JoinHandle<()>, String> {
    let mut pipe = ServerOptions::new()
        .first_pipe_instance(true)
        .create(&name)
        .map_err(|_| "Ein anderes OpenMCI-Fenster ist schon mit Claude Code verbunden.")?;
    Ok(tauri::async_runtime::spawn(async move {
        loop {
            let connected = pipe.connect().await.is_ok();
            let Ok(next) = ServerOptions::new().create(&name) else { return };
            let current = std::mem::replace(&mut pipe, next);
            if connected {
                let (claude, forward) = (claude.clone(), forward.clone());
                tauri::async_runtime::spawn(async move { handle(current, &claude, forward).await });
            }
        }
    }))
}

/// Switches the access on or off and returns the program Claude Code has to start.
#[tauri::command]
pub async fn claude_access(app: tauri::AppHandle, on: bool, claude: tauri::State<'_, Arc<Claude>>) -> Result<String, String> {
    // The page has just started or wants no more calls, so nobody answers the open ones.
    claude.calls().waiting.clear();
    {
        let mut server = claude.server.lock().unwrap_or_else(PoisonError::into_inner);
        if !on {
            if let Some(server) = server.take() {
                server.abort();
            }
        } else if server.is_none() {
            *server = Some(listen(pipe_name(), claude.inner().clone(), move |request| app.emit_to("main", "claude-call", request).is_ok())?);
        }
    }
    std::env::current_exe()
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(crate::describe)
}

#[tauri::command]
pub fn claude_reply(id: u32, ok: bool, text: String, claude: tauri::State<'_, Arc<Claude>>) {
    if let Some(sender) = claude.calls().waiting.remove(&id) {
        let _ = sender.send((ok, text));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(message: Value) -> Option<Value> {
        answer(&message.to_string(), &|tool, arguments| match tool {
            "status" => Ok(format!("ok {arguments}")),
            _ => Err("ging nicht".into()),
        })
    }

    #[test]
    fn greets_and_lists_tools() {
        let hello = ask(json!({ "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } })).unwrap();
        assert_eq!(hello["result"]["protocolVersion"], "2025-03-26");
        let newer = ask(json!({ "id": 1, "method": "initialize", "params": { "protocolVersion": "2099-01-01" } })).unwrap();
        assert_eq!(newer["result"]["protocolVersion"], PROTOCOLS[0]);
        let list = ask(json!({ "id": "a", "method": "tools/list" })).unwrap();
        assert_eq!(list["id"], "a");
        for tool in list["result"]["tools"].as_array().unwrap() {
            assert!(tool["description"].is_string() && tool["inputSchema"]["type"] == "object", "{tool}");
        }
    }

    #[test]
    fn calls_tools_and_reports_failures() {
        let fine = ask(json!({ "id": 2, "method": "tools/call", "params": { "name": "status", "arguments": { "a": 1 } } })).unwrap();
        assert_eq!(fine["result"]["content"][0]["text"], r#"ok {"a":1}"#);
        assert_eq!(fine["result"]["isError"], false);
        let failed = ask(json!({ "id": 3, "method": "tools/call", "params": { "name": "compile" } })).unwrap();
        assert_eq!(failed["result"]["isError"], true);
        assert_eq!(ask(json!({ "id": 4, "method": "tools/call", "params": { "name": "gibtsnicht" } })).unwrap()["error"]["code"], -32602);
        assert_eq!(ask(json!({ "id": 5, "method": "anderes" })).unwrap()["error"]["code"], -32601);
        assert!(ask(json!({ "method": "notifications/initialized" })).is_none());
        assert_eq!(answer("{", &|_, _| Ok(String::new())).unwrap()["error"]["code"], -32700);
    }

    #[test]
    fn a_call_reaches_the_window_and_comes_back() {
        let name = format!("{}-test-{}", pipe_name(), std::process::id());
        assert_eq!(ask_pipe(&name, "status", &Value::Null), Err(CLOSED.into()));
        let claude = Arc::new(Claude::default());
        let window = claude.clone();
        let forward = move |request: Request| {
            let sender = window.calls().waiting.remove(&request.id).unwrap();
            let ok = request.tool == "status";
            sender.send((ok, format!("{} ä {}", request.tool, request.arguments))).is_ok()
        };
        let second = forward.clone();
        let (opened, again) = tauri::async_runtime::block_on(async {
            (listen(name.clone(), claude.clone(), forward), listen(name.clone(), claude.clone(), second))
        });
        assert!(opened.is_ok() && again.is_err());
        for _ in 0..3 {
            assert_eq!(ask_pipe(&name, "status", &json!({ "x": "ü" })), Ok("\"status\" ä {\"x\":\"ü\"}".into()));
        }
        // More than fits into the buffer of the pipe.
        let long = "x".repeat(300_000);
        assert!(ask_pipe(&name, "status", &json!(long)).unwrap().len() > 300_000);
        assert!(ask_pipe(&name, "compile", &Value::Null).is_err());
        opened.unwrap().abort();
    }
}
