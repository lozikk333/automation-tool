import json
import math
import os
import shutil
import time
import asyncio
import requests as _requests
from datetime import datetime, date, time, timedelta
from zoneinfo import ZoneInfo
from typing import List, Optional, Union
from pathlib import Path
from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

from config import CONFIG
from orchestrator.state_manager import JobStatus, Stage, StateManager
from orchestrator.pipeline import schedule_pending_jobs
from publishers.wordpress import WordPressPublisher
from publishers.rss_handler import RSSFeedHandler
from services.pin_template_registry import (
    DEFAULT_TEMPLATE_ID,
    apply_pin_template_style,
    extract_pin_template_style,
    get_pin_template_style,
    list_pin_templates,
    load_pin_template,
    update_pin_template_style,
)
from services.pin_template_preview import generate_template_preview

BASE_DIR = Path(__file__).resolve().parent
APP_TIMEZONE = ZoneInfo("Africa/Casablanca")

app = FastAPI(title="Choco Kitchen — Content Automation", version="1.0.0")
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")
app.mount("/pins", StaticFiles(directory=BASE_DIR / "pins"), name="pins")

state = StateManager(CONFIG["db_path"])
rss   = RSSFeedHandler(CONFIG["wordpress_url"])


def _check_wordpress_upload_auth(row) -> dict:
    base_url = row["base_url"].rstrip("/")
    auth = (row["username"], row["password"])

    user_resp = _requests.get(
        f"{base_url}/wp-json/wp/v2/users/me?context=edit",
        auth=auth,
        timeout=10,
    )
    if user_resp.status_code == 401:
        return {"ok": False, "status": 401, "message": "Invalid WordPress username or application password"}
    if user_resp.status_code == 403:
        return {"ok": False, "status": 403, "message": "WordPress rejected this user for authenticated REST access"}
    if user_resp.status_code != 200:
        return {"ok": False, "status": user_resp.status_code, "message": f"Authenticated user check failed: HTTP {user_resp.status_code}"}

    user_data = user_resp.json()
    capabilities = user_data.get("capabilities") or {}
    if not capabilities.get("upload_files"):
        return {"ok": False, "status": 403, "message": "This WordPress user cannot upload media. Give the user Author/Editor/Admin permission."}

    return {"ok": True, "status": 200, "message": "Connected — authenticated WordPress user can upload media"}


class GenerateRequest(BaseModel):
    keyword:    Optional[Union[str, List[str]]] = None
    keywords:   Optional[List[str]]             = None
    website_id: Optional[int]                   = None
    batch_name: Optional[str]                   = None
    scheduled_time: Optional[str]               = None
    delay_between_jobs_minutes: Optional[float] = None
    distribution_mode: Optional[str]            = None
    max_jobs_per_day: Optional[int]             = None
    schedule_start_date: Optional[str]          = None
    keywords_per_day: Optional[int]             = None
    delay_between_jobs_hours: Optional[int]     = None
    start_time_each_day: Optional[str]          = None
    timezone: Optional[str]                     = None


class WebsiteCreate(BaseModel):
    name:     str
    base_url: str
    username: str
    password: str
    pin_template: Optional[str] = None
    publish_status: Optional[str] = None


class WebsiteUpdate(BaseModel):
    name: Optional[str] = None
    base_url: Optional[str] = None
    username: Optional[str] = None
    password: Optional[str] = None
    pin_template: Optional[str] = None
    publish_status: Optional[str] = None


class PromptUpdate(BaseModel):
    content: str


class SettingsUpdate(BaseModel):
    section: str
    value: object


class ApiKeyUpdate(BaseModel):
    value: str


class JobControlRequest(BaseModel):
    reason: Optional[str] = None


class PinTemplateStyleUpdate(BaseModel):
    template_id: Optional[str] = None
    band_background: Optional[str] = None
    font_color: Optional[str] = None
    band_border_color: Optional[str] = None
    band_border_width: Optional[int] = None
    band_radius: Optional[int] = None
    font_family: Optional[str] = None
    font_size_max: Optional[int] = None
    font_size_min: Optional[int] = None
    max_lines: Optional[int] = None
    max_words: Optional[int] = None
    uppercase: Optional[bool] = None
    stroke_fill: Optional[str] = None
    stroke_width: Optional[int] = None
    shadow_fill: Optional[str] = None
    badge_enabled: Optional[bool] = None
    badge_text: Optional[str] = None
    badge_font_family: Optional[str] = None
    badge_background: Optional[str] = None
    badge_fill: Optional[str] = None
    badge_border_color: Optional[str] = None
    badge_font_size: Optional[int] = None
    badge_width: Optional[int] = None
    badge_height: Optional[int] = None
    badge_radius: Optional[int] = None
    accent_enabled: Optional[bool] = None
    accent_text: Optional[str] = None
    accent_fill: Optional[str] = None
    accent_stroke_fill: Optional[str] = None
    accent_font_size: Optional[int] = None


def _style_payload(body: PinTemplateStyleUpdate) -> dict:
    if hasattr(body, "model_dump"):
        return body.model_dump(exclude_unset=True)
    return body.dict(exclude_unset=True)


