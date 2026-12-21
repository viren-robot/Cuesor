//! Minimal Model Context Protocol client over stdio (JSON-RPC 2.0, one message
//! per line). Supports the handshake, `tools/list` and `tools/call`.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::State;

type Pending = Arc<Mutex<HashMap<u64, Sender<Value>>>>;

pub struct McpServer {
    child: Child,
    stdin: ChildStdin,
    pending: Pending,
    next_id: u64,
}

#[derive(Default)]
pub struct McpState {
    servers: Mutex<HashMap<String, Arc<Mutex<McpServer>>>>,
}

impl McpServer {
    fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        self.next_id += 1;
        let id = self.next_id;
        let (tx, rx) = channel();
        self.pending
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id, tx);

        let line = format!(
            "{}\n",
            json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
        );
        if let Err(e) = self.stdin.write_all(line.as_bytes()).and_then(|_| self.stdin.flush()) {
            self.pending.lock().map_err(|e| e.to_string())?.remove(&id);
            return Err(format!("failed to write to MCP server: {e}"));
        }

        match rx.recv_timeout(timeout) {
            Ok(msg) => match msg.get("error") {
                Some(err) => Err(err.to_string()),
                None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
            },
            Err(_) => {
                if let Ok(mut p) = self.pending.lock() {
                    p.remove(&id);
                }
                Err(format!("MCP request '{method}' timed out or the server exited"))
            }
        }
    }

    fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        let line = format!(
            "{}\n",
            json!({ "jsonrpc": "2.0", "method": method, "params": params })
        );
        self.stdin
            .write_all(line.as_bytes())
            .and_then(|_| self.stdin.flush())
            .map_err(|e| e.to_string())
    }
}

fn get_server(state: &State<'_, McpState>, name: &str) -> Result<Arc<Mutex<McpServer>>, String> {
    state
        .servers
        .lock()
        .map_err(|e| e.to_string())?
        .get(name)
        .cloned()
        .ok_or_else(|| format!("MCP server '{name}' is not running"))
}

/// Spawn an MCP server process and perform the initialize handshake.
#[tauri::command]
pub fn mcp_start(
    state: State<'_, McpState>,
    name: String,
    command: String,
    args: Vec<String>,
    env: Option<HashMap<String, String>>,
    cwd: Option<String>,
) -> Result<Value, String> {
    // Replace any previous instance with the same name.
    if let Some(old) = state.servers.lock().map_err(|e| e.to_string())?.remove(&name) {
        if let Ok(mut s) = old.lock() {
            let _ = s.child.kill();
        }
    }

    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(&command).args(&args);
        c
    } else {
        let mut c = Command::new(&command);
        c.args(&args);
        c
    };
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(dir) = cwd.filter(|d| !d.trim().is_empty()) {
        cmd.current_dir(dir);
    }
    if let Some(vars) = env {
        cmd.envs(vars);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to start MCP server '{command}': {e}"))?;
    let stdin = child.stdin.take().ok_or("no stdin for MCP server")?;
    let stdout = child.stdout.take().ok_or("no stdout for MCP server")?;

    let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
    let reader_pending = pending.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            let is_response = msg.get("result").is_some() || msg.get("error").is_some();
            if let (true, Some(id)) = (is_response, msg.get("id").and_then(Value::as_u64)) {
                if let Ok(mut p) = reader_pending.lock() {
                    if let Some(tx) = p.remove(&id) {
                        let _ = tx.send(msg);
                    }
                }
            }
        }
        // Server closed stdout: drop all waiters so they fail fast.
        if let Ok(mut p) = reader_pending.lock() {
            p.clear();
        }
    });

    let mut server = McpServer { child, stdin, pending, next_id: 0 };
    let init = server.request(
        "initialize",
        json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "cuesor", "version": "0.1.0" }
        }),
        Duration::from_secs(20),
    )?;
    server.notify("notifications/initialized", json!({}))?;

    state
        .servers
        .lock()
        .map_err(|e| e.to_string())?
        .insert(name, Arc::new(Mutex::new(server)));
    Ok(init)
}

#[tauri::command]
pub fn mcp_list_tools(state: State<'_, McpState>, name: String) -> Result<Value, String> {
    let server = get_server(&state, &name)?;
    let mut s = server.lock().map_err(|e| e.to_string())?;
    s.request("tools/list", json!({}), Duration::from_secs(30))
}

#[tauri::command]
pub fn mcp_call_tool(
    state: State<'_, McpState>,
    name: String,
    tool: String,
    arguments: Value,
) -> Result<Value, String> {
    let server = get_server(&state, &name)?;
    let mut s = server.lock().map_err(|e| e.to_string())?;
    s.request(
        "tools/call",
        json!({ "name": tool, "arguments": arguments }),
        Duration::from_secs(300),
    )
}

#[tauri::command]
pub fn mcp_stop(state: State<'_, McpState>, name: String) -> Result<(), String> {
    let removed = state.servers.lock().map_err(|e| e.to_string())?.remove(&name);
    if let Some(server) = removed {
        if let Ok(mut s) = server.lock() {
            let _ = s.child.kill();
        }
    }
    Ok(())
}
