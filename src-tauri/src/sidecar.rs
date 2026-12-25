use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::paths::SidecarCommand;

const GRACEFUL_SHUTDOWN_TIMEOUT: Duration = Duration::from_millis(3500);
const MAX_STDERR_LINES: usize = 40;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackendConfig {
    pub api_base: String,
    pub token: String,
}

#[derive(Debug, Clone)]
enum StartupState {
    Starting,
    Ready(BackendConfig),
    Failed(String),
    Stopped,
}

struct SidecarProcess {
    child: Child,
    #[cfg(unix)]
    pgid: Option<libc::pid_t>,
}

pub struct SidecarManager {
    startup: Mutex<StartupState>,
    startup_cv: Condvar,
    process: Mutex<Option<SidecarProcess>>,
}

impl Default for SidecarManager {
    fn default() -> Self {
        Self::new()
    }
}

impl SidecarManager {
    pub fn new() -> Self {
        Self {
            startup: Mutex::new(StartupState::Starting),
            startup_cv: Condvar::new(),
            process: Mutex::new(None),
        }
    }

    pub fn spawn(self: &Arc<Self>, spec: &SidecarCommand) -> Result<(), String> {
        let token = generate_token()?;
        let mut cmd = build_command(spec);

        #[cfg(unix)]
        unsafe {
            use std::os::unix::process::CommandExt;
            cmd.pre_exec(|| {
                if libc::setpgid(0, 0) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                libc::signal(libc::SIGPIPE, libc::SIG_DFL);
                Ok(())
            });
        }

        let mut child = cmd
            .spawn()
            .map_err(|err| format!("Failed to spawn Corbase backend sidecar: {err}"))?;

        #[cfg(unix)]
        let pgid = Some(child.id() as libc::pid_t);

        if let Some(mut stdin) = child.stdin.take() {
            let line = format!("{token}\n");
            if let Err(err) = stdin.write_all(line.as_bytes()).and_then(|()| stdin.flush()) {
                // Ignore BrokenPipe if child exited early so stderr diagnostics still surface.
                if err.kind() != std::io::ErrorKind::BrokenPipe {
                    drop(stdin);
                    kill_and_reap_child(
                        &mut child,
                        #[cfg(unix)]
                        pgid,
                    );
                    return Err(format!("Failed to write API token to sidecar stdin: {err}"));
                }
            }
            // Drop stdin immediately so the sidecar sees EOF.
        }

        let Some(stdout) = child.stdout.take() else {
            kill_and_reap_child(
                &mut child,
                #[cfg(unix)]
                pgid,
            );
            return Err("Failed to capture sidecar stdout pipe".to_string());
        };
        let Some(stderr) = child.stderr.take() else {
            kill_and_reap_child(
                &mut child,
                #[cfg(unix)]
                pgid,
            );
            return Err("Failed to capture sidecar stderr pipe".to_string());
        };

        {
            let mut proc_guard = self.process.lock().unwrap_or_else(|e| e.into_inner());
            *proc_guard = Some(SidecarProcess {
                child,
                #[cfg(unix)]
                pgid,
            });
        }

        let recent_stderr = Arc::new(Mutex::new(VecDeque::<String>::with_capacity(MAX_STDERR_LINES)));
        let stderr_done = Arc::new((Mutex::new(false), Condvar::new()));

        let stderr_tail = Arc::clone(&recent_stderr);
        let stderr_done_tx = Arc::clone(&stderr_done);
        std::thread::Builder::new()
            .name("corbase-sidecar-stderr".into())
            .spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    eprintln!("[sidecar] {line}");
                    let mut buf = stderr_tail.lock().unwrap_or_else(|e| e.into_inner());
                    if buf.len() >= MAX_STDERR_LINES {
                        buf.pop_front();
                    }
                    buf.push_back(line);
                }
                let (lock, cvar) = &*stderr_done_tx;
                let mut done = lock.lock().unwrap_or_else(|e| e.into_inner());
                *done = true;
                cvar.notify_all();
            })
            .ok();

        let mgr = Arc::clone(self);
        let stderr_for_fail = Arc::clone(&recent_stderr);
        let stderr_done_rx = Arc::clone(&stderr_done);
        std::thread::Builder::new()
            .name("corbase-sidecar-stdout".into())
            .spawn(move || {
                let reader = BufReader::new(stdout);
                let mut announced = false;
                for line in reader.lines().map_while(Result::ok) {
                    if !announced {
                        if let Some(port) = parse_ready_port(&line) {
                            announced = true;
                            let cfg = BackendConfig {
                                api_base: format!("http://127.0.0.1:{port}"),
                                token: token.clone(),
                            };
                            let mut st = mgr.startup.lock().unwrap_or_else(|e| e.into_inner());
                            *st = StartupState::Ready(cfg);
                            mgr.startup_cv.notify_all();
                            continue;
                        }
                    }
                    eprintln!("[sidecar] {line}");
                }

                if !announced {
                    // Wait for the stderr reader thread to finish draining final traceback lines.
                    let (lock, cvar) = &*stderr_done_rx;
                    let deadline = Instant::now() + Duration::from_millis(500);
                    let mut done = lock.lock().unwrap_or_else(|e| e.into_inner());
                    while !*done {
                        let now = Instant::now();
                        if now >= deadline {
                            break;
                        }
                        let (guard, wait_res) = cvar
                            .wait_timeout(done, deadline.saturating_duration_since(now))
                            .unwrap_or_else(|e| e.into_inner());
                        done = guard;
                        if wait_res.timed_out() {
                            break;
                        }
                    }
                    let tail = {
                        let buf = stderr_for_fail.lock().unwrap_or_else(|e| e.into_inner());
                        buf.iter().cloned().collect::<Vec<_>>().join("\n")
                    };
                    let mut st = mgr.startup.lock().unwrap_or_else(|e| e.into_inner());
                    if matches!(*st, StartupState::Starting) {
                        let msg = if tail.is_empty() {
                            "Backend sidecar exited before announcing CORBASE_READY.".to_string()
                        } else {
                            format!(
                                "Backend sidecar exited before becoming ready:\n{tail}"
                            )
                        };
                        *st = StartupState::Failed(msg);
                        mgr.startup_cv.notify_all();
                    }
                }
            })
            .ok();

        Ok(())
    }

    pub fn wait_until_ready(&self, timeout: Duration) -> Result<BackendConfig, String> {
        let deadline = Instant::now() + timeout;
        let mut st = self.startup.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            match &*st {
                StartupState::Ready(cfg) => return Ok(cfg.clone()),
                StartupState::Failed(err) => return Err(err.clone()),
                StartupState::Stopped => {
                    return Err("Backend sidecar is shutting down.".to_string())
                }
                StartupState::Starting => {
                    let now = Instant::now();
                    if now >= deadline {
                        return Err(format!(
                            "Timed out after {}s waiting for Corbase backend to start.",
                            timeout.as_secs()
                        ));
                    }
                    let (guard, wait_res) = self
                        .startup_cv
                        .wait_timeout(st, deadline.saturating_duration_since(now))
                        .unwrap_or_else(|e| e.into_inner());
                    st = guard;
                    if wait_res.timed_out() && matches!(*st, StartupState::Starting) {
                        return Err(format!(
                            "Timed out after {}s waiting for Corbase backend to start.",
                            timeout.as_secs()
                        ));
                    }
                }
            }
        }
    }

    pub fn shutdown(&self) {
        let mut proc_guard = self.process.lock().unwrap_or_else(|e| e.into_inner());
        let Some(mut proc_handle) = proc_guard.take() else {
            return;
        };

        {
            let mut st = self.startup.lock().unwrap_or_else(|e| e.into_inner());
            if matches!(*st, StartupState::Starting) {
                *st = StartupState::Stopped;
                self.startup_cv.notify_all();
            }
        }

        terminate_process(
            &mut proc_handle.child,
            #[cfg(unix)]
            proc_handle.pgid,
            GRACEFUL_SHUTDOWN_TIMEOUT,
        );
    }
}

