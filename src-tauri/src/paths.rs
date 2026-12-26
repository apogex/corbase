use std::env;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SidecarCommand {
    Binary {
        executable: PathBuf,
        working_dir: PathBuf,
    },
    PythonDev {
        python: PathBuf,
        backend_dir: PathBuf,
        repo_root: PathBuf,
    },
}

fn expand_tilde(raw: &str, home: &Path) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed == "~" {
        return home.to_path_buf();
    }
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        return home.join(rest);
    }
    PathBuf::from(trimmed)
}

pub fn home_dir() -> PathBuf {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"))
}

pub fn resolve_data_dir_with(
    os: &str,
    home: &Path,
    env_data_dir: Option<&str>,
    xdg_data_home: Option<&str>,
    local_appdata: Option<&str>,
) -> PathBuf {
    if let Some(raw) = env_data_dir.map(str::trim).filter(|s| !s.is_empty()) {
        return expand_tilde(raw, home);
    }

    match os {
        "macos" => home
            .join("Library")
            .join("Application Support")
            .join("Corbase"),
        "windows" => {
            let base = local_appdata
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| expand_tilde(s, home))
                .unwrap_or_else(|| home.join("AppData").join("Local"));
            base.join("Corbase")
        }
        _ => {
            let base = xdg_data_home
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| expand_tilde(s, home))
                .unwrap_or_else(|| home.join(".local").join("share"));
            base.join("corbase")
        }
    }
}

pub fn resolve_config_dir_with(
    os: &str,
    home: &Path,
    data_dir: &Path,
    env_data_dir: Option<&str>,
    env_config_dir: Option<&str>,
    xdg_config_home: Option<&str>,
) -> PathBuf {
    if let Some(raw) = env_config_dir.map(str::trim).filter(|s| !s.is_empty()) {
        return expand_tilde(raw, home);
    }
    if env_data_dir.map(str::trim).is_some_and(|s| !s.is_empty()) {
        return data_dir.join("config");
    }

    match os {
        "macos" | "windows" => data_dir.join("config"),
        _ => {
            let base = xdg_config_home
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| expand_tilde(s, home))
                .unwrap_or_else(|| home.join(".config"));
            base.join("corbase")
        }
    }
}

fn non_empty_env(name: &str) -> Option<String> {
    env::var(name).ok().filter(|v| !v.trim().is_empty())
}

pub fn resolve_data_dir() -> PathBuf {
    let home = home_dir();
    let env_data = non_empty_env("CORBASE_DATA_DIR");
    let xdg_data = env::var("XDG_DATA_HOME").ok();
    let local_appdata = env::var("LOCALAPPDATA").ok();
    resolve_data_dir_with(
        env::consts::OS,
        &home,
        env_data.as_deref(),
        xdg_data.as_deref(),
        local_appdata.as_deref(),
    )
}

pub fn resolve_config_dir() -> PathBuf {
    let home = home_dir();
    let data_dir = resolve_data_dir();
    let env_data = non_empty_env("CORBASE_DATA_DIR");
    let env_config = non_empty_env("CORBASE_CONFIG_DIR");
    let xdg_config = env::var("XDG_CONFIG_HOME").ok();
    resolve_config_dir_with(
        env::consts::OS,
        &home,
        &data_dir,
        env_data.as_deref(),
        env_config.as_deref(),
        xdg_config.as_deref(),
    )
}

pub fn resolve_data_subfolder(base_data_dir: &Path, subfolder: Option<&str>) -> Result<PathBuf, String> {
    let Some(raw) = subfolder.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(base_data_dir.to_path_buf());
    };

    let rel = Path::new(raw);
    let mut parts = rel.components();
    match (parts.next(), parts.next()) {
        (Some(Component::Normal(name)), None) => {
            let name_str = name.to_string_lossy();
            if matches!(name_str.as_ref(), "backups" | "config" | "inbox" | "db") {
                Ok(base_data_dir.join(name))
            } else {
                Err(format!("Unsupported data subfolder: {raw}"))
            }
        }
        _ => Err(format!("Invalid data subfolder: {raw}")),
    }
}

fn sidecar_binary_name() -> &'static str {
    if cfg!(windows) {
        "corbase-backend.exe"
    } else {
        "corbase-backend"
    }
}

#[cfg(debug_assertions)]
fn find_repo_root_from(start: &Path) -> Option<PathBuf> {
    for ancestor in start.ancestors() {
        if ancestor.join("backend").join("app").join("server.py").is_file() {
            return Some(ancestor.to_path_buf());
        }
    }
    None
}

