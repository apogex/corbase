"""Thread-safe local JSON storage for multi-sport planned training sessions."""

from __future__ import annotations

import json
import os
import secrets
import tempfile
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal, Optional
from zoneinfo import ZoneInfo

from app.config import get_settings
from app.storage import get_training_plan_path, safe_chmod

_LOCK = threading.RLock()


def get_local_today() -> date:
    """Return today's calendar date in the user's configured timezone."""
    tz_name = (get_settings().user_tz or "UTC").strip() or "UTC"
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        tz = timezone.utc
    return datetime.now(tz).date()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _parse_iso_day(raw: Any) -> date:
    if not isinstance(raw, str) or len(raw.strip()) != 10:
        raise ValueError("Date must be YYYY-MM-DD.")
    try:
        return date.fromisoformat(raw.strip())
    except ValueError as exc:
        raise ValueError(f"Invalid calendar date: {raw}") from exc


def _atomic_write_json(path: Path, payload: dict[str, Any], mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(payload, indent=2, ensure_ascii=False)
    fd, tmp_name = tempfile.mkstemp(prefix=".training_plan_", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(raw)
            fh.flush()
            os.fsync(fh.fileno())
        safe_chmod(tmp_name, mode)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _sanitize_session_dict(raw: Any) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    sid = str(raw.get("id") or "").strip()
    if not sid or len(sid) > 64:
        return None
    try:
        day_str = _parse_iso_day(raw.get("day")).isoformat()
    except ValueError:
        return None

    sport = str(raw.get("sport") or "").strip()[:60]
    title = str(raw.get("title") or "").strip()[:120]
    if not sport:
        return None
    if not title:
        title = sport

    try:
        duration_min = int(round(float(raw.get("duration_min", 45))))
    except (TypeError, ValueError):
        duration_min = 45
    duration_min = max(5, min(duration_min, 600))

    try:
        trimp = int(round(float(raw.get("trimp", 0))))
    except (TypeError, ValueError):
        trimp = 0
    trimp = max(0, min(trimp, 600))

    detail = str(raw.get("detail") or "").strip()[:160]
    note = str(raw.get("note") or "").strip()[:1000]
    source = raw.get("source") if raw.get("source") in ("manual", "ai") else "manual"
    try:
        order = max(0, int(raw.get("order", 0)))
    except (TypeError, ValueError):
        order = 0

    return {
        "id": sid,
        "day": day_str,
        "sport": sport,
        "title": title,
        "duration_min": duration_min,
        "trimp": trimp,
        "detail": detail,
        "note": note,
        "source": source,
        "order": order,
        "created_at": str(raw.get("created_at") or _utc_now_iso()),
        "updated_at": str(raw.get("updated_at") or _utc_now_iso()),
    }


def _read_raw_unlocked(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    items = raw.get("sessions") if isinstance(raw, dict) else raw
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in items:
        clean = _sanitize_session_dict(item)
        if clean and clean["id"] not in seen:
            seen.add(clean["id"])
            out.append(clean)
    return out


def _write_sessions_unlocked(path: Path, sessions: list[dict[str, Any]]) -> None:
    ordered = sorted(sessions, key=lambda s: (s["day"], s.get("order", 0), s.get("created_at", ""), s["id"]))
    _atomic_write_json(path, {"version": 1, "sessions": ordered}, mode=0o600)


def _next_order_for_day(sessions: list[dict[str, Any]], day_str: str) -> int:
    day_orders = [int(s.get("order", 0)) for s in sessions if s["day"] == day_str]
    return (max(day_orders) + 1) if day_orders else 0


def _validate_session_fields(
    *,
    day: str,
    sport: str,
    title: str,
    duration_min: int | float,
    trimp: int | float,
    detail: str = "",
    note: str = "",
    source: str = "manual",
    allow_title_fallback: bool = False,
) -> dict[str, Any]:
    day_str = _parse_iso_day(day).isoformat()
    clean_sport = (sport or "").strip()[:60]
    if not clean_sport:
        raise ValueError("Sport cannot be empty.")

    clean_title = (title or "").strip()[:120]
    if not clean_title:
        if allow_title_fallback:
            clean_title = clean_sport
        else:
            raise ValueError("Workout title cannot be empty.")

    try:
        dur_val = int(round(float(duration_min)))
    except (TypeError, ValueError) as exc:
        raise ValueError("Duration must be a number.") from exc
    if dur_val < 5 or dur_val > 600:
        raise ValueError("Duration must be between 5 and 600 minutes.")

    try:
        trimp_val = int(round(float(trimp)))
    except (TypeError, ValueError) as exc:
        raise ValueError("TRIMP must be a number.") from exc
    if trimp_val < 0 or trimp_val > 600:
        raise ValueError("TRIMP must be between 0 and 600.")

    clean_source = source if source in ("manual", "ai") else "manual"
    return {
        "day": day_str,
        "sport": clean_sport,
        "title": clean_title,
        "duration_min": dur_val,
        "trimp": trimp_val,
        "detail": (detail or "").strip()[:160],
        "note": (note or "").strip()[:1000],
        "source": clean_source,
    }


def load_sessions() -> list[dict[str, Any]]:
    """Return all saved planned sessions sorted by day and order."""
    path = get_training_plan_path()
    with _LOCK:
        sessions = _read_raw_unlocked(path)
        return sorted(sessions, key=lambda s: (s["day"], s.get("order", 0), s.get("created_at", ""), s["id"]))


def list_sessions_in_range(start_day: date, end_day: date) -> list[dict[str, Any]]:
    """Return planned sessions falling inclusively within [start_day, end_day]."""
    s_iso = start_day.isoformat()
    e_iso = end_day.isoformat()
    return [s for s in load_sessions() if s_iso <= s["day"] <= e_iso]


def create_session(
    *,
    day: str,
    sport: str,
    title: str,
    duration_min: int | float = 45,
    trimp: int | float = 50,
    detail: str = "",
    note: str = "",
    source: str = "manual",
) -> dict[str, Any]:
    """Create and persist a new planned workout session."""
    fields = _validate_session_fields(
        day=day,
        sport=sport,
        title=title,
        duration_min=duration_min,
        trimp=trimp,
        detail=detail,
        note=note,
        source=source,
    )
    path = get_training_plan_path()
    now = _utc_now_iso()
    with _LOCK:
        sessions = _read_raw_unlocked(path)
        created = {
            "id": f"ps_{secrets.token_hex(6)}",
            **fields,
            "order": _next_order_for_day(sessions, fields["day"]),
            "created_at": now,
            "updated_at": now,
        }
        sessions.append(created)
        _write_sessions_unlocked(path, sessions)
        return created


def update_session(session_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """Update or move an existing planned workout session."""
    path = get_training_plan_path()
    with _LOCK:
        sessions = _read_raw_unlocked(path)
        target_idx = next((i for i, s in enumerate(sessions) if s["id"] == session_id), None)
        if target_idx is None:
            raise KeyError(f"Planned session '{session_id}' not found.")

        existing = dict(sessions[target_idx])
        old_day = existing["day"]

        new_day = patch["day"] if "day" in patch and patch["day"] is not None else existing["day"]
        new_sport = patch["sport"] if "sport" in patch and patch["sport"] is not None else existing["sport"]
        new_title = patch["title"] if "title" in patch and patch["title"] is not None else existing["title"]
        new_dur = (
            patch["duration_min"]
            if "duration_min" in patch and patch["duration_min"] is not None
            else existing["duration_min"]
        )
        new_trimp = patch["trimp"] if "trimp" in patch and patch["trimp"] is not None else existing["trimp"]
        new_detail = patch["detail"] if "detail" in patch and patch["detail"] is not None else existing["detail"]
        new_note = patch["note"] if "note" in patch and patch["note"] is not None else existing["note"]

        fields = _validate_session_fields(
            day=new_day,
            sport=new_sport,
            title=new_title,
            duration_min=new_dur,
            trimp=new_trimp,
            detail=new_detail,
            note=new_note,
            source=existing.get("source", "manual"),
        )

        if "order" in patch and patch["order"] is not None:
            try:
                new_order = max(0, int(patch["order"]))
            except (TypeError, ValueError) as exc:
                raise ValueError("Order must be an integer.") from exc
        elif fields["day"] != old_day:
            new_order = _next_order_for_day(sessions, fields["day"])
        else:
            new_order = int(existing.get("order", 0))

        updated = {
            **existing,
            **fields,
            "order": new_order,
            "updated_at": _utc_now_iso(),
        }
        sessions[target_idx] = updated
        _write_sessions_unlocked(path, sessions)
        return updated


def delete_session(session_id: str) -> bool:
    """Delete a planned workout session by ID."""
    path = get_training_plan_path()
    with _LOCK:
        sessions = _read_raw_unlocked(path)
        remaining = [s for s in sessions if s["id"] != session_id]
        if len(remaining) == len(sessions):
            raise KeyError(f"Planned session '{session_id}' not found.")
        _write_sessions_unlocked(path, remaining)
        return True


def clear_range(start_day: date, end_day: date) -> int:
    """Delete all planned sessions inside [start_day, end_day]."""
    if end_day < start_day:
        raise ValueError("end_day must be on or after start_day.")
    s_iso = start_day.isoformat()
    e_iso = end_day.isoformat()
    path = get_training_plan_path()
    with _LOCK:
        sessions = _read_raw_unlocked(path)
        remaining = [s for s in sessions if not (s_iso <= s["day"] <= e_iso)]
        deleted = len(sessions) - len(remaining)
        if deleted > 0:
            _write_sessions_unlocked(path, remaining)
        return deleted


def apply_plan_sessions(
    incoming: list[dict[str, Any]],
    *,
    replace_start: Optional[str] = None,
    replace_end: Optional[str] = None,
    mode: Literal["replace_range", "replace_days", "append"] = "replace_range",
) -> dict[str, Any]:
    """Batch-apply AI-proposed or structured training sessions to the local calendar."""
    if not incoming and mode != "replace_range":
        raise ValueError("Sessions list cannot be empty.")

    validated: list[dict[str, Any]] = []
    for item in incoming:
        if not isinstance(item, dict):
            raise ValueError("Each session must be an object.")
        fields = _validate_session_fields(
            day=str(item.get("day") or ""),
            sport=str(item.get("sport") or ""),
            title=str(item.get("title") or ""),
            duration_min=item.get("duration_min", 45),
            trimp=item.get("trimp", 0),
            detail=str(item.get("detail") or ""),
            note=str(item.get("note") or ""),
            source="ai",
            allow_title_fallback=True,
        )
        validated.append(fields)

    range_start_iso: Optional[str] = None
    range_end_iso: Optional[str] = None
    if mode == "replace_range":
        if replace_start and replace_end:
            rs = _parse_iso_day(replace_start)
            re_ = _parse_iso_day(replace_end)
            if re_ < rs:
                raise ValueError("replace_end must be on or after replace_start.")
            range_start_iso = rs.isoformat()
            range_end_iso = re_.isoformat()
        elif validated:
            days = [v["day"] for v in validated]
            range_start_iso = min(days)
            range_end_iso = max(days)
        else:
            raise ValueError("replace_start and replace_end are required when sessions are empty.")

    path = get_training_plan_path()
    now = _utc_now_iso()
    with _LOCK:
        existing = _read_raw_unlocked(path)
        if mode == "replace_range" and range_start_iso and range_end_iso:
            kept = [s for s in existing if not (range_start_iso <= s["day"] <= range_end_iso)]
        elif mode == "replace_days":
            target_days = {v["day"] for v in validated}
            kept = [s for s in existing if s["day"] not in target_days]
        else:
            kept = list(existing)

        per_day_orders: dict[str, int] = {}
        for s in kept:
            cur_max = per_day_orders.get(s["day"], -1)
            per_day_orders[s["day"]] = max(cur_max, int(s.get("order", 0)))

        created_items: list[dict[str, Any]] = []
        for v in validated:
            next_ord = per_day_orders.get(v["day"], -1) + 1
            per_day_orders[v["day"]] = next_ord
            sess = {
                "id": f"ps_{secrets.token_hex(6)}",
                **v,
                "order": next_ord,
                "created_at": now,
                "updated_at": now,
            }
            kept.append(sess)
            created_items.append(sess)

        _write_sessions_unlocked(path, kept)

    if range_start_iso is None and created_items:
        days = [s["day"] for s in created_items]
        range_start_iso = min(days)
        range_end_iso = max(days)

    return {
        "applied_count": len(created_items),
        "replaced_range": (
            {"start": range_start_iso, "end": range_end_iso}
            if range_start_iso and range_end_iso
            else None
        ),
        "sessions": created_items,
    }


def format_ai_plan_block(today: Optional[date] = None) -> str:
    """Format a compact summary of the current +/- window of planned workouts for LLM snapshots."""
    ref = today or get_local_today()
    start_d = ref - timedelta(days=7)
    end_d = ref + timedelta(days=14)
    sessions = list_sessions_in_range(start_d, end_d)
    if not sessions:
        return ""

    by_day: dict[str, list[dict[str, Any]]] = {}
    for s in sessions:
        by_day.setdefault(s["day"], []).append(s)

    lines = [f"TrainingPlan({start_d.isoformat()}..{end_d.isoformat()}):"]
    for day_iso in sorted(by_day.keys())[:16]:
        items_str = "; ".join(
            f"{s['sport']} '{s['title']}' ({s['duration_min']}m, {s['trimp']}T)"
            for s in by_day[day_iso][:3]
        )
        lines.append(f"  {day_iso}: {items_str}")
    return "\n".join(lines)
