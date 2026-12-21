//! Cuesor backend: filesystem, shell, PTY, git checkpoints and MCP (stdio) client.

mod fs_cmds;
mod git;
mod mcp;
mod pty;
mod shell;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .manage(pty::PtyState::default())
        .manage(mcp::McpState::default())
        .invoke_handler(tauri::generate_handler![
            fs_cmds::fs_list_dir,
            fs_cmds::fs_read_file,
            fs_cmds::fs_read_optional,
            fs_cmds::fs_write_file,
            fs_cmds::fs_exists,
            fs_cmds::search_code,
            fs_cmds::home_dir,
            shell::run_shell,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            git::checkpoint_create,
            git::checkpoint_restore,
            mcp::mcp_start,
            mcp::mcp_list_tools,
            mcp::mcp_call_tool,
            mcp::mcp_stop,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cuesor");
}
