//! Git-backed checkpoints.
//!
//! Snapshots live in a *shadow* bare-style repository stored under
//! `~/.cuesor/checkpoints/<hash>.git`, with the project as the work tree. This
//! means checkpoints never touch the user's own `.git`, history, index or
//! branches, and work even in folders that are not git repositories.

use std::path::{Path, PathBuf};
use std::process::Command;

const IDENT: [&str; 4] = [
    "-c",
    "user.name=Cuesor Checkpoints",
    "-c",
    "user.email=checkpoints@cuesor.local",
];

fn shadow_dir(root: &str) -> Result<PathBuf, String> {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "could not determine home directory".to_string())?;
    // FNV-1a over the project path: stable, dependency-free key per workspace.
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in root.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    Ok(PathBuf::from(home)
        .join(".cuesor")
        .join("checkpoints")
        .join(format!("{h:016x}.git")))
}

fn git(gitdir: &Path, root: &str, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg(format!("--git-dir={}", gitdir.display()))
        .arg(format!("--work-tree={root}"))
        .args(args)
        .current_dir(root)
        .output()
        .map_err(|e| format!("git is required for checkpoints: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "git {}: {}",
            args.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn ensure_repo(gitdir: &Path, root: &str) -> Result<(), String> {
    if gitdir.join("HEAD").exists() {
        return Ok(());
    }
    std::fs::create_dir_all(gitdir).map_err(|e| e.to_string())?;
    let out = Command::new("git")
        .args(["init", "--bare", "-q"])
        .arg(gitdir)
        .output()
        .map_err(|e| format!("git is required for checkpoints: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    // A bare init marks the repo as bare; we need it to operate on a work tree.
    git(gitdir, root, &["config", "core.bare", "false"])?;
    git(gitdir, root, &["config", "core.autocrlf", "false"])?;
    git(gitdir, root, &["config", "core.longpaths", "true"])?;
    Ok(())
}

/// Snapshot the whole workspace (respecting the project's .gitignore) and
/// return the checkpoint commit SHA. Empty snapshots are allowed so every
/// agent turn has a restore point.
#[tauri::command]
pub fn checkpoint_create(root: String, label: String) -> Result<String, String> {
    let gitdir = shadow_dir(&root)?;
    ensure_repo(&gitdir, &root)?;
    git(&gitdir, &root, &["add", "-A"])?;
    let message = if label.trim().is_empty() {
        "checkpoint".to_string()
    } else {
        label
    };
    let mut args: Vec<&str> = IDENT.to_vec();
    args.extend(["commit", "--allow-empty", "--no-verify", "-q", "-m", message.as_str()]);
    git(&gitdir, &root, &args)?;
    git(&gitdir, &root, &["rev-parse", "HEAD"])
}

/// Roll the workspace back to a checkpoint. Tracked files are restored to the
/// snapshot, and files created after the snapshot (that are not ignored) are removed.
#[tauri::command]
pub fn checkpoint_restore(root: String, sha: String) -> Result<(), String> {
    let gitdir = shadow_dir(&root)?;
    if !gitdir.join("HEAD").exists() {
        return Err("no checkpoints exist for this workspace yet".to_string());
    }
    git(&gitdir, &root, &["reset", "--hard", "-q", sha.as_str()])?;
    git(&gitdir, &root, &["clean", "-fdq"])?;
    Ok(())
}