def _website_style(row) -> dict:
    try:
        return json.loads(row["pin_template_style"] or "{}")
    except (TypeError, json.JSONDecodeError):
        return {}


def _website_categories(row) -> list[dict]:
    try:
        categories = json.loads(row["categories_json"] or "[]")
    except (TypeError, json.JSONDecodeError):
        return []
    if not isinstance(categories, list):
        return []
    clean = []
    for category in categories:
        if not isinstance(category, dict):
            continue
        try:
            category_id = int(category.get("id"))
        except (TypeError, ValueError):
            continue
        name = str(category.get("name") or "").strip()
        slug = str(category.get("slug") or "").strip()
        if category_id and name and slug:
            clean.append({"id": category_id, "name": name, "slug": slug})
    return clean


def _sync_wordpress_categories(row) -> tuple[list[dict], str]:
    wp = WordPressPublisher(row["base_url"], row["username"], row["password"])
    categories = wp.fetch_categories()
    if not categories:
        raise ValueError("No categories returned from WordPress. Check the site REST API and credentials.")
    synced_at = datetime.now(APP_TIMEZONE).isoformat(timespec="seconds")
    state.conn.execute(
        "UPDATE websites SET categories_json = ?, categories_synced_at = ? WHERE id = ?",
        (json.dumps(categories, ensure_ascii=False), synced_at, row["id"]),
    )
    state.conn.commit()
    return categories, synced_at


def _normalise_casablanca_datetime(value: str | None) -> str | None:
    if not value:
        return None
    raw = value.strip()
    if not raw:
        return None
    parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=APP_TIMEZONE)
    return parsed.astimezone(APP_TIMEZONE).isoformat(timespec="minutes")


def _parse_schedule_date(value: str | None, tz: ZoneInfo) -> date:
    if value:
        raw = value.strip()
        if raw:
            if "T" in raw:
                parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=tz)
                return parsed.astimezone(tz).date()
            return date.fromisoformat(raw[:10])
    return datetime.now(tz).date()


def _parse_schedule_time(value: str | None) -> time:
    raw = (value or "08:00").strip()
    if not raw:
        raw = "08:00"
    parts = raw.split(":")
    hour = int(parts[0])
    minute = int(parts[1]) if len(parts) > 1 else 0
    if hour < 0 or hour > 23 or minute < 0 or minute > 59:
        raise ValueError("start_time_each_day must be a valid HH:MM time")
    return time(hour=hour, minute=minute)


def _build_auto_day_counts(total_keywords: int, max_jobs_per_day: int | None) -> list[int]:
    if total_keywords <= 0:
        return []
    cap = max_jobs_per_day if max_jobs_per_day and max_jobs_per_day > 0 else 10
    cap = max(1, min(total_keywords, int(cap)))
    days = max(1, math.ceil(total_keywords / cap))
    base = total_keywords // days
    extra = total_keywords % days
    return [base + (1 if index < extra else 0) for index in range(days)]


def _build_keyword_schedule(keywords: list[str], body: GenerateRequest | None) -> list[str | None]:
    mode = (body.distribution_mode or "").strip().lower() if body else ""
    if body and mode == "auto":
        tz = ZoneInfo((body.timezone or "Africa/Casablanca").strip() or "Africa/Casablanca")
        start_date = _parse_schedule_date(body.schedule_start_date or body.scheduled_time, tz)
        start_time = _parse_schedule_time(body.start_time_each_day)
        day_counts = _build_auto_day_counts(len(keywords), body.max_jobs_per_day)
        start_dt = datetime.combine(start_date, start_time, tzinfo=tz)
        scheduled_times: list[str] = []
        for day_offset, count in enumerate(day_counts):
            day_start = start_dt + timedelta(days=day_offset)
            for slot in range(count):
                scheduled_times.append((day_start + timedelta(seconds=slot * 10)).isoformat(timespec="seconds"))
        return scheduled_times

    if not body or body.keywords_per_day is None:
        scheduled = _normalise_casablanca_datetime(body.scheduled_time if body else None)
        return [scheduled for _ in keywords]

    if body.keywords_per_day < 1:
        raise ValueError("keywords_per_day must be at least 1")
    if body.delay_between_jobs_hours not in {0, 1, 2, 3}:
        raise ValueError("delay_between_jobs_hours must be 0, 1, 2, or 3")

    tz = ZoneInfo((body.timezone or "Africa/Casablanca").strip() or "Africa/Casablanca")
    start_date = _parse_schedule_date(body.schedule_start_date or body.scheduled_time, tz)
    start_time = _parse_schedule_time(body.start_time_each_day)
    per_day = max(1, int(body.keywords_per_day))
    delay_hours = int(body.delay_between_jobs_hours)
    if delay_hours == 0:
        per_day = max(per_day, len(keywords))
        delay = timedelta(seconds=10)
    else:
        delay = timedelta(hours=delay_hours)

    scheduled_times: list[str] = []
    for index, _keyword in enumerate(keywords):
        day_offset = index // per_day
        slot = index % per_day
        scheduled_dt = datetime.combine(start_date + timedelta(days=day_offset), start_time, tzinfo=tz) + (delay * slot)
        scheduled_times.append(scheduled_dt.isoformat(timespec="seconds"))
    return scheduled_times