pub fn find_sidecar_near_dir(dir: &Path, bin_name: &str) -> Option<PathBuf> {
    let candidates = [
        dir.join("sidecar").join("corbase-backend").join(bin_name),
        dir.join("corbase-backend").join(bin_name),
        // Tauri resource mapping sometimes nests or flattens depending on glob/dir form
        dir.join("sidecar").join(bin_name),
    ];
    candidates.into_iter().find(|cand| cand.is_file())
}

pub fn find_third_party_licenses_near_dir(dir: &Path) -> Option<PathBuf> {
    let candidates = [
        dir.join("THIRD_PARTY_LICENSES.txt"),
        // Tauri v2 Linux resource mapping may preserve relative parent prefixes under _up_/.
        dir.join("_up_")
            .join("dist")
            .join("licenses")
            .join("THIRD_PARTY_LICENSES.txt"),
    ];
    candidates.into_iter().find(|cand| cand.is_file())
}

pub fn resolve_third_party_licenses_path(resource_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(res_dir) = resource_dir {
        if let Some(found) = find_third_party_licenses_near_dir(res_dir) {
            return Some(found);
        }
    }

    let exe_dir = env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));

    if let Some(ref dir) = exe_dir {
        if let Some(found) = find_third_party_licenses_near_dir(dir) {
            return Some(found);
        }
        if let Some(parent) = dir.parent() {
            if let Some(found) = find_third_party_licenses_near_dir(&parent.join("Resources")) {
                return Some(found);
            }
        }
    }

    #[cfg(debug_assertions)]
    {
        let mut search_roots = Vec::new();
        if let Some(parent) = exe_dir {
            search_roots.push(parent);
        }
        if let Ok(cwd) = env::current_dir() {
            search_roots.push(cwd);
        }
        if let Some(manifest_dir) = option_env!("CARGO_MANIFEST_DIR") {
            search_roots.push(PathBuf::from(manifest_dir));
        }

        for root_hint in search_roots {
            if let Some(repo_root) = find_repo_root_from(&root_hint) {
                let candidate = repo_root
                    .join("dist")
                    .join("licenses")
                    .join("THIRD_PARTY_LICENSES.txt");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    None
}

pub fn resolve_sidecar_command(resource_dir: Option<&Path>) -> Result<SidecarCommand, String> {
    let bin_name = sidecar_binary_name();

    #[cfg(debug_assertions)]
    if let Some(override_bin) = env::var_os("CORBASE_SIDECAR_BIN").filter(|v| !v.is_empty()) {
        let candidate = PathBuf::from(override_bin);
        if candidate.is_file() {
            let working_dir = candidate
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."));
            return Ok(SidecarCommand::Binary {
                executable: candidate,
                working_dir,
            });
        }
        return Err(format!(
            "CORBASE_SIDECAR_BIN does not exist: {}",
            candidate.display()
        ));
    }

    if let Some(res_dir) = resource_dir {
        if let Some(cand) = find_sidecar_near_dir(res_dir, bin_name) {
            let working_dir = cand
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| res_dir.to_path_buf());
            return Ok(SidecarCommand::Binary {
                executable: cand,
                working_dir,
            });
        }
    }

    let exe_dir = env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));

    if let Some(ref dir) = exe_dir {
        if let Some(cand) = find_sidecar_near_dir(dir, bin_name) {
            let working_dir = cand
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| dir.clone());
            return Ok(SidecarCommand::Binary {
                executable: cand,
                working_dir,
            });
        }
    }

    #[cfg(debug_assertions)]
    {
        let mut search_roots = Vec::new();
        if let Some(parent) = exe_dir {
            search_roots.push(parent);
        }
        if let Ok(cwd) = env::current_dir() {
            search_roots.push(cwd);
        }
        if let Some(manifest_dir) = option_env!("CARGO_MANIFEST_DIR") {
            search_roots.push(PathBuf::from(manifest_dir));
        }

        let dev_python_override = env::var_os("CORBASE_DEV_PYTHON").filter(|v| !v.is_empty());

        for root_hint in search_roots {
            if let Some(repo_root) = find_repo_root_from(&root_hint) {
                let dist_bin = repo_root
                    .join("dist")
                    .join("sidecar")
                    .join("corbase-backend")
                    .join(bin_name);
                if dist_bin.is_file() && dev_python_override.is_none() {
                    let working_dir = dist_bin
                        .parent()
                        .map(Path::to_path_buf)
                        .unwrap_or_else(|| repo_root.clone());
                    return Ok(SidecarCommand::Binary {
                        executable: dist_bin,
                        working_dir,
                    });
                }

                let venv_python = if cfg!(windows) {
                    repo_root.join(".venv").join("Scripts").join("python.exe")
                } else {
                    repo_root.join(".venv").join("bin").join("python")
                };
                if venv_python.is_file() {
                    return Ok(SidecarCommand::PythonDev {
                        python: venv_python,
                        backend_dir: repo_root.join("backend"),
                        repo_root,
                    });
                }
            }
        }
    }

    Err(format!(
        "Corbase backend sidecar ({bin_name}) was not found in app resources or dist/sidecar/"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_macos_and_linux_paths_with_override() {
        let home = PathBuf::from("/Users/alex");
        assert_eq!(
            resolve_data_dir_with("macos", &home, None, None, None),
            PathBuf::from("/Users/alex/Library/Application Support/Corbase")
        );
        assert_eq!(
            resolve_data_dir_with("linux", &home, None, None, None),
            PathBuf::from("/Users/alex/.local/share/corbase")
        );
        assert_eq!(
            resolve_data_dir_with("linux", &home, None, Some("/mnt/fast/xdg-data"), None),
            PathBuf::from("/mnt/fast/xdg-data/corbase")
        );
        assert_eq!(
            resolve_data_dir_with("macos", &home, Some("~/corbase-dev"), None, None),
            PathBuf::from("/Users/alex/corbase-dev")
        );

        let linux_data = PathBuf::from("/Users/alex/.local/share/corbase");
        assert_eq!(
            resolve_config_dir_with("linux", &home, &linux_data, None, None, None),
            PathBuf::from("/Users/alex/.config/corbase")
        );
        assert_eq!(
            resolve_config_dir_with("linux", &home, &linux_data, None, None, Some("~/cfg")),
            PathBuf::from("/Users/alex/cfg/corbase")
        );
    }

    #[test]
    fn validates_allowed_data_subfolders() {
        let base = PathBuf::from("/tmp/corbase-data");
        assert_eq!(resolve_data_subfolder(&base, None).unwrap(), base);
        assert_eq!(
            resolve_data_subfolder(&base, Some("backups")).unwrap(),
            base.join("backups")
        );
        assert!(resolve_data_subfolder(&base, Some("../etc")).is_err());
        assert!(resolve_data_subfolder(&base, Some("/etc")).is_err());
        assert!(resolve_data_subfolder(&base, Some("unknown")).is_err());
    }

    #[test]
    fn finds_sidecar_near_executable_or_resource_dir() {
        let uniq = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::env::temp_dir().join(format!("corbase_sidecar_near_{uniq}"));
        let bin_name = sidecar_binary_name();

        let sidecar_file = base.join("sidecar").join("corbase-backend").join(bin_name);
        std::fs::create_dir_all(sidecar_file.parent().unwrap()).unwrap();
        std::fs::write(&sidecar_file, b"stub").unwrap();

        assert_eq!(find_sidecar_near_dir(&base, bin_name), Some(sidecar_file));
        assert_eq!(find_sidecar_near_dir(&base.join("missing"), bin_name), None);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn finds_third_party_licenses_direct_and_nested() {
        let uniq = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::env::temp_dir().join(format!("corbase_licenses_near_{uniq}"));
        let direct_dir = base.join("direct");
        let direct_file = direct_dir.join("THIRD_PARTY_LICENSES.txt");
        std::fs::create_dir_all(&direct_dir).unwrap();
        std::fs::write(&direct_file, b"licenses").unwrap();
        assert_eq!(
            find_third_party_licenses_near_dir(&direct_dir),
            Some(direct_file)
        );

        let nested_dir = base.join("nested");
        let nested_file = nested_dir
            .join("_up_")
            .join("dist")
            .join("licenses")
            .join("THIRD_PARTY_LICENSES.txt");
        std::fs::create_dir_all(nested_file.parent().unwrap()).unwrap();
        std::fs::write(&nested_file, b"licenses").unwrap();
        assert_eq!(
            find_third_party_licenses_near_dir(&nested_dir),
            Some(nested_file)
        );

        assert_eq!(find_third_party_licenses_near_dir(&base.join("missing")), None);
        let _ = std::fs::remove_dir_all(&base);
    }
}