impl Drop for SidecarManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub fn generate_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes)
        .map_err(|err| format!("Failed to generate random API token: {err}"))?;
    let mut hex = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

pub fn parse_ready_port(line: &str) -> Option<u16> {
    let trimmed = line.trim();
    let port_str = trimmed.strip_prefix("CORBASE_READY port=")?;
    let port: u16 = port_str.trim().parse().ok()?;
    if port > 0 {
        Some(port)
    } else {
        None
    }
}

fn build_command(spec: &SidecarCommand) -> Command {
    let mut cmd = match spec {
        SidecarCommand::Binary {
            executable,
            working_dir,
        } => {
            let mut c = Command::new(executable);
            c.current_dir(working_dir);
            c
        }
        SidecarCommand::PythonDev {
            python,
            backend_dir,
            repo_root,
        } => {
            let mut c = Command::new(python);
            c.current_dir(repo_root);
            c.arg("-m").arg("app.server");
            c.env("PYTHONPATH", backend_dir);
            c
        }
    };

    cmd.args([
        "--host",
        "127.0.0.1",
        "--port",
        "0",
        "--log-level",
        "info",
        "--no-access-log",
        "--token-stdin",
    ]);
    cmd.env("PYTHONUNBUFFERED", "1");
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    cmd
}

