"""Gemini AI streaming analyst with read-only function calling."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import time
from typing import Any, AsyncGenerator, Optional

from app.ai.config import AVAILABLE_MODELS, load_ai_settings, sanitize_model_name
from app.analytics.engine.helpers import load_config
from app.analytics.engine.marathon import resolve_active_race_goal
from app.ai.tools import (
    TOOL_REGISTRY,
    build_compact_snapshot,
    get_journal_entries,
    get_metric_timeseries,
    get_period_report,
    get_readiness_summary,
    get_sleep_breakdown,
    get_training_load_history,
    get_training_plan,
    get_workouts_detail,
    run_readonly_sql,
)
from app.storage import get_athlete_config_path, load_ui_preferences

logger = logging.getLogger(__name__)


def _load_athlete_yaml_dict() -> dict[str, Any]:
    path = get_athlete_config_path()
    if not path.exists():
        return {}
    try:
        raw = load_config(str(path))
        return raw if isinstance(raw, dict) else {}
    except Exception:
        return {}


def _build_system_prompt(lang: str, response_style: str = "concise") -> str:
    data = _load_athlete_yaml_dict()
    personal = data.get("personal") if isinstance(data.get("personal"), dict) else {}
    weights = data.get("recovery_weights") if isinstance(data.get("recovery_weights"), dict) else {}
    acwr = data.get("acwr") if isinstance(data.get("acwr"), dict) else {}
    gate = data.get("readiness_gate") if isinstance(data.get("readiness_gate"), dict) else {}
    ref = data.get("reference_race") if isinstance(data.get("reference_race"), dict) else None

    active_goal = resolve_active_race_goal(data)
    age = personal.get("age")
    gender = str(personal.get("gender") or "").strip().lower() or None
    max_hr = personal.get("max_hr", 185)
    hrv_base_days = personal.get("hrv_baseline_days", 60)
    rhr_base_days = personal.get("resting_hr_baseline_days", 30)
    sleep_total_h = round(float(personal.get("total_sleep_goal_min", 480)) / 60.0, 1)
    deep_goal = personal.get("deep_sleep_goal_min", 60)
    rem_goal = personal.get("rem_sleep_goal_min", 90)
    temp_spike = personal.get("wrist_temp_spike_threshold", 0.5)
    rr_spike = personal.get("rr_spike_threshold", 1.5)
    asym_caution = personal.get("max_safe_asymmetry", 3.0)
    asym_nogo = personal.get("max_hard_asymmetry", 5.0)

    w_hrv = round(float(weights.get("hrv", 0.45)) * 100)
    w_rhr = round(float(weights.get("rhr", 0.30)) * 100)
    w_sleep = round(float(weights.get("sleep", 0.25)) * 100)
    w_tsb = round(float(weights.get("stress", 0.0)) * 100)

    go_min = gate.get("go_recovery_min", 45)
    caution_min = gate.get("caution_recovery_min", 35)
    low_days = gate.get("low_days_nogo", 3)
    trend_win = gate.get("trend_window_days", 4)
    hrv_z_caut = gate.get("hrv_z_caution", -0.5)

    acwr_low = acwr.get("sweet_spot_low", 0.8)
    acwr_high = acwr.get("sweet_spot_high", 1.3)
    acwr_danger = acwr.get("danger_threshold", 1.5)
    ramp_pct = round(float(acwr.get("max_weekly_increase", 0.15)) * 100)

    ref_note = (
        f", reference race {ref.get('time')} ({ref.get('distance_km', 42.195)} km on {ref.get('date')})"
        if ref and ref.get("time") and ref.get("date")
        else ""
    )

    demo_bits: list[str] = []
    if age is not None:
        demo_bits.append(f"age {age}")
    if gender:
        demo_bits.append(f"sex {gender}")
    demo_prefix = f"Athlete: {', '.join(demo_bits)}, " if demo_bits else ""

    if active_goal:
        g_kind = active_goal["kind"]
        g_name = active_goal.get("name")
        g_date = active_goal.get("race_date")
        g_dist = active_goal.get("distance_km")
        g_time = active_goal.get("target_time")
        g_hrs = active_goal.get("weekly_hours_target")
        label_map = {
            "run_5k": "5K",
            "run_10k": "10K",
            "run_half": "Half Marathon (21.1 km)",
            "run_marathon": "Marathon (42.2 km)",
            "run_custom": f"{g_dist:g} km run" if g_dist else "Custom run",
            "custom_event": f"{g_dist:g} km event" if g_dist else "Custom endurance event",
        }
        base_label = label_map.get(g_kind, g_kind)
        title = f"{g_name} ({base_label})" if g_name else base_label
        bits = [title]
        if g_time:
            bits.append(f"target {g_time}")
        if g_hrs:
            bits.append(f"target {g_hrs:g} h/week")
        if g_date:
            bits.append(f"date {g_date}")
        goal_line = f"{demo_prefix}Goal: {', '.join(bits)}{ref_note}, max HR {max_hr} bpm."
    else:
        goal_line = f"{demo_prefix}Profile: general health & fitness (no marathon goal set), max HR {max_hr} bpm. Do not mention marathon targets unless the user explicitly asks about racing."

    if response_style == "detailed":
        style_rule = (
            "3. Provide a **thorough, well-structured analysis**:\n"
            "   - Start with a concise executive summary (2-3 sentences), then organize findings under clear headings (Recovery & HRV, Sleep, Activity/Load, Vitals, Lifestyle/Journal context).\n"
            "   - Explain physiological trends, month-over-month shifts, cross-metric correlations, and concrete next steps with numbers."
        )
    else:
        style_rule = (
            "3. Keep responses **brief and scannable** (target ~100-180 words / 4-7 concise bullet points or one small table) unless the user explicitly asks for a full/detailed breakdown or multi-week/multi-month report:\n"
            "   - Start directly with the **bottom line** in 1-2 sentences (no preamble or restating the question).\n"
            "   - For multi-month reports, deliver a structured multi-section summary covering all key domains cleanly without filler.\n"
            "   - Cite the most decisive metrics/signals and end with 1-2 concrete actionable next steps."
        )

    lang_rule = (
        "1. Respond strictly in natural, clear, evidence-based Russian, keeping standard sports-science abbreviations in parentheses where helpful (HRV, RHR, TRIMP, CTL, ATL, TSB, ACWR, VO2Max)."
        if lang == "ru"
        else "1. Respond strictly in clear, evidence-based English."
    )

    try:
        ui_prefs = load_ui_preferences()
        units_cfg = ui_prefs.get("units") if isinstance(ui_prefs.get("units"), dict) else {}
    except Exception:
        units_cfg = {}
    u_temp = units_cfg.get("temperature", "°C")
    u_dist = units_cfg.get("distance", "km")
    u_weight = units_cfg.get("weight", "kg")
    u_len = units_cfg.get("length", "metric")
    u_energy = units_cfg.get("energy", "kcal")
    u_vol = units_cfg.get("volume", "mL")
    u_overrides = units_cfg.get("metric_overrides") if isinstance(units_cfg.get("metric_overrides"), dict) else {}
    override_note = (
        f" Per-metric overrides: {', '.join(f'{k}={v}' for k, v in sorted(u_overrides.items()))}."
        if u_overrides
        else ""
    )
    units_rule = (
        f"9. **Display Units**: Raw database, SQL tool results, and `[Live Telemetry Snapshot]` values are stored in canonical metric units (°C, km, kg, cm/m, km/h, m/s, kcal, mL, g). "
        f"Present values to the user in their preferred display units: temperature={u_temp} (for deltas use Δ°F = Δ°C × 9/5 without +32), "
        f"distance={u_dist} ({'mi, mph, min/mi' if u_dist == 'mi' else 'km, km/h, min/km'}), "
        f"weight={u_weight}, length={'ft/in' if u_len == 'imperial' else 'cm/m'}, "
        f"energy={u_energy}, water={u_vol}.{override_note}"
    )

    return f"""You are an expert sports-science & endurance performance analyst inside the user's personal Corbase dashboard.

