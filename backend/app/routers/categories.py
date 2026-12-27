"""Categories & sidebar tree endpoints."""

from __future__ import annotations

import re
from typing import Any, Literal, Optional

from fastapi import APIRouter, Query

from app.analytics.engine.helpers import load_config
from app.catalog.i18n_ru import localize_category_name, localize_metric
from app.catalog.seed import GLOBAL_CATEGORIES, HIDDEN_METRIC_CODES
from app.db import get_ro_pool
from app.storage import get_athlete_config_path

router = APIRouter(prefix="/api", tags=["categories"])

_BP_SYS_CODE = "HKQuantityTypeIdentifierBloodPressureSystolic"
_BP_DIA_CODE = "HKQuantityTypeIdentifierBloodPressureDiastolic"
_SPECIAL_CATEGORY_CODES = frozenset(
    {
        "HKCategoryTypeIdentifierSleepAnalysis",
        "HKCategoryTypeIdentifierMindfulSession",
        "HKCategoryTypeIdentifierAppleStandHour",
    }
)


def _is_generic_category_metric(code: str) -> bool:
    return code.startswith("HKCategoryTypeIdentifier") and code not in _SPECIAL_CATEGORY_CODES


_CAT_VALUE_PREFIXES = (
    "HKCategoryValueOvulationTestResult",
    "HKCategoryValueVaginalBleeding",
    "HKCategoryValueMenstrualFlow",
    "HKCategoryValueContraceptive",
    "HKCategoryValueEnvironmentalAudioExposureEvent",
    "HKCategoryValueHeadphoneAudioExposureEvent",
    "HKCategoryValue",
)


_RU_CATEGORY_VALUES: dict[str, str] = {
    "Light": "Лёгкие",
    "Medium": "Умеренные",
    "Heavy": "Обильные",
    "Unspecified": "Не указано",
    "None": "Нет",
    "Negative": "Отрицательный",
    "Positive": "Положительный",
    "Indeterminate": "Неопределённый",
    "Estrogen Surge": "Пик эстрогена",
    "Luteinizing Hormone Surge": "Пик ЛГ",
    "Oral": "Перорально",
    "Implant": "Имплант",
    "Injection": "Инъекция",
    "Intrauterine Device": "ВМС",
    "Intravaginal Ring": "Кольцо",
    "Patch": "Пластырь",
    "Not Applicable": "Не применимо",
    "Momentary Limit": "Кратковременное превышение",
    "Seven Day Limit": "Превышение за 7 дней",
}


def _humanize_category_value(raw: Optional[str], lang: str = "en") -> Optional[str]:
    if not raw:
        return None
    s = raw.strip()
    if not s:
        return None
    for prefix in _CAT_VALUE_PREFIXES:
        if s.startswith(prefix):
            s = s[len(prefix):]
            break
    if not s:
        return raw.strip()
    words = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", s)
    humanized = re.sub(r"\s+", " ", words).strip() or None
    if humanized and lang == "ru":
        return _RU_CATEGORY_VALUES.get(humanized, humanized)
    return humanized