TERMINAL_JOB_STATUSES = {
    JobStatus.COMPLETED.value,
    JobStatus.FAILED.value,
    JobStatus.CANCELED.value,
}


def _require_controllable_job(job_id: int, action: str) -> dict:
    job = state.get_job_status(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job["status"] in TERMINAL_JOB_STATUSES:
        raise HTTPException(status_code=409, detail=f"Cannot {action} a {job['status']} job")
    return job


# ------------------------------------------------------------------
# UI
# ------------------------------------------------------------------

@app.get("/", include_in_schema=False)
async def root():
    return FileResponse("static/app.html")


@app.get("/jobs-page", include_in_schema=False)
async def jobs_page():
    return FileResponse("static/app.html")


@app.get("/new-batch", include_in_schema=False)
async def new_batch_page():
    return FileResponse("static/app.html")


@app.get("/websites-page", include_in_schema=False)
async def websites_page():
    return FileResponse("static/app.html")


@app.get("/pin-templates-page", include_in_schema=False)
async def pin_templates_page():
    return FileResponse("static/app.html")


@app.get("/console", include_in_schema=False)
async def console_page():
    return FileResponse("static/app.html")


@app.get("/api-keys-page", include_in_schema=False)
async def api_keys_page():
    return FileResponse("static/app.html")


@app.get("/prompts-page", include_in_schema=False)
async def prompts_page():
    return FileResponse("static/app.html")


@app.get("/logs-page", include_in_schema=False)
async def logs_page():
    return FileResponse("static/app.html")


@app.get("/settings-page", include_in_schema=False)
async def settings_page():
    return FileResponse("static/app.html")


# ------------------------------------------------------------------
# Pipeline
# ------------------------------------------------------------------

@app.post("/generate")
async def generate(
    body: Optional[GenerateRequest] = None,
    keyword: Optional[str] = Query(default=None),
):
    """
    Accepts:
      {"keyword": "chocolate cake"}
      {"keywords": ["chocolate cake", "banana bread", "pancakes"]}
      /generate?keyword=chocolate+cake

    With Celery concurrency=1 each job is processed one by one automatically.
    """
    # Resolve keywords from whichever field was sent
    raw_list: List[str] = []

    if body:
        if body.keywords:
            raw_list = body.keywords
        elif body.keyword:
            kw = body.keyword
            raw_list = [kw] if isinstance(kw, str) else kw
    elif keyword:
        raw_list = [keyword]

    keywords = [kw.strip() for kw in raw_list if kw.strip()]

    if not keywords:
        raise HTTPException(status_code=400, detail="Provide 'keyword' or 'keywords'.")

    if body and body.website_id:
        site_row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (body.website_id,)).fetchone()
        if not site_row:
            raise HTTPException(status_code=404, detail="Selected website was not found.")
        wp_check = _check_wordpress_upload_auth(site_row)
        if not wp_check["ok"]:
            raise HTTPException(
                status_code=400,
                detail=f"Selected website cannot upload WordPress images: {wp_check['message']}",
            )

    try:
        scheduled_times = _build_keyword_schedule(keywords, body)
    except ValueError:
        raise HTTPException(status_code=400, detail="Schedule fields must be valid.")

    if body and body.keywords_per_day is not None:
        settings = state.get_settings()
        execution = dict(settings.get("execution", {}))
        execution["delay_between_jobs_minutes"] = 0
        state.update_settings("execution", execution)
    elif body and body.delay_between_jobs_minutes is not None:
        delay_minutes = max(0, float(body.delay_between_jobs_minutes))
        settings = state.get_settings()
        execution = dict(settings.get("execution", {}))
        execution["delay_between_jobs_minutes"] = delay_minutes
        state.update_settings("execution", execution)

    # Queue every keyword as its own pipeline job
    jobs = []
    print(f"Batch started: {len(keywords)} keyword(s)")

    for kw, scheduled_time in zip(keywords, scheduled_times):
        job_id = state.create_job(
            kw,
            website_id=body.website_id if body else None,
            batch_name=body.batch_name if body else None,
            scheduled_time=scheduled_time,
        )
        jobs.append({"keyword": kw, "job_id": job_id, "status": "pending", "scheduled_time": scheduled_time})
        print(f"  Scheduled job {job_id}: '{kw}'")

    try:
        schedule_pending_jobs()
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Celery broker unavailable: {exc}. Start Redis and the worker.",
        )

    print(f"All {len(jobs)} job(s) queued — Celery will process them one by one.")

    # Single keyword: return flat response (backwards-compatible)
    if len(jobs) == 1:
        return {
            "job_id":  jobs[0]["job_id"],
            "keyword": jobs[0]["keyword"],
            "status":  "pending",
            "message": f"Job scheduled for '{jobs[0]['keyword']}'",
        }

    return {
        "total":   len(jobs),
        "status":  "pending",
        "message": f"{len(jobs)} keywords scheduled — scheduler processes one full job at a time",
        "jobs":    jobs,
    }


# ------------------------------------------------------------------
# Status & artifacts
# ------------------------------------------------------------------

