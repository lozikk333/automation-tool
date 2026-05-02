-- Main job tracking table
CREATE TABLE IF NOT EXISTS content_jobs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    keyword     TEXT NOT NULL,
    status      TEXT NOT NULL CHECK(status IN ('pending', 'processing', 'completed', 'failed', 'retrying', 'canceled')),
    stage       TEXT CHECK(stage IN (
                    'init', 'research', 'content_generation', 'image_generation',
                    'image_composition', 'wordpress_publish', 'pinterest_metadata',
                    'pinterest_schedule', 'complete'
                )),
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    scheduled_time TIMESTAMP,
    started_at  TIMESTAMP,
    finished_at TIMESTAMP,
    metadata    JSON DEFAULT '{}'
);

-- Intermediate artifacts (URLs, JSON, slugs, etc.)
CREATE TABLE IF NOT EXISTS content_artifacts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id         INTEGER NOT NULL,
    artifact_type  TEXT NOT NULL,
    artifact_data  TEXT NOT NULL,
    created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES content_jobs(id) ON DELETE CASCADE
);

-- Midjourney task tracking
CREATE TABLE IF NOT EXISTS midjourney_tasks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id     INTEGER NOT NULL,
    task_id    TEXT NOT NULL,
    prompt     TEXT NOT NULL,
    status     TEXT CHECK(status IN ('submitted', 'processing', 'completed', 'failed')),
    image_urls JSON,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES content_jobs(id) ON DELETE CASCADE
);

-- WordPress published posts
CREATE TABLE IF NOT EXISTS wordpress_posts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id         INTEGER NOT NULL,
    wp_post_id     INTEGER NOT NULL,
    title          TEXT NOT NULL,
    slug           TEXT NOT NULL,
    post_url       TEXT NOT NULL,
    featured_media INTEGER,
    status         TEXT DEFAULT 'draft',
    published_at   TIMESTAMP,
    created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES content_jobs(id) ON DELETE CASCADE
);

-- Error log for retry tracking
CREATE TABLE IF NOT EXISTS error_log (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id        INTEGER NOT NULL,
    stage         TEXT,
    error_type    TEXT NOT NULL,
    error_message TEXT NOT NULL,
    retry_count   INTEGER DEFAULT 0,
    created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES content_jobs(id) ON DELETE CASCADE
);

-- WordPress websites (multi-site support)
CREATE TABLE IF NOT EXISTS websites (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    base_url   TEXT NOT NULL,
    username   TEXT NOT NULL,
    password   TEXT NOT NULL,
    pin_template TEXT NOT NULL DEFAULT 'u1_u2_coral_band',
    pin_template_style TEXT,
    categories_json TEXT,
    categories_synced_at TIMESTAMP,
    publish_status TEXT NOT NULL DEFAULT 'draft',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for faster queries
CREATE INDEX IF NOT EXISTS idx_jobs_status ON content_jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_keyword ON content_jobs(keyword);
CREATE INDEX IF NOT EXISTS idx_artifacts_job ON content_artifacts(job_id, artifact_type);

-- Dashboard logs for the admin UI.
CREATE TABLE IF NOT EXISTS dashboard_logs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id     INTEGER,
    level      TEXT NOT NULL DEFAULT 'info',
    service    TEXT NOT NULL DEFAULT 'system',
    message    TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES content_jobs(id) ON DELETE SET NULL
);

-- Editable prompt templates with simple version history.
CREATE TABLE IF NOT EXISTS dashboard_prompts (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT,
    variables   TEXT DEFAULT '[]',
    content     TEXT NOT NULL,
    updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS prompt_history (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    prompt_id   TEXT NOT NULL,
    content     TEXT NOT NULL,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (prompt_id) REFERENCES dashboard_prompts(id) ON DELETE CASCADE
);

-- General dashboard settings stored as JSON values.
CREATE TABLE IF NOT EXISTS dashboard_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Cooperative controls checked by the Celery pipeline between stages.
CREATE TABLE IF NOT EXISTS job_control (
    job_id     INTEGER PRIMARY KEY,
    action     TEXT NOT NULL DEFAULT 'active',
    reason     TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES content_jobs(id) ON DELETE CASCADE
);

-- Optional local API key overrides managed by the dashboard.
CREATE TABLE IF NOT EXISTS api_key_overrides (
    key_id     TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
