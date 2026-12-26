"""API router for Daily Journal entries, editable tag catalog, and encrypted backup/restore."""

from __future__ import annotations

from datetime import date
from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.journal.crypto import decrypt_journal_bundle, encrypt_journal_bundle
from app.journal.store import (
    add_category,
    add_tag,
    delete_category,
    delete_entry,
    delete_tag,
    export_journal_bundle,
    get_journal_state,
    import_journal_bundle,
    reset_default_tags,
    update_category,
    update_tag,
    upsert_entry,
)

router = APIRouter(prefix="/api/journal", tags=["journal"])


class UpsertEntryRequest(BaseModel):
    tags: list[str] = Field(default_factory=list)
    note: str = ""
    share_with_ai: bool = True


class CreateTagRequest(BaseModel):
    label_en: str = ""
    label_ru: str = ""
    category: str = "lifestyle"
    sentiment: str = "neutral"
    private: bool = False


class UpdateTagRequest(BaseModel):
    label_en: Optional[str] = None
    label_ru: Optional[str] = None
    category: Optional[str] = None
    sentiment: Optional[str] = None
    private: Optional[bool] = None


class CreateCategoryRequest(BaseModel):
    name_en: str = ""
    name_ru: str = ""


class UpdateCategoryRequest(BaseModel):
    name_en: Optional[str] = None
    name_ru: Optional[str] = None


class ExportJournalRequest(BaseModel):
    password: Optional[str] = None


class ImportJournalRequest(BaseModel):
    payload: dict[str, Any]
    password: Optional[str] = None
    mode: Literal["merge", "replace"] = "merge"


@router.get("")
def read_journal() -> dict[str, Any]:
    return get_journal_state()


@router.put("/entries/{day}")
def save_journal_entry(day: str, body: UpsertEntryRequest) -> dict[str, Any]:
    try:
        return upsert_entry(
            day=day,
            tags=body.tags,
            note=body.note,
            share_with_ai=body.share_with_ai,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/entries/{day}")
def remove_journal_entry(day: str) -> dict[str, Any]:
    try:
        return delete_entry(day)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/tags")
def create_journal_tag(body: CreateTagRequest) -> dict[str, Any]:
    try:
        tag, tags = add_tag(
            label_en=body.label_en,
            label_ru=body.label_ru,
            category=body.category,
            sentiment=body.sentiment,
            private=body.private,
        )
        return {"tag": tag, "tags": tags}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/tags/{tag_id}")
def edit_journal_tag(tag_id: str, body: UpdateTagRequest) -> dict[str, Any]:
    try:
        tag, tags = update_tag(tag_id, body.model_dump(exclude_unset=True))
        return {"tag": tag, "tags": tags}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/tags/{tag_id}")
def remove_journal_tag(
    tag_id: str,
    purge_entries: bool = Query(default=False),
) -> dict[str, Any]:
    try:
        return delete_tag(tag_id, purge_entries=purge_entries)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/tags/reset")
def restore_default_journal_tags(replace: bool = Query(default=False)) -> dict[str, Any]:
    categories, tags = reset_default_tags(replace=replace)
    return {"categories": categories, "tags": tags}


@router.post("/categories")
def create_journal_category(body: CreateCategoryRequest) -> dict[str, Any]:
    try:
        cat, cats = add_category(name_en=body.name_en, name_ru=body.name_ru)
        return {"category": cat, "categories": cats}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/categories/{cat_id}")
def edit_journal_category(cat_id: str, body: UpdateCategoryRequest) -> dict[str, Any]:
    try:
        cat, cats = update_category(cat_id, name_en=body.name_en, name_ru=body.name_ru)
        return {"category": cat, "categories": cats}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/categories/{cat_id}")
def remove_journal_category(
    cat_id: str,
    target_category_id: Optional[str] = Query(default=None),
    new_name_en: Optional[str] = Query(default=None),
    new_name_ru: Optional[str] = Query(default=None),
) -> dict[str, Any]:
    try:
        return delete_category(
            cat_id,
            target_category_id=target_category_id,
            new_name_en=new_name_en,
            new_name_ru=new_name_ru,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/export")
def export_journal(body: Optional[ExportJournalRequest] = None) -> dict[str, Any]:
    bundle = export_journal_bundle()
    today_str = date.today().isoformat()
    password = (body.password or "").strip() if body else ""

    if password:
        try:
            encrypted = encrypt_journal_bundle(bundle, password)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {
            "encrypted": True,
            "filename": f"corbase-journal-{today_str}.corbase-journal",
            "payload": encrypted,
        }

    return {
        "encrypted": False,
        "filename": f"corbase-journal-{today_str}.json",
        "payload": bundle,
    }


@router.post("/import")
def import_journal(body: ImportJournalRequest) -> dict[str, Any]:
    payload = body.payload
    if payload.get("format") in ("corbase-journal", "hmjournal"):
        password = (body.password or "").strip()
        if not password:
            raise HTTPException(status_code=400, detail="Password is required for encrypted backup.")
        try:
            bundle = decrypt_journal_bundle(payload, password)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    else:
        bundle = payload

    try:
        state = import_journal_bundle(bundle, mode=body.mode)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {"imported": True, "state": state}