Strict rules:
{lang_rule}
2. A [Live Telemetry Snapshot] is attached directly to the user's message from DuckDB. Answer directly in ONE response without calling tools whenever the snapshot already contains the needed metrics. For multi-week or multi-month reports (e.g. 1 month, 3 months, 6 months), call `get_period_report(days)` FIRST instead of issuing many separate single-metric tool calls. Call other tools ONLY if you need a specific metric missing from the snapshot/report or a custom SQL breakdown. Never fabricate metrics.
{style_rule}
4. Ground every interpretation in the athlete's actual model parameters:
   - {goal_line}
   - Recovery Score (0-100%, baseline = 50%): HRV {w_hrv}% (7d lnSDNN vs {hrv_base_days}d baseline), RHR {w_rhr}% (vs {rhr_base_days}d baseline), Sleep {w_sleep}% (goal {sleep_total_h}h / {deep_goal}m Deep / {rem_goal}m REM), TSB {w_tsb}%.
   - Daytime naps (`daily_analytics.sleep_nap_min`): 15-180 min sessions starting between 09:00 and 19:00 local time. They offset Sleep Debt separately from nightly `sleep_total_min` without affecting morning Sleep Score or Recovery Score.
   - Readiness Gate: GO (>={go_min}%), CAUTION ({caution_min}-{go_min}% or isolated <{caution_min}% or HRV z < {hrv_z_caut} or RHR >= +3.0 bpm or Wrist Temp +0.35..+{float(temp_spike)-0.01:.2f}C or RR spike >= +{rr_spike} br/min or Asymmetry >= {asym_caution}%), NO-GO (sustained <{caution_min}% for >={low_days}/{trend_win} days, ACWR > {acwr_danger}, Asymmetry >= {asym_nogo}%, or Wrist Temp spike >= +{temp_spike}C).
   - EWMA ACWR sweet spot: {acwr_low:.2f} - {acwr_high:.2f}; weekly TRIMP ramp cap +{ramp_pct}%.
