"""Open-ended multi-sport workout family classification & day session auto-matching."""

from __future__ import annotations

from typing import Any, Optional

from app.catalog.i18n_ru import localize_workout_type

_FAMILY_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "cycling",
        (
            "trainer",
            "cycl",
            "bike",
            "spin",
            "velodrome",
            "zwift",
            "peloton",
            "станок",
            "вело",
            "шоссе",
        ),
    ),
    (
        "running",
        (
            "run",
            "treadmill",
            "jog",
            "marathon",
            "track",
            "trail",
            "бег",
            "дорожк",
            "кросс",
        ),
    ),
    (
        "strength",
        (
            "strength",
            "functional",
            "weight",
            "gym",
            "lift",
            "hiit",
            "cross training",
            "силов",
            "функциональн",
            "зал",
            "офп",
        ),
    ),
    (
        "mobility",
        (
            "mobility",
            "core",
            "yoga",
            "stretch",
            "pilates",
            "foam",
            "мобильн",
            "растяж",
            "кор",
            "йога",
            "размин",
        ),
    ),
    (
        "swimming",
        (
            "swim",
            "pool",
            "open water",
            "плаван",
            "бассейн",
        ),
    ),
    (
        "walking",
        (
            "walk",
            "hike",
            "hiking",
            "ходьб",
            "поход",
            "прогул",
        ),
    ),
    (
        "rowing",
        (
            "row",
            "erg",
            "paddle",
            "kayak",
            "гребл",
        ),
    ),
)

_HK_ACTIVITY_FAMILY: dict[str, str] = {
    "HKWorkoutActivityTypeRunning": "running",
    "HKWorkoutActivityTypeCycling": "cycling",
    "HKWorkoutActivityTypeTraditionalStrengthTraining": "strength",
    "HKWorkoutActivityTypeFunctionalStrengthTraining": "strength",
    "HKWorkoutActivityTypeHighIntensityIntervalTraining": "strength",
    "HKWorkoutActivityTypeCrossTraining": "strength",
    "HKWorkoutActivityTypeCoreTraining": "mobility",
    "HKWorkoutActivityTypeYoga": "mobility",
    "HKWorkoutActivityTypeFlexibility": "mobility",
    "HKWorkoutActivityTypeMindAndBody": "mobility",
    "HKWorkoutActivityTypePilates": "mobility",
    "HKWorkoutActivityTypeSwimming": "swimming",
    "HKWorkoutActivityTypeWalking": "walking",
    "HKWorkoutActivityTypeHiking": "walking",
    "HKWorkoutActivityTypeRowing": "rowing",
    "HKWorkoutActivityTypePaddleSports": "rowing",
}


def sport_family(name: Optional[str], activity_type: Optional[str] = None) -> str:
    """Map an arbitrary sport label or Apple Health type into a broad movement family."""
    if activity_type and activity_type in _HK_ACTIVITY_FAMILY:
        fam = _HK_ACTIVITY_FAMILY[activity_type]
        # Core / Cross can still be overridden only if nothing clearer, but this is exact enough.
        return fam

    low = (name or "").strip().lower()
    if not low:
        return "other"

    for family, tokens in _FAMILY_RULES:
        if any(tok in low for tok in tokens):
            return family
    return "other"


def is_indoor_hint(name: Optional[str], indoor: Optional[bool] = None) -> Optional[bool]:
    """Infer indoor/outdoor preference from sport text or Apple Health indoor flag."""
    if indoor is not None:
        return bool(indoor)
    low = (name or "").strip().lower()
    if not low:
        return None
    if any(tok in low for tok in ("trainer", "indoor", "treadmill", "pool", "gym", "станок", "дорож", "зал", "бассейн")):
        return True
    if any(tok in low for tok in ("outdoor", "road", "trail", "park", "улич", "шоссе")):
        return False
    return None


def _match_score(plan: dict[str, Any], actual: dict[str, Any], lang: str) -> Optional[float]:
    p_fam = sport_family(plan.get("sport"))
    a_fam = sport_family(actual.get("display_type"), actual.get("activity_type"))

    if p_fam != "other" and p_fam == a_fam:
        score = 100.0
    else:
        p_norm = str(plan.get("sport") or "").strip().lower()
        a_raw = str(actual.get("display_type") or "").strip().lower()
        a_loc = localize_workout_type(str(actual.get("display_type") or ""), lang).strip().lower()
        if p_norm and (p_norm in a_raw or a_raw in p_norm or p_norm in a_loc or a_loc in p_norm):
            score = 85.0
        else:
            return None

    p_ind = is_indoor_hint(plan.get("sport"))
    a_ind = is_indoor_hint(actual.get("display_type"), actual.get("indoor"))
    if p_ind is not None and a_ind is not None and p_ind == a_ind:
        score += 15.0

    # Mild tiebreakers on duration & TRIMP closeness when multiple same-family workouts happen in one day
    p_dur = float(plan.get("duration_min") or 0)
    a_dur = float(actual.get("duration_min") or 0)
    if p_dur > 0 and a_dur > 0:
        score -= min(10.0, abs(a_dur - p_dur) / max(p_dur, 1.0) * 10.0)

    p_trimp = float(plan.get("trimp") or 0)
    a_trimp = float(actual.get("trimp") or 0)
    if p_trimp > 0 and a_trimp > 0:
        score -= min(10.0, abs(a_trimp - p_trimp) / max(p_trimp, 1.0) * 10.0)

    return score


