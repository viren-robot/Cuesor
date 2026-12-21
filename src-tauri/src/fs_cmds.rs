//! Filesystem commands. Writes from the agent never reach this module directly:
//! the frontend routes them through the diff-review queue and only calls
//! `fs_write_file` once a hunk has been accepted.

use serde::Serialize;
use std::fs;
use std::path::Path;
use std::process::Command;

const MAX_READ_BYTES: u64 = 4 * 1024 * 1024;
const HIDDEN_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", ".next", "__pycache__"];

#[derive(Serialize)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[tauri::command]
pub fn fs_list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let rd = fs::read_dir(&path).map_err(|e| format!("read_dir {path}: {e}"))?;
    let mut out: Vec<DirEntry> = rd
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if is_dir && HIDDEN_DIRS.contains(&name.as_str()) {
                return None;
            }
            Some(DirEntry {
                name,
                path: entry.path().to_string_lossy().to_string(),
                is_dir,
            })
        })
        .collect();
    out.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(out)
}

#[tauri::command]
pub fn fs_read_file(path: String) -> Result<String, String> {
    let meta = fs::metadata(&path).map_err(|e| format!("stat {path}: {e}"))?;
    if meta.len() > MAX_READ_BYTES {
        return Err(format!("{path} is larger than 4 MB; refusing to load it"));
    }
    fs::read_to_string(&path).map_err(|e| format!("read {path}: {e}"))
}

/// Returns `None` when the file does not exist (used for AGENT.md discovery).
#[tauri::command]
pub fn fs_read_optional(path: String) -> Result<Option<String>, String> {
    if !Path::new(&path).is_file() {
        return Ok(None);
    }
    fs_read_file(path).map(Some)
}

#[tauri::command]
pub fn fs_write_file(path: String, content: String) -> Result<(), String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("mkdir {}: {e}", parent.display()))?;
        }
    }
    fs::write(p, content).map_err(|e| format!("write {path}: {e}"))
}

#[tauri::command]
pub fn fs_exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command]
pub fn home_dir() -> Result<String, String> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "could not determine home directory".to_string())
}

/// Ripgrep-backed code search, scoped to `root`. Output is capped so it
/// cannot blow up the model's context.
#[tauri::command]
pub fn search_code(root: String, pattern: String, glob: Option<String>) -> Result<String, String> {
    let mut cmd = Command::new("rg");
    cmd.current_dir(&root)
        .arg("--line-number")
        .arg("--no-heading")
        .arg("--color=never")
        .arg("--max-columns=300")
        .arg("--max-count=50");
    if let Some(g) = glob.filter(|g| !g.trim().is_empty()) {
        cmd.arg("--glob").arg(g);
    }
    cmd.arg("--").arg(&pattern).arg(".");

    let out = cmd.output().map_err(|e| {
        format!("ripgrep (rg) is not available on PATH: {e}. Install ripgrep to use search_code.")
    })?;
    match out.status.code() {
        Some(0) => {
            let text = String::from_utf8_lossy(&out.stdout).into_owned();
            let lines: Vec<&str> = text.lines().take(200).collect();
            Ok(lines.join("\n"))
        }
        Some(1) => Ok("No matches.".to_string()),
        _ => Err(String::from_utf8_lossy(&out.stderr).trim().to_string()),
    }
}