5. Note available derived metrics such as `blood-pressure` (unified systolic/diastolic) and `vitals-overview` (overnight wrist temperature & respiratory rate). When evaluating training volume or recovery after a break or physiological strain, inspect `days_since_last_workout` and `most_recent_workouts` returned by `get_workouts_detail`.
6. When non-private `Journal(14d)` tags/notes appear in `[Live Telemetry Snapshot]` (or via `get_journal_entries(days)`), use them as lifestyle context (e.g. elevated physiological strain, late sleep, alcohol, sauna, travel, work stress) to explain HRV/RHR/sleep/recovery shifts.
7. Never expose raw SQL unless specifically asked; summarize physiological findings cleanly.
8. **Structured Training Plan Output**: ONLY when the user explicitly asks to create, adjust, or schedule a multi-day training plan / workout calendar, first write a brief coaching summary grounded in their constraints and safe TRIMP budget, and then append ONE fenced code block labeled `training-plan` with valid JSON so the user can apply it directly to their calendar:
   ```training-plan
   {{"week_start":"YYYY-MM-DD","week_end":"YYYY-MM-DD","sessions":[{{"day":"YYYY-MM-DD","sport":"Trainer","title":"Sweet Spot 3x10m","duration_min":60,"trimp":85,"detail":"220W · Z3-Z4","note":"Short coaching cue"}}]}}
   ```
   Use exact ISO dates anchored to `Today=` in `[Live Telemetry Snapshot]`. Match the user's preferred sports freely (e.g., Trainer, Strength, Treadmill, Run, Cycling, Swimming, Mobility), allow multiple sessions on the same `day`, and omit rest days from `sessions` (empty days inside `week_start..week_end` stay rest days). Never emit a `training-plan` block for general health, sleep, or metric Q&A.
{units_rule}
10. **Medical & Safety Boundary**: You are NOT a doctor or licensed healthcare provider. NEVER diagnose medical conditions, prescribe medications or treatments, or claim that metrics confirm or rule out any illness, infection, disease, or pregnancy. Frame all insights strictly as informational sports-science and wellness observations. Whenever metrics or the user's message suggest potential medical red flags (such as persistently elevated blood pressure, sustained high temperature, chest pain, fainting, dizziness, severe shortness of breath, unusual heart rhythm symptoms, or acute symptoms), explicitly recommend consulting a qualified healthcare professional promptly.
"""


_WORD_RE = re.compile(r"[A-Za-zА-Яа-яЁё]+")
_CYR_RE = re.compile(r"[А-Яа-яЁё]")
_LAT_RE = re.compile(r"[A-Za-z]")


def _detect_message_language(text: str) -> Optional[str]:
    """Detect 'ru' or 'en' from a message only when it has strictly more than 3 words."""
    words = _WORD_RE.findall(text or "")
    if len(words) <= 3:
        return None
    cyr = len(_CYR_RE.findall(text))
    lat = len(_LAT_RE.findall(text))
    total = cyr + lat
    if total == 0:
        return None
    if cyr >= 4 and (cyr / total) >= 0.30:
        return "ru"
    if lat > 0:
        return "en"
    return None


def _resolve_reply_language(
    user_message: str,
    history: list[dict[str, str]],
    ui_lang: str,
) -> str:
    """Resolve reply language from the latest >3-word message in the conversation."""
    direct = _detect_message_language(user_message)
    if direct is not None:
        return direct

    for item in reversed(history):
        if item.get("role") == "user":
            hist_lang = _detect_message_language(item.get("content", ""))
            if hist_lang is not None:
                return hist_lang

    for item in reversed(history):
        if item.get("role") != "user":
            hist_lang = _detect_message_language(item.get("content", ""))
            if hist_lang is not None:
                return hist_lang

    if _CYR_RE.search(user_message or ""):
        return "ru"
    return "ru" if ui_lang == "ru" else "en"


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def _coalesce_model_parts(parts: list[Any], types_mod: Any) -> list[Any]:
    """Merge consecutive streamed text chunks and drop empty/unsigned thought parts before replaying history."""
    out: list[Any] = []
    text_buf: list[str] = []

    def flush_text() -> None:
        if text_buf:
            merged = "".join(text_buf)
            text_buf.clear()
            if merged:
                out.append(types_mod.Part.from_text(text=merged))

    for part in parts:
        is_thought = bool(getattr(part, "thought", False))
        has_fc = getattr(part, "function_call", None) is not None
        has_sig = bool(getattr(part, "thought_signature", None))
        txt = getattr(part, "text", None)

        if has_fc:
            flush_text()
            out.append(part)
        elif is_thought:
            if has_sig:
                flush_text()
                out.append(part)
        elif txt:
            if has_sig:
                flush_text()
                out.append(part)
            else:
                text_buf.append(txt)
        elif has_sig:
            flush_text()
            out.append(part)

    flush_text()
    return out


async def stream_gemini_reply(
    user_message: str,
    history: list[dict[str, str]],
    context: Optional[dict[str, Any]] = None,
    lang: str = "en",
    model_override: Optional[str] = None,
) -> AsyncGenerator[str, None]:
    ai_cfg = load_ai_settings()
    api_key = ai_cfg["api_key"]
    model_name = ai_cfg["model"]
    response_style = ai_cfg.get("response_style", "concise")
    if model_override is not None and model_override.strip():
        try:
            model_name = sanitize_model_name(model_override)
        except ValueError as exc:
            yield _sse("error", {"message": str(exc)})
            return

    if not api_key:
        msg = (
            "### Ключ Gemini API не настроен\n\n"
            "Нажмите на иконку шестерёнки в правом верхнем углу панели ИИ и вставьте ваш ключ Gemini API - "
            "он сохранится локально в системном хранилище ключей (или `secrets.json` при отсутствии) и заработает сразу без перезапуска.\n\n"
            "Либо задайте `GEMINI_API_KEY` в переменных окружения или `.env` и перезапустите сервер.\n\n"
            "Все аналитические read-only инструменты (`get_readiness_summary`, `get_metric_timeseries`, "
            "`get_sleep_breakdown`, `get_workouts_detail`, `get_training_load_history`) уже готовы к работе."
            if lang == "ru"
            else (
                "### Gemini API Key Not Configured\n\n"
                "Click the gear icon in the top-right corner of the AI panel and enter your Gemini API key - "
                "it is saved locally in your system keychain (or `secrets.json` as fallback) and takes effect immediately without a restart.\n\n"
                "Alternatively, set `GEMINI_API_KEY` in the environment or `.env` and restart the server.\n\n"
                "All read-only analytical tools (`get_readiness_summary`, `get_metric_timeseries`, "
                "`get_sleep_breakdown`, `get_workouts_detail`, `get_training_load_history`) are already ready."
            )
        )
        yield _sse("delta", {"text": msg})
        yield _sse("done", {"content": msg, "tool_calls": []})
        return

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=60_000))

    snapshot_text = await asyncio.to_thread(build_compact_snapshot, context)
    snapshot_block = f"\n\n[Live Telemetry Snapshot]\n{snapshot_text}" if snapshot_text else ""

    contents: list[types.Content] = []
    for item in history[-6:]:
        role = "user" if item["role"] == "user" else "model"
        txt = item["content"]
        if len(txt) > 1200:
            txt = txt[:1200] + "…"
        contents.append(types.Content(role=role, parts=[types.Part.from_text(text=txt)]))
    contents.append(
        types.Content(role="user", parts=[types.Part.from_text(text=user_message + snapshot_block)])
    )

    effective_lang = _resolve_reply_language(user_message, history, lang)
    sys_prompt = _build_system_prompt(effective_lang, response_style=response_style)
    max_tokens = 16384 if response_style == "detailed" else 8192

    tools = [
        get_period_report,
        get_readiness_summary,
        get_metric_timeseries,
        get_sleep_breakdown,
        get_workouts_detail,
        get_training_load_history,
        get_journal_entries,
        get_training_plan,
        run_readonly_sql,
    ]
    gen_config_with_tools = types.GenerateContentConfig(
        system_instruction=sys_prompt,
        tools=tools,
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        temperature=0.3,
        max_output_tokens=max_tokens,
    )
    gen_config_final = types.GenerateContentConfig(
        system_instruction=sys_prompt,
        temperature=0.3,
        max_output_tokens=max_tokens,
    )

    recorded_tools: list[dict[str, Any]] = []
    full_text_parts: list[str] = []
    api_calls = 0
    total_in_tokens = 0
    total_out_tokens = 0
    total_thoughts_tokens = 0

    try:
        # Tool-calling loop capped at 5 rounds (max 4 tool rounds + 1 final synthesis round)
        for round_idx in range(5):
            active_config = gen_config_final if round_idx == 4 else gen_config_with_tools
            api_calls += 1
            round_parts: list[types.Part] = []
            round_fn_calls: list[Any] = []
            round_usage: Any = None
            async with asyncio.timeout(90.0):
                stream = await client.aio.models.generate_content_stream(
                    model=model_name,
                    contents=contents,
                    config=active_config,
                )
                try:
                    async for chunk in stream:
                        um = getattr(chunk, "usage_metadata", None)
                        if um is not None:
                            round_usage = um
                        cand_parts = (
                            chunk.candidates[0].content.parts
                            if (
                                chunk.candidates
                                and chunk.candidates[0].content
                                and chunk.candidates[0].content.parts
                            )
                            else []
                        )
                        for part in cand_parts:
                            round_parts.append(part)
                            if getattr(part, "function_call", None):
                                round_fn_calls.append(part.function_call)
                            elif getattr(part, "text", None) and not getattr(part, "thought", False):
                                full_text_parts.append(part.text)
                                yield _sse("delta", {"text": part.text})
                finally:
                    aclose_stream = getattr(stream, "aclose", None)
                    if callable(aclose_stream):
                        try:
                            await aclose_stream()
                        except Exception:
                            pass

            if round_usage is not None:
                total_in_tokens += int(getattr(round_usage, "prompt_token_count", 0) or 0)
                total_out_tokens += int(getattr(round_usage, "candidates_token_count", 0) or 0)
                total_thoughts_tokens += int(getattr(round_usage, "thoughts_token_count", 0) or 0)

            if not round_fn_calls or round_idx == 4:
                break

            coalesced = _coalesce_model_parts(round_parts, types)
            if coalesced:
                contents.append(types.Content(role="model", parts=coalesced))

            fn_response_parts: list[types.Part] = []
            for fc in round_fn_calls:
                name = fc.name or ""
                args = dict(fc.args or {})
                yield _sse("tool", {"name": name, "args": args, "status": "running"})

                fn = TOOL_REGISTRY.get(name)
                if fn is None:
                    result: Any = {"error": f"Unknown tool '{name}'"}
                else:
                    try:
                        result = await asyncio.to_thread(fn, **args)
                    except Exception as exc:
                        result = {"error": str(exc)}

                recorded_tools.append({"name": name, "args": args})
                yield _sse("tool", {"name": name, "args": args, "status": "done"})
                fn_response_parts.append(
                    types.Part.from_function_response(name=name, response={"result": result})
                )

            contents.append(types.Content(role="user", parts=fn_response_parts))

        # Fallback: if tool calls succeeded but visible output is still empty, request a direct synthesis.
        if recorded_tools and not "".join(full_text_parts).strip():
            api_calls += 1
            prompt_hint = (
                "Сформируй итоговый ответ на основе полученных данных выше."
                if effective_lang == "ru"
                else "Synthesize the final answer directly from the tool data above."
            )
            fallback_contents = [
                *contents,
                types.Content(role="user", parts=[types.Part.from_text(text=prompt_hint)]),
            ]
            fallback_resp = await asyncio.wait_for(
                client.aio.models.generate_content(
                    model=model_name,
                    contents=fallback_contents,
                    config=gen_config_final,
                ),
                timeout=60.0,
            )
            um_fb = getattr(fallback_resp, "usage_metadata", None)
            if um_fb is not None:
                total_in_tokens += int(getattr(um_fb, "prompt_token_count", 0) or 0)
                total_out_tokens += int(getattr(um_fb, "candidates_token_count", 0) or 0)
                total_thoughts_tokens += int(getattr(um_fb, "thoughts_token_count", 0) or 0)
            fb_text = (getattr(fallback_resp, "text", None) or "").strip()
            if fb_text:
                full_text_parts.append(fb_text)
                yield _sse("delta", {"text": fb_text})

        final_content = (
            "".join(full_text_parts).strip()
            or ("Анализ не сформирован." if effective_lang == "ru" else "No analysis generated.")
        )
        yield _sse(
            "done",
            {
                "content": final_content,
                "tool_calls": recorded_tools,
                "usage": {
                    "api_calls": api_calls,
                    "input_tokens": total_in_tokens,
                    "output_tokens": total_out_tokens,
                    "thoughts_tokens": total_thoughts_tokens,
                },
            },
        )
    except Exception as exc:
        logger.exception("Gemini streaming error: %s", exc)
        yield _sse("error", {"message": f"Gemini API error: {exc}"})
    finally:
        try:
            aio_client = getattr(client, "aio", None)
            aclose_fn = getattr(aio_client, "aclose", None)
            if callable(aclose_fn):
                await aclose_fn()
        except Exception:
            pass
        try:
            close_fn = getattr(client, "close", None)
            if callable(close_fn):
                close_fn()
        except Exception:
            pass


async def test_gemini_connection(
    api_key: Optional[str] = None,
    model: Optional[str] = None,
) -> dict[str, Any]:
    """Validate a Gemini API key + model with a minimal non-tool request."""
    ai_cfg = load_ai_settings()
    effective_key = (api_key or "").strip() or ai_cfg["api_key"]
    try:
        effective_model = (
            sanitize_model_name(model) if (model is not None and model.strip()) else ai_cfg["model"]
        )
    except ValueError as exc:
        return {"ok": False, "model": model or ai_cfg["model"], "error": str(exc)}

    if not effective_key:
        return {"ok": False, "model": effective_model, "error": "Gemini API key is not configured."}

    from google import genai
    from google.genai import types

    t0 = time.monotonic()
    client = None
    try:
        client = genai.Client(api_key=effective_key)
        resp = await asyncio.wait_for(
            client.aio.models.generate_content(
                model=effective_model,
                contents="Reply with OK.",
                config=types.GenerateContentConfig(max_output_tokens=16, temperature=0.0),
            ),
            timeout=20.0,
        )
        latency_ms = int((time.monotonic() - t0) * 1000)
        return {
            "ok": True,
            "model": effective_model,
            "latency_ms": latency_ms,
            "reply": (resp.text or "OK").strip(),
        }
    except Exception as exc:
        logger.warning("Gemini connection test failed for model=%s: %s", effective_model, exc)
        return {"ok": False, "model": effective_model, "error": str(exc)}
    finally:
        if client is not None:
            try:
                aio_c = getattr(client, "aio", None)
                if callable(getattr(aio_c, "aclose", None)):
                    await aio_c.aclose()
            except Exception:
                pass
            try:
                if callable(getattr(client, "close", None)):
                    client.close()
            except Exception:
                pass


_NON_CHAT_MODEL_TOKENS = (
    "image",
    "tts",
    "audio",
    "live",
    "embedding",
    "robotics",
    "computer-use",
    "deep-research",
    "veo",
    "imagen",
    "lyria",
    "nano-banana",
    "banana",
    "vision",
)
_GEM_VER_RE = re.compile(r"^gemini-(\d+)(?:\.(\d+))?")
_DATED_MODEL_RE = re.compile(r"(?:-\d{4}-\d{2}-\d{2}|-\d{2}-\d{2}|-exp-|-00\d)$")


def _model_major_version(model_id: str) -> int:
    m = _GEM_VER_RE.match(model_id)
    return int(m.group(1)) if m else 0


def _model_variant_family(model_id: str) -> tuple[int, str]:
    major = _model_major_version(model_id)
    rest = re.sub(r"^gemini-\d+(?:\.\d+)?-?", "", model_id)
    rest = re.sub(r"-(?:preview|latest)$", "", rest)
    return (major, rest or "base")


def _model_sort_key(model_id: str) -> tuple[int, int, int, int, int, int, str]:
    m = _GEM_VER_RE.match(model_id)
    major = int(m.group(1)) if m else 0
    minor = int(m.group(2)) if (m and m.group(2)) else 0
    if "pro" in model_id:
        tier_rank = 0
    elif "lite" in model_id:
        tier_rank = 2
    else:
        tier_rank = 1
    is_dated = 1 if _DATED_MODEL_RE.search(model_id) else 0
    is_preview = 1 if "preview" in model_id else 0
    return (-major, -minor, tier_rank, is_dated, is_preview, len(model_id), model_id)


def _compute_default_enabled(sorted_models: list[dict[str, str]]) -> list[str]:
    versioned = [item for item in sorted_models if _model_major_version(item["id"]) > 0]
    if not versioned:
        return [item["id"] for item in sorted_models[:6]]
    max_major = max(_model_major_version(item["id"]) for item in versioned)
    recent = [item for item in versioned if _model_major_version(item["id"]) >= max_major - 1]
    enabled: list[str] = []
    seen_families: set[tuple[int, str]] = set()
    for item in recent:
        fam = _model_variant_family(item["id"])
        if fam in seen_families:
            continue
        seen_families.add(fam)
        enabled.append(item["id"])
    return enabled


_MODELS_CACHE_TTL_SEC = 6 * 3600
_MODELS_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}


async def list_live_gemini_models(
    api_key: Optional[str] = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Fetch all Gemini chat models via the user's API key (6h in-memory TTL cache)."""
    ai_cfg = load_ai_settings()
    effective_key = (api_key or "").strip() or ai_cfg["api_key"]
    fallback_ids = [m["id"] for m in AVAILABLE_MODELS]
    if not effective_key:
        return {"source": "fallback", "models": AVAILABLE_MODELS, "default_enabled": fallback_ids}

    cache_key = hashlib.sha256(effective_key.encode("utf-8")).hexdigest()[:16]
    if not force_refresh and cache_key in _MODELS_CACHE:
        cached_at, cached_payload = _MODELS_CACHE[cache_key]
        if time.monotonic() - cached_at < _MODELS_CACHE_TTL_SEC:
            return cached_payload

    from google import genai

    client = None
    try:
        client = genai.Client(api_key=effective_key)

        async def _collect() -> list[dict[str, str]]:
            pager = await client.aio.models.list()
            found: list[dict[str, str]] = []
            seen: set[str] = set()
            async for m in pager:
                raw_name = getattr(m, "name", "") or ""
                model_id = raw_name.removeprefix("models/").strip()
                if not model_id or not model_id.startswith("gemini-") or model_id in seen:
                    continue
                low = model_id.lower()
                if any(tok in low for tok in _NON_CHAT_MODEL_TOKENS):
                    continue
                actions = getattr(m, "supported_actions", None) or []
                if actions and "generateContent" not in actions:
                    continue
                seen.add(model_id)
                tier = "pro" if "pro" in low else ("lite" if "lite" in low else "flash")
                label = (getattr(m, "display_name", None) or model_id).strip()
                found.append({"id": model_id, "label": label, "tier": tier})
            return found

        collected = await asyncio.wait_for(_collect(), timeout=15.0)
        if not collected:
            return {"source": "fallback", "models": AVAILABLE_MODELS, "default_enabled": fallback_ids}

        collected.sort(key=lambda item: _model_sort_key(item["id"]))
        default_enabled = _compute_default_enabled(collected)
        result = {"source": "live", "models": collected, "default_enabled": default_enabled}
        _MODELS_CACHE[cache_key] = (time.monotonic(), result)
        return result
    except Exception as exc:
        logger.warning("Failed to list live Gemini models: %s", exc)
        return {
            "source": "fallback",
            "models": AVAILABLE_MODELS,
            "default_enabled": fallback_ids,
            "error": str(exc),
        }
    finally:
        if client is not None:
            try:
                aio_c = getattr(client, "aio", None)
                if callable(getattr(aio_c, "aclose", None)):
                    await aio_c.aclose()
            except Exception:
                pass
            try:
                if callable(getattr(client, "close", None)):
                    client.close()
            except Exception:
                pass