def _compute_ratio(plan: dict[str, Any], actual: dict[str, Any]) -> float:
    p_trimp = plan.get("trimp") or 0
    a_trimp = actual.get("trimp")
    if p_trimp and p_trimp > 0 and a_trimp is not None and float(a_trimp) >= 0:
        return float(a_trimp) / float(p_trimp)

    p_dur = plan.get("duration_min") or 0
    a_dur = actual.get("duration_min")
    if p_dur and p_dur > 0 and a_dur is not None and float(a_dur) > 0:
        return float(a_dur) / float(p_dur)

    return 1.0


def _format_actual_payload(actual: dict[str, Any], lang: str) -> dict[str, Any]:
    raw_display = str(actual.get("display_type") or "Workout")
    return {
        "workout_id": int(actual["id"]),
        "activity_type": actual.get("activity_type"),
        "display_type": localize_workout_type(raw_display, lang),
        "raw_display_type": raw_display,
        "start_at": actual["start_at"].isoformat() if hasattr(actual.get("start_at"), "isoformat") else actual.get("start_at"),
        "duration_min": round(float(actual["duration_min"]), 1) if actual.get("duration_min") is not None else None,
        "distance_km": round(float(actual["distance_km"]), 2) if actual.get("distance_km") is not None else None,
        "energy_kcal": round(float(actual["energy_kcal"]), 0) if actual.get("energy_kcal") is not None else None,
        "hr_avg": round(float(actual["hr_avg"]), 0) if actual.get("hr_avg") is not None else None,
        "hr_max": round(float(actual["hr_max"]), 0) if actual.get("hr_max") is not None else None,
        "power_avg": round(float(actual["power_avg"]), 0) if actual.get("power_avg") is not None else None,
        "trimp": round(float(actual["trimp"]), 1) if actual.get("trimp") is not None else None,
        "ef": round(float(actual["ef"]), 2) if actual.get("ef") is not None else None,
        "decoupling_pct": round(float(actual["decoupling_pct"]), 1) if actual.get("decoupling_pct") is not None else None,
        "indoor": actual.get("indoor"),
        "source_name": actual.get("source_name"),
    }


def _format_plan_payload(plan: dict[str, Any]) -> dict[str, Any]:
    return {
        "duration_min": int(plan["duration_min"]),
        "trimp": int(plan["trimp"]),
        "detail": plan.get("detail") or "",
        "note": plan.get("note") or "",
        "source": plan.get("source", "manual"),
        "order": int(plan.get("order", 0)),
    }


def match_day_sessions(
    day_iso: str,
    today_iso: str,
    planned: list[dict[str, Any]],
    actuals: list[dict[str, Any]],
    lang: str = "en",
) -> list[dict[str, Any]]:
    """
    Greedy bipartite matcher pairing planned sessions with actual Apple Health workouts on one day.
    Supports 2+ sessions per day while keeping mismatched sport families honest.
    """
    candidates: list[tuple[float, int, int]] = []
    for p_idx, p in enumerate(planned):
        for a_idx, a in enumerate(actuals):
            sc = _match_score(p, a, lang)
            if sc is not None:
                candidates.append((sc, p_idx, a_idx))

    candidates.sort(key=lambda item: (-item[0], item[1], item[2]))
    matched_p: dict[int, int] = {}
    used_a: set[int] = set()
    for _sc, p_idx, a_idx in candidates:
        if p_idx in matched_p or a_idx in used_a:
            continue
        matched_p[p_idx] = a_idx
        used_a.add(a_idx)

    is_past = day_iso < today_iso
    result: list[dict[str, Any]] = []

    for p_idx, p in enumerate(planned):
        a_idx = matched_p.get(p_idx)
        if a_idx is not None:
            a = actuals[a_idx]
            ratio = _compute_ratio(p, a)
            status = "completed" if 0.75 <= ratio <= 1.30 else "partial"
            result.append(
                {
                    "id": p["id"],
                    "day": day_iso,
                    "sport": p["sport"],
                    "raw_sport": p["sport"],
                    "title": p["title"],
                    "status": status,
                    "plan": _format_plan_payload(p),
                    "actual": _format_actual_payload(a, lang),
                }
            )
        else:
            status = "missed" if is_past else "planned"
            result.append(
                {
                    "id": p["id"],
                    "day": day_iso,
                    "sport": p["sport"],
                    "raw_sport": p["sport"],
                    "title": p["title"],
                    "status": status,
                    "plan": _format_plan_payload(p),
                    "actual": None,
                }
            )

    for a_idx, a in enumerate(actuals):
        if a_idx in used_a:
            continue
        act_payload = _format_actual_payload(a, lang)
        result.append(
            {
                "id": f"act-{act_payload['workout_id']}",
                "day": day_iso,
                "sport": act_payload["display_type"],
                "raw_sport": act_payload["raw_display_type"],
                "title": act_payload["display_type"],
                "status": "unplanned",
                "plan": None,
                "actual": act_payload,
            }
        )

    return result
