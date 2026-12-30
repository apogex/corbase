"""Native Ollama streaming adapter (/api/chat, /api/tags, /api/show, /api/pull).

Uses the native Ollama API instead of /v1/chat/completions because Ollama's OpenAI
compatibility endpoint ignores `options.num_ctx` and stays locked at 4096 tokens,
causing silent truncation of Corbase prompts/tools and severe numeric hallucinations.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import re
import time
from typing import Any, AsyncGenerator, Optional

from app.ai.config import load_ai_settings, sanitize_model_name
from app.ai.hardware import detect_local_llm_hardware
from app.ai.prompt import (
    LOCAL_CORE_TOOL_NAMES,
    ThinkStreamFilter,
    _build_system_prompt,
    _resolve_reply_language,
    _sse,
    append_medical_disclaimer_if_needed,
    build_diagnosis_refusal,
    build_openai_tool_schemas,
    is_diagnosis_request,
    is_plan_intent,
)
from app.ai.providers.common import (
    DisconnectFn,
    _prepare_tool_result,
    _truncate_tool_payload,
    borrow_safe_async_client,
    normalize_history,
    resolve_model_override,
    timeout_kwargs,
)
from app.ai.tools import TOOL_REGISTRY, build_compact_snapshot
from app.ai.url_guard import (
    classify_endpoint_privacy,
    create_safe_async_client,
    is_loopback_url,
    normalize_ollama_base_url,
    validate_provider_url_async,
)

logger = logging.getLogger(__name__)

OLLAMA_GPU_STREAM_TIMEOUT_SEC = 300.0
OLLAMA_CPU_STREAM_TIMEOUT_SEC = 600.0
MAX_OLLAMA_TOOL_CALLS_PER_ROUND = 6
_LOCAL_ALLOWED_TOOL_NAMES: frozenset[str] = frozenset(LOCAL_CORE_TOOL_NAMES)

_MODEL_SIZE_RE = re.compile(
    r"(?:^|[:\-_/])(\d+(?:\.\d+)?)(b|m)(?=$|[:\-_/])",
    re.IGNORECASE,
)
_COMPACT_NAME_FALLBACK_RE = re.compile(
    r"(?:^|[:\-_/])(?:mini|tiny|small)(?=$|[:\-_/])|\b(?:mini|tiny|small)\b",
    re.IGNORECASE,
)


def _is_compact_ollama_model(model_name: str) -> bool:
    cleaned = (model_name or "").strip()
    if not cleaned:
        return False
    matches = list(_MODEL_SIZE_RE.finditer(cleaned))
    if matches:
        num_str, unit = matches[-1].groups()
        size_b = float(num_str) / (1000.0 if unit.lower() == "m" else 1.0)
        return size_b <= 4.5
    return bool(_COMPACT_NAME_FALLBACK_RE.search(cleaned))


def _resolve_ollama_stream_timeout(hw: dict[str, Any], base_url: str) -> float:
    """Use a generous read timeout on CPU-only hardware or LAN servers so long prefills are not aborted prematurely."""
    if not hw.get("gpu_accelerated", False) or not is_loopback_url(base_url):
        return OLLAMA_CPU_STREAM_TIMEOUT_SEC
    return OLLAMA_GPU_STREAM_TIMEOUT_SEC


def _resolve_ollama_tool_budget(
    hw: dict[str, Any],
    model_name: str,
    num_ctx: int,
    base_url: str = "http://127.0.0.1:11434",
) -> tuple[int, int, int]:
    """Return (round_budget_chars, per_call_cap_chars, max_rounds) tuned to hardware and model size."""
    if is_loopback_url(base_url) and not hw.get("gpu_accelerated", False):
        # Local CPU-only: 1 tool round + 1 final synthesis, ~800-950 tokens max tool payload per round.
        return 3200, 2400, 2
    if num_ctx <= 8192 or _is_compact_ollama_model(model_name):
        return 6000, 3000, 3
    return 9000, 3500, 3


def _allocate_round_budgets(
    lengths: list[int],
    *,
    round_budget: int,
    per_call_cap: int,
) -> list[int]:
    """Water-filling budget allocation so small tool responses stay intact and unused space flows to larger ones."""
    n = len(lengths)
    if n == 0:
        return []
    capped_needs = [min(max(0, ln), max(0, per_call_cap)) for ln in lengths]
    if sum(capped_needs) <= round_budget:
        return capped_needs

    alloc = [0] * n
    remaining_indices = [i for i in range(n) if capped_needs[i] > 0]
    remaining_budget = max(0, round_budget)
    while remaining_indices and remaining_budget > 0:
        share = remaining_budget // len(remaining_indices)
        if share == 0:
            for idx in remaining_indices:
                if remaining_budget <= 0:
                    break
                if alloc[idx] < capped_needs[idx]:
                    alloc[idx] += 1
                    remaining_budget -= 1
            break
        progressed = False
        next_remaining: list[int] = []
        for idx in remaining_indices:
            need = capped_needs[idx] - alloc[idx]
            if need <= share:
                alloc[idx] += need
                remaining_budget -= need
                progressed = True
            else:
                next_remaining.append(idx)
        if not progressed:
            base = remaining_budget // len(next_remaining)
            extra = remaining_budget % len(next_remaining)
            for pos, idx in enumerate(next_remaining):
                alloc[idx] += base + (1 if pos < extra else 0)
            break
        remaining_indices = next_remaining
    return alloc


def _serialize_and_budget_tool_results(
    items: list[tuple[str, Any]],
    *,
    round_budget: int,
    per_call_cap: int,
) -> list[str]:
    raw_payloads = [
        json.dumps(
            _prepare_tool_result(name, result),
            default=str,
            ensure_ascii=False,
            separators=(",", ":"),
        )
        for name, result in items
    ]
    budgets = _allocate_round_budgets(
        [len(p) for p in raw_payloads],
        round_budget=round_budget,
        per_call_cap=per_call_cap,
    )
    return [_truncate_tool_payload(raw, lim) for raw, lim in zip(raw_payloads, budgets)]


async def _resolve_ollama_url_and_ctx_async(
    ai_cfg: dict[str, Any],
    base_url_override: Optional[str] = None,
    allow_lan_override: Optional[bool] = None,
    *,
    resolve_ctx: bool = True,
) -> tuple[str, int, bool, Optional[dict[str, Any]]]:
    raw_url = (base_url_override or "").strip() or ai_cfg.get("base_url") or "http://127.0.0.1:11434"
    allow_lan = bool(allow_lan_override) if allow_lan_override is not None else bool(ai_cfg.get("allow_lan", False))
    norm_url = normalize_ollama_base_url(raw_url)
    validated = await validate_provider_url_async(
        norm_url, provider_id="ollama", allow_lan=allow_lan, resolve_dns=True
    )
    if not resolve_ctx:
        return validated, 0, allow_lan, None
    hw: Optional[dict[str, Any]] = None
    num_ctx = ai_cfg.get("num_ctx")
    if isinstance(num_ctx, int) and num_ctx >= 2048:
        eff_ctx = num_ctx
    else:
        hw = await asyncio.to_thread(detect_local_llm_hardware)
        eff_ctx = int(hw["recommended_num_ctx"])
    return validated, eff_ctx, allow_lan, hw


async def _fetch_ollama_model_is_cloud(
    client: Any,
    base_url: str,
    model_id: str,
    *,
    fail_closed: bool = False,
) -> bool:
    if (model_id or "").strip().lower().endswith(":cloud"):
        return True
    try:
        r = await client.post(f"{base_url}/api/show", json={"name": model_id}, **timeout_kwargs(client, 4.0))
        if r.status_code == 200:
            data = r.json()
            if data.get("remote_host") or data.get("remote_model"):
                return True
            return False
        logger.warning(
            "Ollama /api/show returned HTTP %s for model=%s (fail_closed=%s)",
            r.status_code,
            model_id,
            fail_closed,
        )
        return fail_closed
    except Exception as exc:
        logger.warning(
            "Ollama /api/show probe failed for model=%s (fail_closed=%s): %s",
            model_id,
            fail_closed,
            exc,
        )
        return fail_closed


async def stream_ollama_reply(
    user_message: str,
    history: list[dict[str, str]],
    context: Optional[dict[str, Any]] = None,
    lang: str = "en",
    model_override: Optional[str] = None,
    is_disconnected: DisconnectFn = None,
) -> AsyncGenerator[str, None]:
    ai_cfg = load_ai_settings("ollama")
    response_style = ai_cfg.get("response_style", "concise")
    try:
        model_name = resolve_model_override(ai_cfg["model"] or "qwen2.5:7b", model_override)
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    try:
        base_url, num_ctx, allow_lan, hw = await _resolve_ollama_url_and_ctx_async(ai_cfg)
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    local_only_lock = bool(ai_cfg.get("local_only_lock"))
    # Fail-closed check for local_only_lock against :cloud models or non-loopback Ollama endpoints
    if local_only_lock:
        p_mode = classify_endpoint_privacy("ollama", base_url, model_id=model_name)
        if p_mode != "local":
            yield _sse(
                "error",
                {
                    "message": (
                        "Режим «Только локально» заблокировал этот запрос, так как модель или адрес могут отправлять данные в облако."
                        if lang == "ru"
                        else "Local-only lock blocked this request because the model or server may send data to the cloud."
                    )
                },
            )
            return

    effective_lang = _resolve_reply_language(user_message, history, lang)
    if is_diagnosis_request(user_message):
        refusal = build_diagnosis_refusal(effective_lang)
        yield _sse("delta", {"text": refusal})
        yield _sse("done", {"content": refusal, "tool_calls": []})
        return

    yield _sse("status", {"phase": "loading_model", "model": model_name, "num_ctx": num_ctx})

    snapshot_text = await asyncio.to_thread(
        build_compact_snapshot, context, compact_for_local=True, lang=effective_lang
    )
    snapshot_block = f"\n\n[Live Telemetry Snapshot]\n{snapshot_text}" if snapshot_text else ""

    sys_prompt = _build_system_prompt(
        effective_lang,
        response_style=response_style,
        include_plan_schema=is_plan_intent(user_message),
        compact_for_local=True,
    )

    messages: list[dict[str, Any]] = [{"role": "system", "content": sys_prompt}]
    messages.extend(normalize_history(history, max_items=4, max_chars=900, assistant_role="assistant"))
    messages.append({"role": "user", "content": user_message + snapshot_block})

    if hw is None:
        hw = await asyncio.to_thread(detect_local_llm_hardware)
    stream_timeout = _resolve_ollama_stream_timeout(hw, base_url)
    round_tool_budget, per_tool_cap, max_rounds = _resolve_ollama_tool_budget(
        hw, model_name, num_ctx, base_url=base_url
    )

    tools_payload: Optional[list[dict[str, Any]]] = build_openai_tool_schemas(local_compact=True)
    endpoint = f"{base_url}/api/chat"

    recorded_tools: list[dict[str, Any]] = []
    full_text_parts: list[str] = []
    api_calls = 0
    total_in_tokens = 0
    total_out_tokens = 0
    tool_fallback = False
    ctx_warning = False
    aborted = False

    try:
        async with borrow_safe_async_client(
            create_safe_async_client, timeout=stream_timeout, allow_lan=allow_lan
        ) as client:
            if local_only_lock:
                is_cloud = await _fetch_ollama_model_is_cloud(
                    client, base_url, model_name, fail_closed=True
                )
                if is_cloud:
                    yield _sse(
                        "error",
                        {
                            "message": (
                                "Режим «Только локально» заблокировал запрос: модель использует облачный хост или её локальный статус не удалось подтвердить."
                                if lang == "ru"
                                else "Local-only lock blocked this request: the model uses a remote host or its local-only status could not be verified."
                            )
                        },
                    )
                    return

            # Cap local models at max_rounds (1 tool round + synthesis on CPU-only; 2 tool rounds + synthesis on GPU).
            # Never send keep_alive=0 on abort.
            for round_idx in range(max_rounds):
                if is_disconnected and await is_disconnected():
                    aborted = True
                    break
                active_tools = None if round_idx == max_rounds - 1 else tools_payload
                body: dict[str, Any] = {
                    "model": model_name,
                    "messages": messages,
                    "stream": True,
                    "options": {
                        "num_ctx": num_ctx,
                        "temperature": 0.2,
                    },
                }
                if active_tools is not None:
                    body["tools"] = active_tools

                api_calls += 1
                think_filter = ThinkStreamFilter()
                round_text_parts: list[str] = []
                round_tool_calls: list[dict[str, Any]] = []
                retry_without_tools = False
                emitted_generating = False

                async with client.stream(
                    "POST",
                    endpoint,
                    json=body,
                    **timeout_kwargs(client, stream_timeout, connect=10.0, write=30.0, pool=30.0),
                ) as resp:
                    if 300 <= resp.status_code < 400:
                        yield _sse("error", {"message": f"Redirect blocked for security (HTTP {resp.status_code})."})
                        return
                    if resp.status_code >= 400:
                        raw_err = (await resp.aread()).decode("utf-8", errors="replace")
                        low = raw_err.lower()
                        if active_tools is not None and ("does not support tools" in low or "tool" in low and resp.status_code == 400):
                            retry_without_tools = True
                        elif resp.status_code == 404:
                            msg = (
                                f"Модель `{model_name}` не установлена в Ollama. Нажмите «Установить модель» в настройках ИИ."
                                if lang == "ru"
                                else f"Model `{model_name}` is not installed in Ollama. Install it in AI settings."
                            )
                            yield _sse("error", {"message": msg})
                            return
                        else:
                            yield _sse("error", {"message": f"Ollama HTTP {resp.status_code}: {raw_err[:300]}"})
                            return
                    else:
                        async with contextlib.aclosing(resp.aiter_lines()) as lines:
                            async for line in lines:
                                if is_disconnected and await is_disconnected():
                                    aborted = True
                                    break
                                if not line.strip():
                                    continue
                                try:
                                    chunk = json.loads(line)
                                except json.JSONDecodeError:
                                    continue
                                if chunk.get("error"):
                                    yield _sse("error", {"message": f"Ollama error: {chunk['error']}"})
                                    return
                                msg_obj = chunk.get("message") or {}
                                txt = msg_obj.get("content") or ""
                                if txt:
                                    if not emitted_generating:
                                        emitted_generating = True
                                        yield _sse("status", {"phase": "generating"})
                                    round_text_parts.append(txt)
                                    vis = think_filter.feed(txt)
                                    if vis:
                                        full_text_parts.append(vis)
                                        yield _sse("delta", {"text": vis})
                                tcs = msg_obj.get("tool_calls") or []
                                if tcs and len(round_tool_calls) < MAX_OLLAMA_TOOL_CALLS_PER_ROUND:
                                    remaining_slots = MAX_OLLAMA_TOOL_CALLS_PER_ROUND - len(round_tool_calls)
                                    round_tool_calls.extend(tcs[:remaining_slots])
                                if chunk.get("done"):
                                    p_cnt = int(chunk.get("prompt_eval_count") or 0)
                                    e_cnt = int(chunk.get("eval_count") or 0)
                                    total_in_tokens += p_cnt
                                    total_out_tokens += e_cnt
                                    if p_cnt >= int(num_ctx * 0.85):
                                        ctx_warning = True
                                    break

                if aborted:
                    return

                flushed = think_filter.flush()
                if flushed:
                    full_text_parts.append(flushed)
                    yield _sse("delta", {"text": flushed})

                if retry_without_tools:
                    tools_payload = None
                    tool_fallback = True
                    yield _sse("status", {"phase": "tool_fallback"})
                    continue

                if not round_tool_calls or round_idx == max_rounds - 1:
                    break

                messages.append(
                    {
                        "role": "assistant",
                        "content": "".join(round_text_parts),
                        "tool_calls": round_tool_calls,
                    }
                )
                round_results: list[tuple[str, Any]] = []
                seen_round_calls: set[tuple[str, str]] = set()
                for tc in round_tool_calls[:MAX_OLLAMA_TOOL_CALLS_PER_ROUND]:
                    if is_disconnected and await is_disconnected():
                        return
                    fn_info = tc.get("function") if isinstance(tc, dict) else None
                    if not isinstance(fn_info, dict):
                        fn_info = {}
                    name = str(fn_info.get("name") or "")
                    raw_args = fn_info.get("arguments")
                    if isinstance(raw_args, str):
                        try:
                            parsed = json.loads(raw_args)
                        except json.JSONDecodeError:
                            parsed = {}
                        args = parsed if isinstance(parsed, dict) else {}
                    elif isinstance(raw_args, dict):
                        args = raw_args
                    else:
                        args = {}
                    call_sig = (
                        name,
                        json.dumps(args, sort_keys=True, default=str, separators=(",", ":")),
                    )
                    if call_sig in seen_round_calls:
                        round_results.append((name, {"duplicate_of_previous_call": True}))
                        continue
                    seen_round_calls.add(call_sig)
                    yield _sse("tool", {"name": name, "args": args, "status": "running"})
                    fn = TOOL_REGISTRY.get(name) if name in _LOCAL_ALLOWED_TOOL_NAMES else None
                    if fn is None:
                        result: Any = {"error": f"Tool '{name}' is not available in local mode."}
                    else:
                        call_kwargs = dict(args)
                        if name == "get_journal_entries":
                            call_kwargs["compact_for_local"] = True
                            call_kwargs["lang"] = effective_lang
                        elif name == "get_period_report":
                            call_kwargs["lang"] = effective_lang
                        try:
                            result = await asyncio.to_thread(fn, **call_kwargs)
                        except Exception as exc:
                            result = {"error": str(exc)}
                    recorded_tools.append({"name": name, "args": args})
                    yield _sse("tool", {"name": name, "args": args, "status": "done"})
                    round_results.append((name, result))

                for payload_str in _serialize_and_budget_tool_results(
                    round_results,
                    round_budget=round_tool_budget,
                    per_call_cap=per_tool_cap,
                ):
                    messages.append({"role": "tool", "content": payload_str})

        if aborted:
            return

        raw_final = "".join(full_text_parts).strip()
        final_content = append_medical_disclaimer_if_needed(
            raw_final, effective_lang, user_message=user_message
        )
        if final_content != raw_final and final_content.startswith(raw_final):
            extra = final_content[len(raw_final) :]
            if extra:
                yield _sse("delta", {"text": extra})

        if not final_content:
            final_content = "Анализ не сформирован." if effective_lang == "ru" else "No analysis generated."

        yield _sse(
            "done",
            {
                "content": final_content,
                "tool_calls": recorded_tools,
                "tool_fallback": tool_fallback,
                "context_warning": ctx_warning,
                "usage": {
                    "api_calls": api_calls,
                    "input_tokens": total_in_tokens,
                    "output_tokens": total_out_tokens,
                },
            },
        )
    except Exception as exc:
        err_name = type(exc).__name__
        if "ConnectTimeout" in err_name:
            yield _sse(
                "error",
                {
                    "message": (
                        "Не удалось подключиться к серверу Ollama (превышено время подключения). Убедитесь, что Ollama запущена."
                        if lang == "ru"
                        else "Timed out connecting to the Ollama server. Make sure Ollama is running."
                    )
                },
            )
            return
        if "WriteTimeout" in err_name or "PoolTimeout" in err_name:
            yield _sse(
                "error",
                {
                    "message": (
                        "Превышено время отправки запроса на сервер Ollama (30 с). Попробуйте повторить запрос."
                        if lang == "ru"
                        else "Timed out sending the request to the Ollama server (30s). Please try again."
                    )
                },
            )
            return
        if "Timeout" in err_name or isinstance(exc, (TimeoutError, asyncio.TimeoutError)):
            timeout_sec = int(stream_timeout)
            is_cpu = is_loopback_url(base_url) and not hw.get("gpu_accelerated", False)
            if lang == "ru":
                hint = (
                    "На CPU обработка большого контекста занимает больше времени: попробуйте уточнить запрос или выбрать компактную модель."
                    if is_cpu
                    else "Попробуйте уточнить запрос, уменьшить контекст или выбрать более быструю модель."
                )
                msg = f"Превышено время ожидания ответа от Ollama ({timeout_sec} с). {hint}"
            else:
                hint = (
                    "On CPU-only hardware, large contexts take longer to process; try a narrower question or a smaller model."
                    if is_cpu
                    else "Try a narrower question, a smaller context window, or a faster model."
                )
                msg = f"Timed out waiting for a response from Ollama ({timeout_sec}s). {hint}"
            yield _sse("error", {"message": msg})
            return
        if "ConnectError" in err_name or "ConnectionRefused" in str(exc):
            yield _sse(
                "error",
                {
                    "message": (
                        "Не удалось подключиться к локальному серверу Ollama. Убедитесь, что приложение Ollama запущено."
                        if lang == "ru"
                        else "Could not reach the local Ollama server. Make sure Ollama is running."
                    )
                },
            )
            return
        logger.exception("Ollama streaming error: %s", exc)
        yield _sse("error", {"message": f"Ollama error: {exc}"})


async def list_ollama_models(
    *,
    base_url: Optional[str] = None,
    allow_lan: Optional[bool] = None,
) -> dict[str, Any]:
    ai_cfg = load_ai_settings("ollama")
    try:
        eff_url, _, eff_allow_lan, _ = await _resolve_ollama_url_and_ctx_async(
            ai_cfg, base_url, allow_lan, resolve_ctx=False
        )
    except ValueError as exc:
        return {"source": "fallback", "reachable": False, "models": [], "default_enabled": [], "error": str(exc)}

    try:
        async with borrow_safe_async_client(
            create_safe_async_client, timeout=6.0, allow_lan=eff_allow_lan
        ) as client:
            resp = await client.get(f"{eff_url}/api/tags", **timeout_kwargs(client, 6.0))
            if resp.status_code != 200:
                return {"source": "fallback", "reachable": False, "models": [], "default_enabled": [], "error": f"HTTP {resp.status_code}"}
            raw_models = resp.json().get("models") or []
            parsed_items: list[tuple[str, int]] = []
            for item in raw_models:
                mid = str(item.get("name") or "").strip()
                if not mid:
                    continue
                parsed_items.append((mid, int(item.get("size") or 0)))

            sem = asyncio.Semaphore(4)

            async def _probe(mid: str) -> bool:
                async with sem:
                    return await _fetch_ollama_model_is_cloud(client, eff_url, mid)

            cloud_flags = await asyncio.gather(*(_probe(mid) for mid, _ in parsed_items))
            models: list[dict[str, Any]] = []
            for (mid, size_bytes), is_cloud in zip(parsed_items, cloud_flags):
                tier = "cloud" if is_cloud else ("fast" if size_bytes and size_bytes < 3_000_000_000 else "balanced")
                models.append(
                    {
                        "id": mid,
                        "label": mid,
                        "tier": tier,
                        "size_mb": round(size_bytes / (1024 * 1024)) if size_bytes else None,
                        "is_cloud": is_cloud,
                    }
                )
            return {
                "source": "live",
                "reachable": True,
                "models": models,
                "default_enabled": [m["id"] for m in models[:4]],
            }
    except Exception as exc:
        return {"source": "fallback", "reachable": False, "models": [], "default_enabled": [], "error": str(exc)}


async def test_ollama_connection(
    *,
    base_url: Optional[str] = None,
    model: Optional[str] = None,
    allow_lan: Optional[bool] = None,
) -> dict[str, Any]:
    ai_cfg = load_ai_settings("ollama")
    eff_model = (model or "").strip() or ai_cfg["model"]
    t0 = time.monotonic()
    listing = await list_ollama_models(base_url=base_url, allow_lan=allow_lan)
    latency_ms = int((time.monotonic() - t0) * 1000)

    if not listing.get("reachable"):
        return {
            "ok": False,
            "reachable": False,
            "error_kind": "unreachable",
            "model": eff_model,
            "models_count": 0,
            "error": listing.get("error") or "Ollama server is not reachable.",
        }

    models = listing.get("models") or []
    if not models:
        return {
            "ok": False,
            "reachable": True,
            "error_kind": "no_models",
            "model": eff_model,
            "models_count": 0,
            "latency_ms": latency_ms,
            "error": "Ollama is running, but no models are installed yet.",
        }

    installed_ids = {m["id"] for m in models}
    if eff_model and eff_model not in installed_ids:
        return {
            "ok": False,
            "reachable": True,
            "error_kind": "model_missing",
            "model": eff_model,
            "models_count": len(models),
            "latency_ms": latency_ms,
            "error": f"Model '{eff_model}' is not installed yet.",
        }

    return {
        "ok": True,
        "reachable": True,
        "model": eff_model or models[0]["id"],
        "models_count": len(models),
        "latency_ms": latency_ms,
        "reply": f"{len(models)} {'model' if len(models) == 1 else 'models'} detected",
    }


async def stream_ollama_pull(
    model: str,
    *,
    base_url: Optional[str] = None,
    allow_lan: Optional[bool] = None,
    is_disconnected: DisconnectFn = None,
) -> AsyncGenerator[str, None]:
    """Stream Ollama POST /api/pull NDJSON progress into Corbase SSE events."""
    try:
        clean_model = sanitize_model_name(model)
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    ai_cfg = load_ai_settings("ollama")
    try:
        eff_url, _, eff_allow_lan, _ = await _resolve_ollama_url_and_ctx_async(
            ai_cfg, base_url, allow_lan, resolve_ctx=False
        )
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    try:
        async with borrow_safe_async_client(
            create_safe_async_client, timeout=1800.0, allow_lan=eff_allow_lan
        ) as client:
            async with client.stream(
                "POST",
                f"{eff_url}/api/pull",
                json={"name": clean_model, "stream": True},
                **timeout_kwargs(client, 1800.0),
            ) as resp:
                if 300 <= resp.status_code < 400:
                    yield _sse(
                        "error",
                        {"message": f"Ollama pull refused redirect (HTTP {resp.status_code})."},
                    )
                    return
                if resp.status_code >= 400:
                    raw = (await resp.aread()).decode("utf-8", errors="replace")
                    yield _sse("error", {"message": f"Ollama pull failed (HTTP {resp.status_code}): {raw[:240]}"})
                    return
                async with contextlib.aclosing(resp.aiter_lines()) as lines:
                    async for line in lines:
                        if is_disconnected and await is_disconnected():
                            return
                        if not line.strip():
                            continue
                        try:
                            chunk = json.loads(line)
                        except json.JSONDecodeError:
                            continue
                        if chunk.get("error"):
                            yield _sse("error", {"message": str(chunk["error"])})
                            return
                        completed = int(chunk.get("completed") or 0)
                        total = int(chunk.get("total") or 0)
                        pct = round((completed / total) * 100.0, 1) if total > 0 else None
                        yield _sse(
                            "progress",
                            {
                                "status": str(chunk.get("status") or ""),
                                "completed": completed,
                                "total": total,
                                "pct": pct,
                            },
                        )
                        if chunk.get("status") == "success":
                            break
        yield _sse("done", {"model": clean_model})
    except Exception as exc:
        yield _sse("error", {"message": f"Ollama pull error: {exc}"})


async def delete_ollama_models(
    models: list[str],
    *,
    base_url: Optional[str] = None,
    allow_lan: Optional[bool] = None,
) -> dict[str, Any]:
    """Delete selected models from Ollama via DELETE /api/delete and clean up Corbase prefs."""
    from app.ai.config import get_public_ai_settings
    from app.config_store.device import load_device_ai_config, save_device_ai_config
    from app.config_store.preferences import load_ai_preferences, save_ai_preferences

    if not models:
        raise ValueError("Select at least one model to delete.")

    clean_models: list[str] = []
    seen: set[str] = set()
    for raw in models:
        norm = sanitize_model_name(raw)
        if norm not in seen:
            seen.add(norm)
            clean_models.append(norm)

    ai_cfg = load_ai_settings("ollama")
    eff_url, _, eff_allow_lan, _ = await _resolve_ollama_url_and_ctx_async(
        ai_cfg, base_url, allow_lan, resolve_ctx=False
    )

    deleted: list[str] = []
    failed: list[dict[str, str]] = []
    async with borrow_safe_async_client(
        create_safe_async_client, timeout=30.0, allow_lan=eff_allow_lan
    ) as client:
        for mid in clean_models:
            try:
                resp = await client.request(
                    "DELETE",
                    f"{eff_url}/api/delete",
                    json={"name": mid, "model": mid},
                    **timeout_kwargs(client, 30.0),
                )
                if resp.status_code in (200, 204, 404):
                    deleted.append(mid)
                else:
                    body_txt = resp.text.strip()[:200] if getattr(resp, "text", None) else f"HTTP {resp.status_code}"
                    failed.append({"model": mid, "error": body_txt or f"HTTP {resp.status_code}"})
            except Exception as exc:
                failed.append({"model": mid, "error": str(exc)})

    listing = await list_ollama_models(base_url=base_url, allow_lan=allow_lan)
    remaining: list[dict[str, Any]] = listing.get("models") or []
    remaining_ids = [str(m["id"]) for m in remaining if m.get("id")]
    remaining_set = set(remaining_ids)

    prefs = load_ai_preferences(include_quick_prompts=False)
    pm_ollama = (prefs.get("provider_models") or {}).get("ollama") or {}
    cur_enabled = pm_ollama.get("enabled_models") if isinstance(pm_ollama.get("enabled_models"), list) else []
    next_enabled = [m for m in cur_enabled if m in remaining_set]
    cur_model = pm_ollama.get("model") if isinstance(pm_ollama.get("model"), str) else ""
    next_model = cur_model if cur_model in remaining_set else (remaining_ids[0] if remaining_ids else "")

    save_ai_preferences(
        provider_id="ollama",
        provider_model=next_model,
        provider_enabled_models=next_enabled,
    )

    dev_ai = load_device_ai_config()
    if (
        len(remaining_ids) == 0
        and dev_ai.get("active_provider") == "ollama"
        and not dev_ai.get("local_only_lock")
    ):
        for fallback_pid in ("gemini", "openai", "anthropic", "openrouter", "custom"):
            if load_ai_settings(fallback_pid).get("configured"):
                save_device_ai_config(active_provider=fallback_pid)
                break

    return {
        "deleted": deleted,
        "failed": failed,
        "remaining_models": remaining,
        "settings": get_public_ai_settings(),
    }
