# Security Policy

## Supported Versions

Security fixes are prioritized for the latest release on the `main` branch (`2.1.x`).

| Version | Supported |
| :--- | :---: |
| `2.1.x` | Yes |
| `< 2.1.0` | No |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues or pull requests.

Instead, report vulnerabilities privately using either:
- **GitHub Security Advisories:** [github.com/apogex/corbase/security/advisories/new](https://github.com/apogex/corbase/security/advisories/new)
- **Email:** `info@corbase.app`

When reporting an issue, please include:
- Affected version, OS, and installation method (DMG, Homebrew, DEB, AppImage, source).
- Steps to reproduce or a minimal proof of concept.
- Potential impact (local privilege escalation, auth bypass, path traversal, data exposure, etc.).

**Important:** Never attach personal Apple Health exports (`export.zip` / `export.xml`), local `health.duckdb` databases, backups, or API keys to any report.

## Response Timeline

We aim to acknowledge reports within **5 business days** and provide an assessment or fix plan as soon as practical for a solo-maintained open-source project.

## Local Security Architecture

- The local FastAPI sidecar binds exclusively to `127.0.0.1` on an ephemeral port and requires a per-launch cryptographic `X-Corbase-Token` header on `/api/*`.
- Full backups are saved exclusively as password-encrypted **AES-256-GCM** `.corbase` archives (minimum 8-character password; legacy `.zip` and `.duckdb` restore remains supported for backward compatibility). AI API keys are explicitly excluded from backup archives.
- AI API keys for optional BYOK cloud providers (`Google Gemini`, `OpenAI`, `Anthropic`, `OpenRouter`, `Custom OpenAI-compatible`) are stored in the OS Keychain (macOS) or `libsecret` (Linux), with a local `secrets.json` (`0o600`) fallback when unavailable. Local `Ollama` and **Local-Only Lock** allow completely offline operation without external requests.
- Read-only SQL queries (`run_readonly_sql`) initiated by the optional multi-provider AI Analyst run inside a strict keyword blocklist and an explicit `BEGIN TRANSACTION READ ONLY ... ROLLBACK` transaction.
- Outbound custom and local AI endpoint URLs are validated with SSRF and DNS-pinning protection (`url_guard.py`).
- Processed watcher files are moved to the OS Trash instead of being permanently unlinked.