#[cfg(unix)]
fn signal_process_group_or_pid(pid: u32, pgid: Option<libc::pid_t>, sig: libc::c_int) {
    let parent_pgid = unsafe { libc::getpgrp() };
    if let Some(pg) = pgid {
        if pg > 1 && pg != parent_pgid {
            unsafe {
                libc::kill(-pg, sig);
            }
            return;
        }
    }
    unsafe {
        libc::kill(pid as libc::pid_t, sig);
    }
}

#[cfg(unix)]
fn ensure_process_group_empty(pgid: Option<libc::pid_t>) {
    let Some(pg) = pgid else {
        return;
    };
    let parent_pgid = unsafe { libc::getpgrp() };
    if pg <= 1 || pg == parent_pgid {
        return;
    }
    unsafe {
        if libc::kill(-pg, 0) == 0 {
            libc::kill(-pg, libc::SIGKILL);
        }
    }
}

fn kill_and_reap_child(child: &mut Child, #[cfg(unix)] pgid: Option<libc::pid_t>) {
    #[cfg(unix)]
    {
        signal_process_group_or_pid(child.id(), pgid, libc::SIGKILL);
        let _ = child.wait();
        ensure_process_group_empty(pgid);
    }

    #[cfg(not(unix))]
    {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn terminate_process(
    child: &mut Child,
    #[cfg(unix)] pgid: Option<libc::pid_t>,
    grace_timeout: Duration,
) {
    if matches!(child.try_wait(), Ok(Some(_))) {
        #[cfg(unix)]
        ensure_process_group_empty(pgid);
        return;
    }

    #[cfg(unix)]
    {
        let pid = child.id();
        signal_process_group_or_pid(pid, pgid, libc::SIGTERM);

        let deadline = Instant::now() + grace_timeout;
        loop {
            match child.try_wait() {
                Ok(Some(_)) => {
                    ensure_process_group_empty(pgid);
                    return;
                }
                Ok(None) => {
                    if Instant::now() >= deadline {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
                Err(_) => break,
            }
        }

        eprintln!("[tauri] sidecar did not exit after SIGTERM; sending SIGKILL");
        signal_process_group_or_pid(pid, pgid, libc::SIGKILL);
        let _ = child.wait();
        ensure_process_group_empty(pgid);
    }

    #[cfg(not(unix))]
    {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn generates_unique_64_hex_tokens() {
        let mut seen = HashSet::new();
        for _ in 0..8 {
            let tok = generate_token().unwrap();
            assert_eq!(tok.len(), 64);
            assert!(tok.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(seen.insert(tok));
        }
    }

    #[test]
    fn parses_ready_port_lines() {
        assert_eq!(parse_ready_port("CORBASE_READY port=54321\n"), Some(54321));
        assert_eq!(parse_ready_port("  CORBASE_READY port=8000  "), Some(8000));
        assert_eq!(parse_ready_port("CORBASE_READY port=0"), None);
        assert_eq!(parse_ready_port("INFO: Uvicorn running"), None);
    }

    #[cfg(unix)]
    #[test]
    fn terminates_stubborn_process_group_without_zombies() {
        use std::os::unix::process::CommandExt;

        let mut cmd = Command::new("sh");
        cmd.args(["-c", "trap '' TERM; echo READY; sleep 30"]);
        cmd.stdout(Stdio::piped());
        unsafe {
            cmd.pre_exec(|| {
                libc::setpgid(0, 0);
                Ok(())
            });
        }
        let mut child = cmd.spawn().unwrap();
        let pgid = child.id() as libc::pid_t;
        let mut ready_line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut ready_line)
            .unwrap();
        assert_eq!(ready_line.trim(), "READY");

        let started = Instant::now();
        terminate_process(&mut child, Some(pgid), Duration::from_millis(150));
        assert!(started.elapsed() < Duration::from_secs(2));
        // try_wait after wait() should confirm the process is already reaped (or returns status without blocking)
        assert!(matches!(child.try_wait(), Ok(Some(_))));

        let mut group_gone = false;
        for _ in 0..20 {
            if unsafe { libc::kill(-pgid, 0) } == -1 {
                group_gone = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(group_gone, "process group should be completely terminated");
    }

    #[cfg(unix)]
    #[test]
    fn gracefully_stops_sigterm_responsive_process() {
        use std::os::unix::process::CommandExt;

        let mut cmd = Command::new("sh");
        cmd.args([
            "-c",
            "trap 'exit 0' TERM; echo READY; while true; do sleep 0.05; done",
        ]);
        cmd.stdout(Stdio::piped());
        unsafe {
            cmd.pre_exec(|| {
                libc::setpgid(0, 0);
                Ok(())
            });
        }
        let mut child = cmd.spawn().unwrap();
        let pgid = Some(child.id() as libc::pid_t);
        let mut ready_line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut ready_line)
            .unwrap();
        assert_eq!(ready_line.trim(), "READY");

        terminate_process(&mut child, pgid, Duration::from_secs(2));
        let status = child.try_wait().unwrap().unwrap();
        assert!(status.success());
    }

    #[cfg(unix)]
    #[test]
    fn sidecar_manager_reads_ready_port_passes_token_and_cleans_up() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = std::env::temp_dir().join(format!(
            "corbase_sidecar_mgr_ok_{}_{}",
            std::process::id(),
            generate_token().unwrap().get(..8).unwrap()
        ));
        std::fs::create_dir_all(&tmp).unwrap();
        let script_path = tmp.join("mock_sidecar.sh");
        let token_out = tmp.join("seen_token.txt");

        let script = format!(
            "#!/bin/sh\nif [ -n \"${{CORBASE_TOKEN:-}}\" ]; then echo 'CORBASE_TOKEN env leaked' >&2; exit 2; fi\nIFS= read -r STDIN_TOK\nprintf '%s' \"$STDIN_TOK\" > \"{}\"\ntrap 'exit 0' TERM\necho 'CORBASE_READY port=45678'\nwhile true; do sleep 0.05; done\n",
            token_out.display()
        );
        std::fs::write(&script_path, script).unwrap();
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755)).unwrap();

        let mgr = Arc::new(SidecarManager::new());
        mgr.spawn(&SidecarCommand::Binary {
            executable: script_path,
            working_dir: tmp.clone(),
        })
        .unwrap();

        let cfg = mgr.wait_until_ready(Duration::from_secs(5)).unwrap();
        assert_eq!(cfg.api_base, "http://127.0.0.1:45678");
        assert_eq!(cfg.token.len(), 64);

        // Give shell script a brief moment if needed, though token file is written before echo
        let recorded = std::fs::read_to_string(&token_out).unwrap();
        assert_eq!(recorded, cfg.token);

        mgr.shutdown();
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[cfg(unix)]
    #[test]
    fn sidecar_manager_surfaces_early_exit_stderr() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = std::env::temp_dir().join(format!(
            "corbase_sidecar_mgr_err_{}_{}",
            std::process::id(),
            generate_token().unwrap().get(..8).unwrap()
        ));
        std::fs::create_dir_all(&tmp).unwrap();
        let script_path = tmp.join("fail_sidecar.sh");
        std::fs::write(
            &script_path,
            "#!/bin/sh\necho 'duckdb lock failure' >&2\nexit 1\n",
        )
        .unwrap();
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755)).unwrap();

        let mgr = Arc::new(SidecarManager::new());
        mgr.spawn(&SidecarCommand::Binary {
            executable: script_path,
            working_dir: tmp.clone(),
        })
        .unwrap();

        let err = mgr.wait_until_ready(Duration::from_secs(5)).unwrap_err();
        assert!(err.contains("duckdb lock failure"), "unexpected error: {err}");
        mgr.shutdown();
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