@app.get("/status/{job_id}")
async def get_status(job_id: int):
    job = state.get_job_status(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@app.get("/status")
async def system_status():
    db_ok = True
    try:
        state.conn.execute("SELECT 1").fetchone()
    except Exception:
        db_ok = False

    redis_ok = False
    try:
        import redis
        redis.from_url(os.getenv("CELERY_BROKER_URL", "redis://localhost:6379/0"), socket_connect_timeout=1).ping()
        redis_ok = True
    except Exception:
        redis_ok = False

    celery_ok = False
    try:
        from orchestrator.pipeline import app as celery_app
        celery_ok = bool(celery_app.control.inspect(timeout=1).ping() or {})
    except Exception:
        celery_ok = False

    usage = shutil.disk_usage(".")
    return {
        "celery_status": "online" if celery_ok else "offline",
        "redis_status": "online" if redis_ok else "offline",
        "db_status": "online" if db_ok else "offline",
        "resource_usage": {
            "disk_total": usage.total,
            "disk_used": usage.used,
            "disk_free": usage.free,
            "cpu": None,
            "memory": None,
        },
        "current_jobs": len([j for j in state.list_jobs(limit=100) if j["status"] in ("processing", "retrying")]),
        "queued_jobs": len([j for j in state.list_jobs(limit=100) if j["status"] == "pending"]),
    }


@app.get("/jobs")
async def list_jobs(status: str = None, limit: int = 20):
    """List recent jobs, optionally filtered by status."""
    return {"jobs": state.list_jobs(status=status, limit=limit)}


@app.get("/jobs/{job_id}")
async def get_job(job_id: int):
    job = state.get_job_detail(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@app.post("/jobs/{job_id}/pause")
async def pause_job(job_id: int, body: Optional[JobControlRequest] = None):
    _require_controllable_job(job_id, "pause")
    state.set_job_control(job_id, "paused", body.reason if body else None)
    return {"ok": True, "job_id": job_id, "action": "paused"}


@app.post("/jobs/{job_id}/resume")
async def resume_job(job_id: int, body: Optional[JobControlRequest] = None):
    _require_controllable_job(job_id, "resume")
    state.set_job_control(job_id, "active", body.reason if body else None)
    return {"ok": True, "job_id": job_id, "action": "active"}


@app.post("/jobs/{job_id}/cancel")
async def cancel_job(job_id: int, body: Optional[JobControlRequest] = None):
    _require_controllable_job(job_id, "cancel")
    state.set_job_control(job_id, "cancel_requested", body.reason if body else None)
    state.update_job(job_id, status=JobStatus.CANCELED, metadata={"control_state": "canceled"})
    return {"ok": True, "job_id": job_id, "action": "canceled", "status": "canceled"}


@app.post("/jobs/{job_id}/retry")
async def retry_job(job_id: int, body: Optional[JobControlRequest] = None):
    original = state.get_job_status(job_id)
    if not original:
        raise HTTPException(status_code=404, detail="Job not found")
    if original["status"] in {JobStatus.PENDING.value, JobStatus.PROCESSING.value, JobStatus.RETRYING.value}:
        raise HTTPException(status_code=409, detail="Job is already queued or running")

    retry_requested_at = datetime.now(APP_TIMEZONE).isoformat(timespec="seconds")
    metadata = dict(original.get("metadata") or {})
    metadata.update(
        {
            "scheduler_managed": True,
            "manual_retry": True,
            "retry_reason": body.reason if body else None,
            "retry_requested_at": retry_requested_at,
            "previous_status": original["status"],
        }
    )
    state.conn.execute("DELETE FROM error_log WHERE job_id = ?", (job_id,))
    state.conn.execute("DELETE FROM content_artifacts WHERE job_id = ?", (job_id,))
    state.conn.execute("DELETE FROM midjourney_tasks WHERE job_id = ?", (job_id,))
    state.conn.execute("DELETE FROM wordpress_posts WHERE job_id = ?", (job_id,))
    state.conn.execute("DELETE FROM job_control WHERE job_id = ?", (job_id,))
    state.conn.execute(
        """
        UPDATE content_jobs
        SET status = ?,
            stage = ?,
            updated_at = ?,
            scheduled_time = NULL,
            started_at = NULL,
            finished_at = NULL,
            celery_task_id = NULL,
            metadata = ?
        WHERE id = ?
        """,
        (
            JobStatus.PENDING.value,
            Stage.INIT.value,
            retry_requested_at,
            json.dumps(metadata),
            job_id,
        ),
    )
    state.conn.commit()
    state.log_dashboard(job_id, "info", "api", f"Retry queued for same job #{job_id}")
    schedule_pending_jobs()
    return {"ok": True, "job_id": job_id, "status": "pending", "same_job": True}


@app.get("/stats")
async def stats():
    return state.get_stats()


@app.get("/logs")
async def logs(job_id: Optional[int] = None, level: Optional[str] = None, limit: int = 200):
    return {"logs": state.get_logs(job_id=job_id, level=level, limit=limit)}


@app.get("/artifacts/{job_id}")
async def get_artifacts(job_id: int):
    if not state.get_job_status(job_id):
        raise HTTPException(status_code=404, detail="Job not found")

    cursor = state.conn.execute(
        "SELECT artifact_type, artifact_data FROM content_artifacts WHERE job_id = ? ORDER BY id",
        (job_id,),
    )
    artifacts = {}
    for row in cursor.fetchall():
        key, val = row[0], row[1]
        try:
            artifacts[key] = json.loads(val)
        except (json.JSONDecodeError, TypeError):
            artifacts[key] = val

    return {"job_id": job_id, "artifacts": artifacts}


# ------------------------------------------------------------------
# Websites
# ------------------------------------------------------------------

@app.get("/websites")
async def list_websites():
    cursor = state.conn.execute(
        "SELECT id, name, base_url, username, pin_template, pin_template_style, categories_json, categories_synced_at, publish_status, created_at FROM websites ORDER BY id DESC"
    )
    rows = [dict(r) for r in cursor.fetchall()]
    for row in rows:
        row["pin_template_style"] = json.loads(row.get("pin_template_style") or "{}")
        row["categories"] = _website_categories(row)
        row["category_count"] = len(row["categories"])
        row.pop("categories_json", None)
    return {"websites": rows}


@app.get("/pin-templates")
async def pin_templates():
    return {"default": DEFAULT_TEMPLATE_ID, "templates": list_pin_templates()}


@app.get("/pin-templates/{template_id}/style")
async def pin_template_style(template_id: str):
    try:
        return get_pin_template_style(template_id)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.put("/pin-templates/{template_id}/style")
async def update_pin_template_colors(template_id: str, body: PinTemplateStyleUpdate):
    try:
        style = update_pin_template_style(
            template_id,
            band_background=body.band_background,
            font_color=body.font_color,
            band_border_color=body.band_border_color,
            band_border_width=body.band_border_width,
            band_radius=body.band_radius,
            font_family=body.font_family,
            font_size_max=body.font_size_max,
            font_size_min=body.font_size_min,
            max_lines=body.max_lines,
            max_words=body.max_words,
            uppercase=body.uppercase,
            stroke_fill=body.stroke_fill,
            stroke_width=body.stroke_width,
            shadow_fill=body.shadow_fill,
            badge_enabled=body.badge_enabled,
            badge_text=body.badge_text,
            badge_font_family=body.badge_font_family,
            badge_background=body.badge_background,
            badge_fill=body.badge_fill,
            badge_border_color=body.badge_border_color,
            badge_font_size=body.badge_font_size,
            badge_width=body.badge_width,
            badge_height=body.badge_height,
            badge_radius=body.badge_radius,
            accent_enabled=body.accent_enabled,
            accent_text=body.accent_text,
            accent_fill=body.accent_fill,
            accent_stroke_fill=body.accent_stroke_fill,
            accent_font_size=body.accent_font_size,
        )
        generate_template_preview(template_id, force=True)
        return style
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/pin-templates/{template_id}/preview", include_in_schema=False)
async def pin_template_preview(template_id: str, refresh: bool = Query(default=False)):
    try:
        path = generate_template_preview(template_id, force=refresh)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Preview unavailable: {exc}")
    return FileResponse(path, media_type="image/jpeg")


@app.get("/websites/{website_id}/pin-template-style")
async def website_pin_template_style(website_id: int):
    row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (website_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Website not found")
    try:
        merged = apply_pin_template_style(load_pin_template(row["pin_template"]), _website_style(row))
        return extract_pin_template_style(merged)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.put("/websites/{website_id}/pin-template-style")
async def update_website_pin_template_style(website_id: int, body: PinTemplateStyleUpdate):
    row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (website_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Website not found")
    try:
        template_id = (body.template_id or row["pin_template"] or DEFAULT_TEMPLATE_ID).strip()
        style = _style_payload(body)
        merged = apply_pin_template_style(load_pin_template(template_id), style)
        state.conn.execute(
            "UPDATE websites SET pin_template = ?, pin_template_style = ? WHERE id = ?",
            (template_id, json.dumps(style), website_id),
        )
        state.conn.commit()
        generate_template_preview(
            template_id,
            force=True,
            style_override=style,
            cache_key=f"website_{website_id}",
        )
        return extract_pin_template_style(merged)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/websites/{website_id}/pin-template-preview", include_in_schema=False)
async def website_pin_template_preview(website_id: int, refresh: bool = Query(default=False)):
    row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (website_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Website not found")
    try:
        path = generate_template_preview(
            row["pin_template"],
            force=refresh,
            style_override=_website_style(row),
            cache_key=f"website_{website_id}",
        )
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Preview unavailable: {exc}")
    return FileResponse(path, media_type="image/jpeg")


@app.post("/websites", status_code=201)
async def create_website(body: WebsiteCreate):
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="name is required")
    if not body.base_url.strip().startswith("http"):
        raise HTTPException(status_code=400, detail="base_url must be a valid URL starting with http")
    if not body.username.strip():
        raise HTTPException(status_code=400, detail="username is required")
    if not body.password.strip():
        raise HTTPException(status_code=400, detail="password is required")

    pin_template = (body.pin_template or DEFAULT_TEMPLATE_ID).strip()
    publish_status = (body.publish_status or "draft").strip().lower()
    if publish_status not in {"draft", "publish"}:
        raise HTTPException(status_code=400, detail="publish_status must be draft or publish")
    cursor = state.conn.execute(
        "INSERT INTO websites (name, base_url, username, password, pin_template, publish_status) VALUES (?, ?, ?, ?, ?, ?)",
        (body.name.strip(), body.base_url.strip().rstrip("/"), body.username.strip(), body.password.strip(), pin_template, publish_status),
    )
    state.conn.commit()
    row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (cursor.lastrowid,)).fetchone()
    categories = []
    categories_synced_at = None
    categories_sync_error = None
    try:
        categories, categories_synced_at = _sync_wordpress_categories(row)
        state.log_dashboard(None, "info", "websites", f"Synced {len(categories)} categories for website: {body.name.strip()}")
    except Exception as exc:
        categories_sync_error = str(exc)
        state.log_dashboard(None, "warn", "websites", f"Category sync failed for {body.name.strip()}: {exc}")
    return {
        "id": cursor.lastrowid,
        "name": body.name.strip(),
        "base_url": body.base_url.strip().rstrip("/"),
        "pin_template": pin_template,
        "publish_status": publish_status,
        "categories": categories,
        "category_count": len(categories),
        "categories_synced_at": categories_synced_at,
        "categories_sync_error": categories_sync_error,
    }


@app.put("/websites/{website_id}")
async def update_website(website_id: int, body: WebsiteUpdate):
    row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (website_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Website not found")
    data = dict(row)
    name = (body.name if body.name is not None else data["name"]).strip()
    base_url = (body.base_url if body.base_url is not None else data["base_url"]).strip().rstrip("/")
    username = (body.username if body.username is not None else data["username"]).strip()
    password = (body.password if body.password is not None else data["password"]).strip()
    pin_template = (body.pin_template if body.pin_template is not None else data.get("pin_template") or DEFAULT_TEMPLATE_ID).strip()
    publish_status = (body.publish_status if body.publish_status is not None else data.get("publish_status") or "draft").strip().lower()
    if not name:
        raise HTTPException(status_code=400, detail="name is required")
    if not base_url.startswith("http"):
        raise HTTPException(status_code=400, detail="base_url must start with http")
    if not username or not password:
        raise HTTPException(status_code=400, detail="username and password are required")
    if publish_status not in {"draft", "publish"}:
        raise HTTPException(status_code=400, detail="publish_status must be draft or publish")
    state.conn.execute(
        "UPDATE websites SET name = ?, base_url = ?, username = ?, password = ?, pin_template = ?, publish_status = ? WHERE id = ?",
        (name, base_url, username, password, pin_template, publish_status, website_id),
    )
    state.conn.commit()
    row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (website_id,)).fetchone()
    categories = _website_categories(row)
    categories_sync_error = None
    if body.base_url is not None or body.username is not None or body.password is not None:
        try:
            categories, _ = _sync_wordpress_categories(row)
            state.log_dashboard(None, "info", "websites", f"Synced {len(categories)} categories for website: {name}")
        except Exception as exc:
            categories_sync_error = str(exc)
            state.log_dashboard(None, "warn", "websites", f"Category sync failed for {name}: {exc}")
    state.log_dashboard(None, "info", "websites", f"Website updated: {name}")
    return {
        "id": website_id,
        "name": name,
        "base_url": base_url,
        "username": username,
        "pin_template": pin_template,
        "publish_status": publish_status,
        "categories": categories,
        "category_count": len(categories),
        "categories_sync_error": categories_sync_error,
    }


@app.post("/websites/{website_id}/sync-categories")
async def sync_website_categories(website_id: int):
    row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (website_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Website not found")
    try:
        categories, synced_at = _sync_wordpress_categories(row)
    except Exception as exc:
        state.log_dashboard(None, "warn", "websites", f"Category sync failed for {row['name']}: {exc}")
        raise HTTPException(status_code=400, detail=str(exc))
    state.log_dashboard(None, "info", "websites", f"Synced {len(categories)} categories for website: {row['name']}")
    return {
        "ok": True,
        "website_id": website_id,
        "categories": categories,
        "category_count": len(categories),
        "categories_synced_at": synced_at,
        "message": f"Synced {len(categories)} categories.",
    }


@app.post("/websites/{website_id}/test")
async def test_website(website_id: int):
    row = state.conn.execute("SELECT * FROM websites WHERE id = ?", (website_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Website not found")
    try:
        return _check_wordpress_upload_auth(row)
    except Exception as e:
        return {"ok": False, "message": str(e)}


@app.delete("/websites/{website_id}", status_code=200)
async def delete_website(website_id: int):
    row = state.conn.execute("SELECT id FROM websites WHERE id = ?", (website_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Website not found")
    state.conn.execute("DELETE FROM websites WHERE id = ?", (website_id,))
    state.conn.commit()
    return {"deleted": website_id}


# ------------------------------------------------------------------
# API Keys — status + test
# ------------------------------------------------------------------

def _mask(value: str) -> str:
    """Return a masked version: first 6 chars + *** + last 4 chars."""
    if not value:
        return ""
    if len(value) <= 10:
        return "***"
    return value[:6] + "•" * 6 + value[-4:]


def _api_key_value(key_id: str, env_var: str) -> str:
    return state.get_api_key_override(key_id) or os.getenv(env_var, "")


@app.get("/api-keys")
async def get_api_keys():
    """Return configured keys (masked) with their current status."""
    llm_key     = _api_key_value("nvidia", "OPENROUTER_API_KEY")
    ttapi_key   = _api_key_value("ttapi", "TTAPI_API_KEY")
    sheet_name  = _api_key_value("sheets", "GOOGLE_SHEET_NAME")
    creds_exist = (
        __import__("pathlib").Path("credentials.json").exists()
    )

    return {
        "keys": [
            {
                "id":          "nvidia",
                "service":     "OpenRouter (LLM)",
                "description": "Generates article content and image prompts",
                "env_var":     "OPENROUTER_API_KEY",
                "masked":      _mask(llm_key),
                "configured":  bool(llm_key),
            },
            {
                "id":          "ttapi",
                "service":     "TTAPI (Midjourney)",
                "description": "Generates food photography images via Midjourney",
                "env_var":     "TTAPI_API_KEY",
                "masked":      _mask(ttapi_key),
                "configured":  bool(ttapi_key),
            },
            {
                "id":          "sheets",
                "service":     "Google Sheets",
                "description": "Logs published articles to a spreadsheet",
                "env_var":     "GOOGLE_SHEET_NAME",
                "masked":      sheet_name if sheet_name else "",
                "configured":  bool(sheet_name) and creds_exist,
                "extra":       {
                    "sheet_name":    sheet_name,
                    "creds_present": creds_exist,
                },
            },
            {
                "id":          "wordpress",
                "service":     "WordPress REST API",
                "description": "Publishes articles and uploads media",
                "env_var":     "WORDPRESS_APP_PASSWORD",
                "masked":      _mask(_api_key_value("wordpress", "WORDPRESS_APP_PASSWORD")),
                "configured":  bool(_api_key_value("wordpress", "WORDPRESS_APP_PASSWORD")),
                "extra":       {
                    "url":      os.getenv("WORDPRESS_URL",      ""),
                    "username": os.getenv("WORDPRESS_USERNAME", ""),
                },
            },
        ]
    }


@app.put("/api-keys/{key_id}")
async def update_api_key(key_id: str, body: ApiKeyUpdate):
    known = {"nvidia", "ttapi", "sheets", "wordpress"}
    if key_id not in known:
        raise HTTPException(status_code=404, detail=f"Unknown key id: {key_id}")
    state.set_api_key_override(key_id, body.value)
    return {"ok": True, "id": key_id, "masked": _mask(body.value)}


@app.post("/api-keys/test/{key_id}")
async def test_api_key(key_id: str):
    """Live-test each configured integration."""

    if key_id == "nvidia":
        api_key = _api_key_value("nvidia", "OPENROUTER_API_KEY")
        if not api_key:
            return {"ok": False, "message": "OPENROUTER_API_KEY not set in .env"}
        try:
            resp = _requests.post(
                os.getenv("LLM_BASE_URL", "https://openrouter.ai/api/v1/chat/completions"),
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "HTTP-Referer": os.getenv("OPENROUTER_SITE_URL", "http://127.0.0.1:8011"),
                    "X-OpenRouter-Title": os.getenv("OPENROUTER_APP_NAME", "Content Automation"),
                },
                json={
                    "model": os.getenv("OPENROUTER_MODEL", "google/gemma-3-27b-it:free"),
                    "messages": [{"role": "user", "content": "Say OK"}],
                    "max_tokens": 5,
                    "temperature": 0.15,
                    "top_p": 1.0,
                    "frequency_penalty": 0.0,
                    "presence_penalty": 0.0,
                    "stream": False,
                },
                timeout=15,
            )
            if resp.status_code == 200:
                return {"ok": True, "message": "Connected — OpenRouter API responded successfully"}
            if resp.status_code == 401:
                return {"ok": False, "message": "Invalid API key (401 Unauthorized)"}
            return {"ok": False, "message": f"Unexpected response: HTTP {resp.status_code}"}
        except Exception as e:
            return {"ok": False, "message": f"Connection error: {e}"}

    if key_id == "ttapi":
        api_key = _api_key_value("ttapi", "TTAPI_API_KEY")
        if not api_key:
            return {"ok": False, "message": "TTAPI_API_KEY not set in .env"}
        try:
            resp = _requests.get(
                "https://api.ttapi.io/midjourney/v1/fetch",
                headers={"TT-API-KEY": api_key},
                params={"jobId": "ping"},
                timeout=10,
            )
            # 400/404 with a JSON body = API reached and key was accepted
            if resp.status_code in (200, 400, 404):
                return {"ok": True, "message": "Connected — TTAPI (Midjourney) key is valid"}
            if resp.status_code == 401:
                return {"ok": False, "message": "Invalid API key (401 Unauthorized)"}
            return {"ok": False, "message": f"Unexpected response: HTTP {resp.status_code}"}
        except Exception as e:
            return {"ok": False, "message": f"Connection error: {e}"}

    if key_id == "sheets":
        creds_path = __import__("pathlib").Path("credentials.json")
        if not creds_path.exists():
            return {"ok": False, "message": "credentials.json not found in project root"}
        sheet_name = os.getenv("GOOGLE_SHEET_NAME", "")
        if not sheet_name:
            return {"ok": False, "message": "GOOGLE_SHEET_NAME not set in .env"}
        try:
            import gspread
            from google.oauth2.service_account import Credentials
            creds  = Credentials.from_service_account_file(
                str(creds_path),
                scopes=["https://www.googleapis.com/auth/spreadsheets",
                        "https://www.googleapis.com/auth/drive"],
            )
            client = gspread.authorize(creds)
            client.open(sheet_name)
            return {"ok": True, "message": f"Connected — sheet \"{sheet_name}\" found and accessible"}
        except Exception as e:
            return {"ok": False, "message": str(e)}

    if key_id == "wordpress":
        wp_url  = os.getenv("WORDPRESS_URL",          "")
        wp_user = os.getenv("WORDPRESS_USERNAME",      "")
        wp_pass = _api_key_value("wordpress", "WORDPRESS_APP_PASSWORD")
        if not all([wp_url, wp_user, wp_pass]):
            return {"ok": False, "message": "WordPress credentials incomplete in .env"}
        try:
            resp = _requests.get(
                wp_url.rstrip("/") + "/wp-json/wp/v2/posts?per_page=1",
                auth=(wp_user, wp_pass),
                timeout=10,
            )
            if resp.status_code == 200:
                return {"ok": True, "message": f"Connected — WordPress REST API at {wp_url}"}
            if resp.status_code == 401:
                return {"ok": False, "message": "Invalid credentials (401 Unauthorized)"}
            return {"ok": False, "message": f"Unexpected response: HTTP {resp.status_code}"}
        except Exception as e:
            return {"ok": False, "message": f"Connection error: {e}"}

    raise HTTPException(status_code=404, detail=f"Unknown key id: {key_id}")


@app.get("/prompts")
async def get_prompts():
    return {"prompts": state.get_prompts()}


@app.put("/prompts/{prompt_id}")
async def update_prompt(prompt_id: str, body: PromptUpdate):
    row = state.update_prompt(prompt_id, body.content)
    if not row:
        raise HTTPException(status_code=404, detail="Prompt not found")
    item = dict(row)
    item["variables"] = json.loads(item["variables"] or "[]")
    return item


@app.get("/prompts/{prompt_id}/history")
async def prompt_history(prompt_id: str):
    return {"history": state.get_prompt_history(prompt_id)}


@app.post("/prompts/{prompt_id}/test")
async def test_prompt(prompt_id: str, sample: dict):
    prompt = next((p for p in state.get_prompts() if p["id"] == prompt_id), None)
    if not prompt:
        raise HTTPException(status_code=404, detail="Prompt not found")
    output = prompt["content"]
    for key, value in sample.items():
        output = output.replace("{" + key + "}", str(value))
    return {"ok": True, "output": output}


@app.get("/settings")
async def get_settings():
    return {"settings": state.get_settings()}


@app.put("/settings")
async def update_settings(body: SettingsUpdate):
    if body.section == "execution" and isinstance(body.value, dict):
        body.value["worker_concurrency"] = 1
    return {"settings": state.update_settings(body.section, body.value)}


@app.post("/settings/danger/{action}")
async def danger_action(action: str):
    if action == "reset-stats":
        state.log_dashboard(None, "warn", "settings", "Stats reset requested; historical jobs retained")
        return {"ok": True, "message": "Historical job data is retained; stats are calculated live."}
    if action == "export-data":
        export_path = Path("data/dashboard-export.json")
        payload = {"stats": state.get_stats(), "settings": state.get_settings(), "prompts": state.get_prompts()}
        export_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return {"ok": True, "path": str(export_path)}
    if action == "delete-all-jobs":
        state.conn.execute("DELETE FROM content_jobs")
        state.conn.commit()
        state.log_dashboard(None, "warn", "settings", "All jobs deleted from dashboard danger zone")
        return {"ok": True}
    raise HTTPException(status_code=404, detail="Unknown danger action")


@app.websocket("/ws/jobs")
async def websocket_jobs(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            try:
                await ws.send_json({
                    "type": "snapshot",
                    "stats": state.get_stats(),
                    "jobs": state.list_jobs(limit=20),
                    "logs": state.get_logs(limit=20),
                    "ts": time.time(),
                })
                await asyncio.wait_for(ws.receive_text(), timeout=0.1)
            except asyncio.TimeoutError:
                pass
            except Exception:
                return
            await asyncio.sleep(5)
    except WebSocketDisconnect:
        return


# ------------------------------------------------------------------
# RSS
# ------------------------------------------------------------------

@app.get("/feed")
async def feed_status():
    """Check whether the WordPress RSS feed is live."""
    return rss.verify()


# ------------------------------------------------------------------
# Dev server
# ------------------------------------------------------------------

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