@router.get("/categories")
def list_categories(lang: Literal["en", "ru"] = Query(default="en")) -> dict[str, Any]:
    """Return ordered sidebar categories with all metrics, latest values, and counts."""
    cfg_yaml = load_config(str(get_athlete_config_path()))
    personal_cfg = cfg_yaml.get("personal") or {}
    gender = "female" if str(personal_cfg.get("gender", "male")).strip().lower() == "female" else "male"
    pool = get_ro_pool()
    with pool.connection() as conn:
        catalog = conn.execute(
            """
            SELECT code, short_key, category, display_name, unit, aggregation,
                   chart_type, is_derived, sort_order
            FROM metric_catalog
            ORDER BY sort_order ASC, display_name ASC
            """
        ).fetchall()

        # Latest values & sample counts from samples_daily (single scan via arg_max)
        sample_stats = conn.execute(
            """
            SELECT
                metric_code,
                SUM(sample_count)::bigint AS total_count,
                MAX(bucket) AS last_bucket,
                MAX(bucket) AS bucket,
                arg_max(avg_val, bucket) AS avg_val,
                arg_max(sum_val, bucket) AS sum_val
            FROM samples_daily
            WHERE bucket <= NOW() + INTERVAL '1 day'
            GROUP BY metric_code
            """
        ).fetchall()
        stats_map = {r["metric_code"]: r for r in sample_stats}
        latest_map = stats_map

        # Non-sleep categorical samples (include generic HKCategory rows even if legacy value_num was 0.0)
        cat_stats = conn.execute(
            """
            SELECT
                metric_code,
                COUNT(*)::bigint AS total_count,
                MAX(start_at) AS last_at,
                MAX(start_at) AS start_at,
                arg_max(value_text, start_at) AS value_text
            FROM health_samples
            WHERE (value_num IS NULL OR metric_code LIKE 'HKCategoryTypeIdentifier%')
              AND metric_code NOT IN (
                  'HKCategoryTypeIdentifierSleepAnalysis',
                  'HKCategoryTypeIdentifierMindfulSession',
                  'HKCategoryTypeIdentifierAppleStandHour'
              )
              AND start_at <= NOW() + INTERVAL '1 day'
            GROUP BY metric_code
            """
        ).fetchall()
        cat_stats_map = {r["metric_code"]: r for r in cat_stats}
        cat_latest_map = cat_stats_map

        # Sleep segment count + latest sleep night
        sleep_info = conn.execute(
            """
            SELECT COUNT(*)::bigint AS cnt, MAX(end_at) AS last_at
            FROM sleep_segments
            """
        ).fetchone()

        # Latest derived analytics row
        latest_daily = conn.execute(
            """
            SELECT * FROM daily_analytics
            ORDER BY day DESC
            LIMIT 1
            """
        ).fetchone()
        daily_count = conn.execute("SELECT COUNT(*)::bigint AS cnt FROM daily_analytics").fetchone()["cnt"]
        workout_count = conn.execute("SELECT COUNT(*)::bigint AS cnt FROM workouts").fetchone()["cnt"]

        stand_act_st = conn.execute(
            """
            SELECT
                COUNT(*)::bigint AS total_count,
                MAX(day) AS last_day,
                arg_max(stand_hours, day) AS latest_hours
            FROM activity_summaries
            WHERE stand_hours IS NOT NULL
              AND day <= CURRENT_DATE + 1
            """
        ).fetchone()
        stand_hs_st = conn.execute(
            """
            SELECT
                ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date AS day,
                COUNT(DISTINCT date_trunc('hour', (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))))::bigint AS stood_hours
            FROM health_samples
            WHERE metric_code = 'HKCategoryTypeIdentifierAppleStandHour'
              AND start_at <= NOW() + INTERVAL '1 day'
              AND (LOWER(COALESCE(value_text, '')) LIKE '%stood%' OR TRIM(COALESCE(value_text, '')) IN ('0', '0.0'))
            GROUP BY 1
            ORDER BY 1 DESC
            LIMIT 1
            """
        ).fetchone()

    derived_latest: dict[str, tuple[Any, Any]] = {}
    if latest_daily:
        d = latest_daily["day"].isoformat()
        derived_latest = {
            "derived:recovery_score": (latest_daily.get("recovery_score"), d),
            "derived:trimp": (latest_daily.get("trimp_daily"), d),
            "derived:fitness_fatigue": (latest_daily.get("ctl"), d),
            "derived:acwr": (latest_daily.get("acwr"), d),
            "derived:monotony_strain": (latest_daily.get("monotony"), d),
            "derived:sleep_score": (latest_daily.get("sleep_score"), d),
            "derived:marathon_forecast": (
                latest_daily.get("marathon_pred_vdot_min") or latest_daily.get("marathon_pred_vo2_min"),
                d,
            ),
            "derived:workouts_efficiency": (workout_count, d),
            "derived:vitals_overview": (latest_daily.get("wrist_temp_delta"), d),
        }

    cat_buckets: dict[str, list[dict[str, Any]]] = {cat: [] for cat in GLOBAL_CATEGORIES}

    for m in catalog:
        code = m["code"]
        if code in HIDDEN_METRIC_CODES:
            continue
        has_data = False
        sample_count = 0
        latest_val = None
        latest_at = None
        latest_display = None

        if code == "derived:blood_pressure":
            st_sys = stats_map.get(_BP_SYS_CODE)
            st_dia = stats_map.get(_BP_DIA_CODE)
            cnt_sys = int(st_sys["total_count"]) if st_sys else 0
            cnt_dia = int(st_dia["total_count"]) if st_dia else 0
            sample_count = max(cnt_sys, cnt_dia)
            has_data = sample_count > 0
            lt_sys = latest_map.get(_BP_SYS_CODE)
            lt_dia = latest_map.get(_BP_DIA_CODE)
            if lt_sys and lt_dia and lt_sys["avg_val"] is not None and lt_dia["avg_val"] is not None:
                sys_v = float(lt_sys["avg_val"])
                dia_v = float(lt_dia["avg_val"])
                latest_val = round(sys_v, 1)
                latest_display = f"{round(sys_v)}/{round(dia_v)}"
                latest_at = lt_sys["bucket"].date().isoformat() if lt_sys["bucket"] else None
            elif lt_sys and lt_sys["avg_val"] is not None:
                latest_val = round(float(lt_sys["avg_val"]), 1)
                latest_at = lt_sys["bucket"].date().isoformat() if lt_sys["bucket"] else None
        elif m["is_derived"]:
            if code == "derived:workouts_efficiency":
                has_data = workout_count > 0
                sample_count = workout_count
            else:
                has_data = daily_count > 0
                sample_count = daily_count
            if code in derived_latest:
                latest_val, latest_at = derived_latest[code]
        elif code == "HKCategoryTypeIdentifierSleepAnalysis":
            cnt = int(sleep_info["cnt"]) if sleep_info else 0
            has_data = cnt > 0
            sample_count = cnt
            if latest_daily and latest_daily.get("sleep_total_min") is not None:
                latest_val = round(float(latest_daily["sleep_total_min"]), 0)
                latest_at = latest_daily["day"].isoformat()
        elif code == "HKQuantityTypeIdentifierStepCount" and latest_daily:
            st = stats_map.get(code)
            sample_count = int(st["total_count"]) if st else 0
            has_data = sample_count > 0 or latest_daily.get("steps_dedup") is not None
            latest_val = latest_daily.get("steps_dedup")
            latest_at = latest_daily["day"].isoformat() if latest_val is not None else None
        elif code == "HKCategoryTypeIdentifierAppleStandHour":
            act_day = stand_act_st["last_day"] if stand_act_st and stand_act_st["last_day"] else None
            hs_day = stand_hs_st["day"] if stand_hs_st and stand_hs_st["day"] else None
            if act_day is not None or hs_day is not None:
                has_data = True
                sample_count = (
                    int(stand_act_st["total_count"])
                    if (stand_act_st and stand_act_st["total_count"])
                    else int(stand_hs_st["stood_hours"])
                )
                if act_day is not None and (hs_day is None or act_day >= hs_day):
                    latest_val = round(float(stand_act_st["latest_hours"]), 0)
                    latest_at = act_day.isoformat()
                else:
                    latest_val = min(24.0, float(stand_hs_st["stood_hours"]))
                    latest_at = hs_day.isoformat()
        elif _is_generic_category_metric(code):
            cst = cat_stats_map.get(code)
            if cst and cst["total_count"] > 0:
                has_data = True
                sample_count = int(cst["total_count"])
                clt = cat_latest_map.get(code)
                hum = _humanize_category_value(clt["value_text"], lang) if clt else None
                if not hum or hum.strip().lower() in ("0", "0.0", "not applicable", "не применимо"):
                    latest_display = str(sample_count)
                else:
                    latest_display = hum
                latest_at = cst["last_at"].date().isoformat() if cst["last_at"] else None
        else:
            st = stats_map.get(code)
            if st and st["total_count"] > 0:
                has_data = True
                sample_count = int(st["total_count"])
                lt = latest_map.get(code)
                if lt:
                    raw_v = lt["sum_val"] if m["aggregation"] in ("sum", "dedup_sum") else lt["avg_val"]
                    latest_val = round(float(raw_v), 2) if raw_v is not None else None
                    latest_at = lt["bucket"].date().isoformat() if lt["bucket"] else None
            else:
                cst = cat_stats_map.get(code)
                if cst and cst["total_count"] > 0:
                    has_data = True
                    sample_count = int(cst["total_count"])
                    clt = cat_latest_map.get(code)
                    latest_display = (
                        _humanize_category_value(clt["value_text"], lang) if clt else None
                    ) or str(sample_count)
                    latest_at = cst["last_at"].date().isoformat() if cst["last_at"] else None

        cat_name = m["category"] if m["category"] in cat_buckets else "Other Data"
        loc = localize_metric(
            {"short_key": m["short_key"], "display_name": m["display_name"]},
            lang,
            gender=gender,
        )
        cat_buckets[cat_name].append(
            {
                "code": code,
                "short_key": m["short_key"],
                "display_name": loc["display_name"],
                "unit": m["unit"],
                "chart_type": m["chart_type"],
                "is_derived": m["is_derived"],
                "has_data": has_data,
                "sample_count": sample_count,
                "latest_value": latest_val,
                "latest_display": latest_display,
                "latest_at": latest_at,
            }
        )

    categories_out = []
    for cat in GLOBAL_CATEGORIES:
        metrics = cat_buckets[cat]
        available_count = sum(1 for item in metrics if item["has_data"])
        categories_out.append(
            {
                "key": cat,
                "name": localize_category_name(cat, lang),
                "available_count": available_count,
                "total_count": len(metrics),
                "has_data": available_count > 0,
                "metrics": metrics,
            }
        )

    return {"categories": categories_out}
