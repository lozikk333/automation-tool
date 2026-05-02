const routes = [
  { path: "/", title: "Dashboard", kicker: "Operations", icon: "D" },
  { path: "/jobs-page", title: "Jobs", kicker: "Execution Console", icon: "J" },
  { path: "/new-batch", title: "New Batch", kicker: "Submission", icon: "N" },
  { path: "/websites-page", title: "Websites", kicker: "Publishing", icon: "W" },
  { path: "/api-keys-page", title: "API Keys", kicker: "Integrations", icon: "K" },
  { path: "/prompts-page", title: "Prompts", kicker: "Configuration", icon: "P" },
  { path: "/settings-page", title: "Settings", kicker: "System", icon: "S" },
  { path: "/console", title: "Jobs", kicker: "Execution Console", icon: "J", alias: "/jobs-page" },
];

const stages = [
  ["init", "Init"],
  ["research", "Research"],
  ["content_generation", "Content"],
  ["image_generation", "Images"],
  ["image_composition", "Pin"],
  ["wordpress_publish", "WordPress"],
  ["pinterest_metadata", "Pinterest"],
  ["complete", "Done"],
];

const APP_TIME_ZONE = "Africa/Casablanca";
const APP_TIME_ZONE_LABEL = "Casablanca";
const pinFontOptions = [
  "Lilita One",
  "Noto Serif Ethiopic Condensed",
  "Canva Sans",
  "Chewy",
  "Arimo",
  "Impact",
  "Arial Black",
  "Arial Rounded",
  "Cooper",
  "Futura",
  "Georgia Bold",
  "Comic Sans Bold",
];

const appState = {
  jobs: [],
  stats: null,
  logs: [],
  websites: [],
  pinTemplates: [],
  editingWebsiteId: null,
  websiteEditorOpen: false,
  pinStyleRequestId: 0,
  health: null,
  currentJob: null,
  openArticlePreviews: new Set(),
  batchWebsiteReady: false,
  timer: null,
  refreshingJobs: false,
};

const app = document.getElementById("app");
const toastEl = document.getElementById("toast");

function routePath() {
  const found = routes.find(r => r.path === location.pathname);
  return found?.alias || found?.path || "/";
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pinFontSelectOptions(current = "") {
  return pinFontOptions.map(font => `<option value="${esc(font)}"${font === current ? " selected" : ""}>${esc(font)}</option>`).join("");
}

function fmtDate(value) {
  if (!value) return "-";
  const d = parseDate(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 19).replace("T", " ");
  return d.toLocaleString([], {
    timeZone: APP_TIME_ZONE,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function casablancaDateTimeLocalValue(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date).reduce((acc, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
}

function casablancaDateValue(date = new Date()) {
  return casablancaDateTimeLocalValue(date).slice(0, 10);
}

function casablancaTimeValue(date = new Date()) {
  return casablancaDateTimeLocalValue(date).slice(11, 16);
}

function fmtDuration(seconds) {
  seconds = Number(seconds || 0);
  if (!seconds) return "-";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const min = Math.floor(seconds / 60);
  const sec = Math.round(seconds % 60);
  return `${min}m ${sec}s`;
}

function websiteLabel(id) {
  const site = appState.websites.find(w => String(w.id) === String(id));
  return site ? site.name : (id || "-");
}

function jobTimestamp(job) {
  const value = job.updated_at || job.created_at;
  if (!value) return null;
  const parsed = parseDate(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dateInputValue(date) {
  if (!date) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function timeInputValue(date) {
  if (!date) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(data.detail || data.message || res.statusText);
  return data;
}

function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  setTimeout(() => toastEl.classList.remove("show"), 3200);
}

function pageMeta(path = routePath()) {
  return routes.find(r => (r.alias || r.path) === path) || routes[0];
}

function navigate(path) {
  history.pushState({}, "", path);
  render();
}

function renderNav() {
  const current = routePath();
  document.getElementById("nav").innerHTML = routes
    .filter(r => !r.alias)
    .map(r => `
      <a href="${r.path}" class="nav-link ${r.path === current ? "active" : ""}" data-route="${r.path}">
        <span class="nav-icon">${r.icon}</span><span>${r.title}</span>
      </a>
    `).join("");
}

function setTitle() {
  const meta = pageMeta();
  document.getElementById("page-title").textContent = meta.title;
  document.getElementById("page-kicker").textContent = meta.kicker;
}

function statusBadge(status) {
  const value = status || "unknown";
  return `<span class="badge ${esc(value)}">${esc(value)}</span>`;
}

function progressBar(value) {
  return `<div class="progress"><span style="width:${Math.max(0, Math.min(100, Number(value || 0)))}%"></span></div>`;
}

function parseDate(value) {
  if (!value) return null;
  let normalized = String(value).includes("T") ? String(value) : String(value).replace(" ", "T");
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized)) {
    normalized = `${normalized}+01:00`;
  }
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function elapsedSince(value, endValue = null) {
  const start = parseDate(value);
  if (!start) return "-";
  const end = endValue ? parseDate(endValue) || new Date() : new Date();
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function metric(label, value, hint = "", accent = "") {
  return `
    <div class="metric">
      <label>${esc(label)}</label>
      <div class="metric-row">
        <div>
          <strong>${esc(value)}</strong>
          <small>${esc(hint)}</small>
        </div>
        <span class="metric-accent">${esc(accent || label.slice(0, 1))}</span>
      </div>
    </div>
  `;
}

function jobRows(jobs, compact = false) {
  if (!jobs.length) return `<tr><td colspan="${compact ? 7 : 8}"><div class="empty">No jobs found.</div></td></tr>`;
  return jobs.map(j => `
    <tr class="row-click ${appState.currentJob?.id === j.id ? "selected" : ""}" data-job="${j.id}">
      ${compact ? "" : `<td><input class="job-select" type="checkbox" value="${j.id}" data-job-checkbox></td>`}
      <td class="nowrap"><strong>#${j.id}</strong></td>
      <td>${esc(j.keyword)}</td>
      <td>${statusBadge(j.status)}</td>
      ${compact ? `<td>${esc(j.stage || "-")}</td>` : ""}
      ${compact ? "" : `<td>${progressBar(j.progress ?? stageProgress(j.stage, j.status))}</td>`}
      <td>${esc(websiteLabel(j.website_id))}</td>
      <td class="nowrap">${elapsedSince(j.created_at, ["completed", "failed", "canceled", "cancelled"].includes(j.status) ? j.updated_at : null)}</td>
      <td class="nowrap">${jobUploadTime(j)}</td>
    </tr>
  `).join("");
}

function jobUploadTime(job) {
  if (job.finished_at) return fmtDate(job.finished_at);
  if (job.status === "completed" && job.updated_at) return fmtDate(job.updated_at);
  return "-";
}

function stageProgress(stage, status) {
  if (status === "completed") return 100;
  if (status === "failed" || status === "canceled" || status === "cancelled") return 0;
  const map = { init: 5, research: 15, content_generation: 30, image_generation: 55, image_composition: 68, wordpress_publish: 82, pinterest_metadata: 93, pinterest_schedule: 96, complete: 100 };
  return map[stage] || 0;
}

async function loadCore() {
  const [stats, jobs, health, websites] = await Promise.all([
    api("/stats").catch(() => null),
    api("/jobs?limit=100").catch(() => ({ jobs: [] })),
    api("/status").catch(() => null),
    api("/websites").catch(() => ({ websites: [] })),
  ]);
  appState.stats = stats;
  appState.jobs = jobs.jobs || [];
  appState.health = health;
  appState.websites = websites.websites || [];
}

async function renderDashboard() {
  await loadCore();
  const h = appState.health || {};
  const allStats = summarizeJobs(appState.jobs);
  const activeJobs = appState.jobs.filter(j => ["pending", "processing", "retrying"].includes(j.status));
  const failedJobs = appState.jobs.filter(j => j.status === "failed");
  const lastCompleted = appState.jobs.find(j => j.status === "completed");
  app.innerHTML = `
    <section class="ops-hero">
      <div class="ops-hero-main">
        <div class="hero-copy">
          <span class="hero-label">Automation health</span>
          <h2>Content Operations Center</h2>
          <p>Monitor article generation, publishing, pin creation, and recovery work from one focused console.</p>
          <div class="hero-actions">
            <button class="btn primary" data-route="/new-batch">Queue Keywords</button>
            <button class="btn ghost" data-route="/jobs-page">Review Jobs</button>
          </div>
        </div>
        <div class="status-strip executive">
          ${statusTile("Worker", h.celery_status)}
          ${statusTile("Broker", h.redis_status)}
          ${statusTile("Database", h.db_status)}
        </div>
      </div>
      <div class="ops-hero-footer">
        <span>Loaded jobs: <strong>${esc(appState.jobs.length)}</strong></span>
        <span>Active now: <strong>${esc(activeJobs.length)}</strong></span>
        <span>Last completed: <strong>${lastCompleted ? `#${lastCompleted.id}` : "-"}</strong></span>
        <span>Casablanca time: <strong id="dashboard-clock">${esc(casablancaClock())}</strong></span>
      </div>
    </section>
    ${dashboardFiltersHtml()}
    <div class="grid dashboard-kpis" id="dashboard-metrics">
      ${metric("Total Jobs", allStats.total, "loaded in console", "T")}
      ${metric("Success Rate", `${allStats.success_rate}%`, `${allStats.completed} completed`, "OK")}
      ${metric("Active", activeJobs.length, `${h.queued_jobs ?? 0} queued overall`, "IN")}
      ${metric("Failed", failedJobs.length, `${allStats.canceled} canceled`, "!")}
    </div>
    <div class="dashboard-filter-line">
      <span id="dashboard-filter-count">${appState.jobs.length} of ${appState.jobs.length} loaded jobs shown</span>
      <span>Auto-refresh keeps this view current while workers run.</span>
    </div>
    <div class="grid dashboard-main">
      <div class="section-stack">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>Activity Volume</h2>
              <p class="panel-subtitle">Last 30 days, day by day</p>
            </div>
            <span class="mini muted">daily job volume</span>
          </div>
          <div class="panel-body" id="dashboard-activity-volume"></div>
        </section>
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>Activity</h2>
              <p class="panel-subtitle">Filtered volume by day</p>
            </div>
            <span class="mini muted">filtered jobs</span>
          </div>
          <div class="panel-body" id="dashboard-activity"></div>
        </section>
      </div>
      <div class="section-stack">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>Failure Queue</h2>
              <p class="panel-subtitle">Jobs that need attention</p>
            </div>
            <span class="badge failed">${failedJobs.length}</span>
          </div>
          <div class="panel-body" id="dashboard-failures"></div>
        </section>
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>Website Mix</h2>
              <p class="panel-subtitle">Publishing destinations</p>
            </div>
          </div>
          <div class="panel-body" id="dashboard-websites"></div>
        </section>
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>Operations Brief</h2>
              <p class="panel-subtitle">Filtered snapshot</p>
            </div>
          </div>
          <div class="panel-body" id="dashboard-brief"></div>
        </section>
      </div>
    </div>
  `;
  attachDashboardFilters();
  updateDashboardFilters();
}

function dashboardFiltersHtml() {
  return `
    <div class="filters">
      <div class="filter-field">
        <label>Keyword</label>
        <input id="dash-search" placeholder="Search keyword...">
      </div>
      <div class="filter-field">
        <label>Status</label>
        <select id="dash-status">
          <option value="">All statuses</option>
          <option>pending</option><option>processing</option><option>completed</option><option>failed</option><option>retrying</option><option>canceled</option>
        </select>
      </div>
      <div class="filter-field">
        <label>Website</label>
        <select id="dash-website">
          <option value="">All websites</option>
          <option value="__none">No website</option>
          ${appState.websites.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join("")}
        </select>
      </div>
      ${dateRangeFilterHtml("dash")}
      <div class="filter-actions">
        <button class="btn" id="clear-dashboard-filters">Clear</button>
      </div>
    </div>
  `;
}

function attachDashboardFilters() {
  ["dash-search", "dash-status", "dash-website", "dash-date-range", "dash-custom-from", "dash-custom-to"].forEach(id => {
    document.getElementById(id).addEventListener("input", updateDashboardFilters);
    document.getElementById(id).addEventListener("change", updateDashboardFilters);
  });
  document.getElementById("dash-date-range").addEventListener("change", () => updateCustomDateFields("dash"));
  updateCustomDateFields("dash");
  document.getElementById("clear-dashboard-filters").addEventListener("click", clearDashboardFilters);
}

function updateDashboardFilters() {
  const jobs = filteredJobs("dash");
  const stats = summarizeJobs(jobs);
  const h = appState.health || {};
  document.getElementById("dashboard-metrics").innerHTML = `
    ${metric("Filtered Jobs", stats.total, "matching current filters", "T")}
    ${metric("Success Rate", `${stats.success_rate}%`, `${stats.completed} completed`, "OK")}
    ${metric("Active", stats.processing, `${h.queued_jobs ?? 0} queued overall`, "IN")}
    ${metric("Failed", stats.failed, `${stats.canceled} canceled`, "!")}
  `;
  document.getElementById("dashboard-filter-count").textContent = `${jobs.length} of ${appState.jobs.length} loaded jobs shown`;
  document.getElementById("dashboard-activity-volume").innerHTML = activityVolume30Days(jobs);
  document.getElementById("dashboard-activity").innerHTML = activityChart(activityFromJobs(jobs));
  document.getElementById("dashboard-failures").innerHTML = failureQueue(jobs);
  document.getElementById("dashboard-websites").innerHTML = websiteMix(jobs);
  document.getElementById("dashboard-brief").innerHTML = opsBrief(stats, h);
}

function clearDashboardFilters() {
  ["dash-search", "dash-status", "dash-website", "dash-date-range", "dash-custom-from", "dash-custom-to"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  updateCustomDateFields("dash");
  updateDashboardFilters();
}

function statusTile(label, value = "unknown") {
  return `
    <div class="status-tile">
      <span>${esc(label)}</span>
      <strong><i class="dot ${value === "online" ? "ok" : value === "offline" ? "bad" : ""}"></i>${esc(value || "unknown")}</strong>
    </div>
  `;
}

function actionCard(route, title, body) {
  return `<button class="action-card" data-route="${esc(route)}"><strong>${esc(title)}</strong><span>${esc(body)}</span></button>`;
}

function dateRangeFilterHtml(prefix) {
  return `
    <div class="filter-field">
      <label>Date range</label>
      <select id="${prefix}-date-range">
        <option value="">All dates</option>
        <option value="today">Today</option>
        <option value="yesterday">Yesterday</option>
        <option value="last7">Last 7 days</option>
        <option value="last30">Last 30 days</option>
        <option value="last90">Last 90 days</option>
        <option value="custom">Custom</option>
      </select>
    </div>
    <div class="filter-field custom-date-field" id="${prefix}-custom-from-wrap">
      <label>Custom from</label>
      <input id="${prefix}-custom-from" type="date">
    </div>
    <div class="filter-field custom-date-field" id="${prefix}-custom-to-wrap">
      <label>Custom to</label>
      <input id="${prefix}-custom-to" type="date">
    </div>
  `;
}

function updateCustomDateFields(prefix) {
  const visible = document.getElementById(`${prefix}-date-range`)?.value === "custom";
  [`${prefix}-custom-from-wrap`, `${prefix}-custom-to-wrap`].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.hidden = !visible;
  });
}

function casablancaClock() {
  return new Date().toLocaleTimeString([], {
    timeZone: APP_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
  });
}

function opsBrief(stats, health) {
  const failed = Number(stats.failed || 0);
  const canceled = Number(stats.canceled || 0);
  const processing = Number(stats.processing || 0);
  const queued = Number(health.queued_jobs || 0);
  const success = Number(stats.success_rate || 0);
  const items = [
    { tone: failed ? "danger" : "ok", label: failed ? `${failed} failed jobs need attention` : "No failed jobs in the current view", value: failed ? "Review" : "Clean" },
    { tone: canceled ? "warn" : "ok", label: canceled ? `${canceled} jobs were canceled` : "No canceled jobs in the current view", value: canceled ? "Canceled" : "Clear" },
    { tone: processing || queued ? "warn" : "ok", label: `${processing} running and ${queued} queued`, value: processing || queued ? "Active" : "Idle" },
    { tone: success >= 80 ? "ok" : success ? "warn" : "", label: `${success}% success rate across completed work`, value: success >= 80 ? "Strong" : "Watch" },
  ];
  return `<div class="insight-list">${items.map(item => `
    <div class="insight ${item.tone}">
      <span class="insight-dot"></span>
      <span>${esc(item.label)}</span>
      <strong>${esc(item.value)}</strong>
    </div>
  `).join("")}</div>`;
}

function summarizeJobs(jobs) {
  const total = jobs.length;
  const completed = jobs.filter(j => j.status === "completed").length;
  const failed = jobs.filter(j => j.status === "failed").length;
  const canceled = jobs.filter(j => j.status === "canceled" || j.status === "cancelled").length;
  const processing = jobs.filter(j => ["pending", "processing", "retrying"].includes(j.status)).length;
  return {
    total,
    completed,
    failed,
    canceled,
    processing,
    success_rate: total ? Math.round((completed / total) * 1000) / 10 : 0,
  };
}

function activityFromJobs(jobs) {
  const byDay = new Map();
  jobs.forEach(job => {
    const date = jobTimestamp(job);
    if (!date) return;
    const day = dateInputValue(date);
    const row = byDay.get(day) || { day, total: 0, completed: 0, failed: 0, canceled: 0 };
    row.total += 1;
    if (job.status === "completed") row.completed += 1;
    if (job.status === "failed") row.failed += 1;
    if (job.status === "canceled" || job.status === "cancelled") row.canceled += 1;
    byDay.set(day, row);
  });
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

function activityVolume30Days(jobs) {
  const days = [];
  const today = startOfDay(new Date());
  for (let offset = 29; offset >= 0; offset -= 1) {
    const date = addDays(today, -offset);
    days.push({
      day: dateInputValue(date),
      label: date.toLocaleDateString([], { timeZone: APP_TIME_ZONE, weekday: "short" }),
      dateLabel: date.toLocaleDateString([], { timeZone: APP_TIME_ZONE, month: "short", day: "numeric" }),
      axisLabel: date.toLocaleDateString("en-US", { timeZone: APP_TIME_ZONE, month: "2-digit", day: "2-digit" }),
      total: 0,
      completed: 0,
      failed: 0,
      active: 0,
    });
  }
  const byDay = new Map(days.map(day => [day.day, day]));
  jobs.forEach(job => {
    const date = jobTimestamp(job);
    if (!date) return;
    const key = dateInputValue(date);
    const row = byDay.get(key);
    if (!row) return;
    row.total += 1;
    if (job.status === "completed") row.completed += 1;
    if (job.status === "failed") row.failed += 1;
    if (["pending", "processing", "retrying"].includes(job.status)) row.active += 1;
  });
  const max = Math.max(1, ...days.map(day => day.completed));
  const axis = activityAxis(max);
  const xLabelStep = Math.max(1, Math.ceil(days.length / 10));
  const total = days.reduce((sum, day) => sum + day.completed, 0);
  return `
    <div class="activity-volume-summary">
      <strong>${total}</strong>
      <span>completed articles across the last 30 days</span>
    </div>
    <div class="activity-volume-chart">
      <div class="activity-y-axis">
        ${axis.ticks.map(tick => `<span>${tick}</span>`).join("")}
      </div>
      <div class="activity-volume-bars">
        ${days.map((day, index) => `
          <div class="activity-bar-day" title="${esc(day.dateLabel)} · ${day.completed} completed articles">
            <div class="activity-bar-track">
              <span style="height:${Math.max(5, (day.completed / axis.max) * 100)}%"></span>
            </div>
            <div class="activity-axis">
              <small class="${index % xLabelStep && index !== days.length - 1 ? "muted-axis-label" : ""}">${esc(day.axisLabel)}</small>
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function activityAxis(maxValue) {
  const rawStep = Math.max(1, maxValue / 5);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  const axisMax = Math.max(step, Math.ceil(maxValue / step) * step);
  const ticks = [];
  for (let value = axisMax; value >= 0; value -= step) {
    ticks.push(value);
  }
  return { max: axisMax, ticks };
}

function filteredJobs(prefix) {
  const q = document.getElementById(`${prefix}-search`)?.value.toLowerCase() || "";
  const status = document.getElementById(`${prefix}-status`)?.value || "";
  const website = document.getElementById(`${prefix}-website`)?.value || "";
  const { fromDate, toDate } = dateRangeBounds(prefix);

  return appState.jobs.filter(j => {
    const updated = jobTimestamp(j);
    const matchesWebsite =
      !website ||
      (website === "__none" ? !j.website_id : String(j.website_id || "") === website);

    return (
      (!q || (j.keyword || "").toLowerCase().includes(q)) &&
      (!status || j.status === status) &&
      matchesWebsite &&
      (!fromDate || (updated && updated >= fromDate)) &&
      (!toDate || (updated && updated <= toDate))
    );
  });
}

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfDay(date) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function dateRangeBounds(prefix) {
  const value = document.getElementById(`${prefix}-date-range`)?.value || "";
  const today = new Date();
  if (value === "today") {
    return { fromDate: startOfDay(today), toDate: endOfDay(today) };
  }
  if (value === "yesterday") {
    const yesterday = addDays(today, -1);
    return { fromDate: startOfDay(yesterday), toDate: endOfDay(yesterday) };
  }
  if (value === "last7") {
    return { fromDate: startOfDay(addDays(today, -6)), toDate: endOfDay(today) };
  }
  if (value === "last30") {
    return { fromDate: startOfDay(addDays(today, -29)), toDate: endOfDay(today) };
  }
  if (value === "last90") {
    return { fromDate: startOfDay(addDays(today, -89)), toDate: endOfDay(today) };
  }
  if (value === "custom") {
    const from = document.getElementById(`${prefix}-custom-from`)?.value || "";
    const to = document.getElementById(`${prefix}-custom-to`)?.value || "";
    return {
      fromDate: from ? new Date(`${from}T00:00:00`) : null,
      toDate: to ? new Date(`${to}T23:59:59.999`) : null,
    };
  }
  return { fromDate: null, toDate: null };
}

function activityChart(activity) {
  const max = Math.max(1, ...activity.map(d => d.total || 0));
  if (!activity.length) return `<div class="empty">No activity yet.</div>`;
  return `<div class="chart">${activity.map(d => `
    <div class="bar">
      <div class="bar-fill" title="${d.total} jobs" style="height:${Math.max(5, (d.total / max) * 150)}px"></div>
      <small>${esc((d.day || "").slice(5))}</small>
    </div>
  `).join("")}</div>`;
}

function failureQueue(jobs) {
  const failed = jobs.filter(j => j.status === "failed").slice(0, 5);
  if (!failed.length) return `<div class="empty compact">No failed jobs in this view.</div>`;
  return `<div class="work-list">${failed.map(job => `
    <button class="work-item" data-route="/jobs-page" title="Open jobs">
      <span class="work-status danger">!</span>
      <span>
        <strong>#${job.id} ${esc(job.keyword)}</strong>
        <small>${esc(job.stage || "unknown stage")} · ${fmtDate(job.updated_at)}</small>
      </span>
    </button>
  `).join("")}</div>`;
}

function websiteMix(jobs) {
  const counts = new Map();
  jobs.forEach(job => {
    const label = websiteLabel(job.website_id);
    const current = counts.get(label) || { total: 0, completed: 0, failed: 0 };
    current.total += 1;
    if (job.status === "completed") current.completed += 1;
    if (job.status === "failed") current.failed += 1;
    counts.set(label, current);
  });
  const rows = [...counts.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 5);
  if (!rows.length) return `<div class="empty compact">No website activity yet.</div>`;
  const max = Math.max(1, ...rows.map(([, item]) => item.total));
  return `<div class="website-mix">${rows.map(([name, item]) => `
    <div class="website-row">
      <div>
        <strong>${esc(name)}</strong>
        <small>${item.completed} complete · ${item.failed} failed</small>
      </div>
      <div class="mix-bar"><span style="width:${Math.max(6, (item.total / max) * 100)}%"></span></div>
      <b>${item.total}</b>
    </div>
  `).join("")}</div>`;
}

async function renderJobs() {
  await loadCore();
  app.innerHTML = `
    <div class="filters">
      <div class="filter-field">
        <label>Keyword</label>
        <input id="job-search" placeholder="Search keyword...">
      </div>
      <div class="filter-field">
        <label>Status</label>
        <select id="job-status">
          <option value="">All statuses</option>
          <option>pending</option><option>processing</option><option>completed</option><option>failed</option><option>retrying</option><option>canceled</option>
        </select>
      </div>
      <div class="filter-field">
        <label>Website</label>
        <select id="job-website">
          <option value="">All websites</option>
          <option value="__none">No website</option>
          ${appState.websites.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join("")}
        </select>
      </div>
      ${dateRangeFilterHtml("job")}
      <div class="filter-actions">
        <button class="btn" id="clear-job-filters">Clear</button>
      </div>
    </div>
    <div class="toolbar">
      <select id="bulk-job-action" style="max-width:180px">
        <option value="">Select action</option>
        <option value="pause">Pause selected</option>
        <option value="resume">Resume selected</option>
        <option value="retry">Retry selected</option>
        <option value="cancel">Cancel selected</option>
      </select>
      <button class="btn" id="apply-bulk-job-action">Apply</button>
      <span class="mini muted" id="selected-jobs-count">0 selected</span>
      <span class="mini muted" id="jobs-refresh-state">Auto-refresh on</span>
    </div>
    <div class="grid wide-left">
      <section class="panel">
        <div class="panel-head"><h2>All Jobs</h2><span class="mini muted">${appState.jobs.length} loaded</span></div>
        <div class="table-wrap"><table><thead><tr><th><input id="select-visible-jobs" type="checkbox" aria-label="Select visible jobs"></th><th>ID</th><th>Keyword</th><th>Status</th><th>Progress</th><th>Website</th><th>Elapsed</th><th>Upload Time</th></tr></thead><tbody id="jobs-body"></tbody></table></div>
      </section>
      <section class="panel" id="job-detail">
        <div class="panel-head"><h2>Job Detail</h2></div>
        <div class="empty">Select a job to inspect progress, logs, artifacts, and controls.</div>
      </section>
    </div>
  `;
  ["job-search", "job-status", "job-website", "job-date-range", "job-custom-from", "job-custom-to"].forEach(id => {
    document.getElementById(id).addEventListener("input", filterJobs);
    document.getElementById(id).addEventListener("change", filterJobs);
  });
  document.getElementById("job-date-range").addEventListener("change", () => updateCustomDateFields("job"));
  updateCustomDateFields("job");
  document.getElementById("clear-job-filters").addEventListener("click", clearJobFilters);
  document.getElementById("apply-bulk-job-action").addEventListener("click", applyBulkJobAction);
  document.getElementById("select-visible-jobs").addEventListener("change", toggleVisibleJobs);
  filterJobs();
  startJobsAutoRefresh();
}

async function refreshJobsPage() {
  const selectedId = appState.currentJob?.id;
  await loadCore();
  filterJobs();
  if (selectedId) await showJob(selectedId);
  updateJobsRefreshState("Jobs refreshed.");
}

function updateJobsRefreshState(message = "") {
  const el = document.getElementById("jobs-refresh-state");
  if (!el) return;
  const now = new Date().toLocaleTimeString([], {
    timeZone: APP_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  el.textContent = message ? `${message} ${now} ${APP_TIME_ZONE_LABEL}` : `Auto-refresh on · ${now} ${APP_TIME_ZONE_LABEL}`;
}

function startJobsAutoRefresh() {
  updateJobsRefreshState();
  appState.timer = setInterval(async () => {
    if (routePath() !== "/jobs-page" || appState.refreshingJobs) return;
    appState.refreshingJobs = true;
    try {
      const selectedId = appState.currentJob?.id;
      await loadCore();
      filterJobs();
      if (selectedId) await showJob(selectedId);
      updateJobsRefreshState();
    } catch (e) {
      updateJobsRefreshState("Refresh failed.");
    } finally {
      appState.refreshingJobs = false;
    }
  }, 5000);
}

function filterJobs() {
  document.getElementById("jobs-body").innerHTML = jobRows(filteredJobs("job"));
  document.getElementById("select-visible-jobs").checked = false;
  updateSelectedJobsCount();
}

function clearJobFilters() {
  ["job-search", "job-status", "job-website", "job-date-range", "job-custom-from", "job-custom-to"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  updateCustomDateFields("job");
  filterJobs();
}

function selectedJobIds() {
  return [...document.querySelectorAll("[data-job-checkbox]:checked")].map(input => input.value);
}

function updateSelectedJobsCount() {
  const count = selectedJobIds().length;
  const label = document.getElementById("selected-jobs-count");
  if (label) label.textContent = `${count} selected`;
}

function toggleVisibleJobs(e) {
  document.querySelectorAll("[data-job-checkbox]").forEach(input => {
    input.checked = e.target.checked;
  });
  updateSelectedJobsCount();
}

async function applyBulkJobAction() {
  const action = document.getElementById("bulk-job-action").value;
  const ids = selectedJobIds();
  if (!action) return toast("Choose an action first.");
  if (!ids.length) return toast("Select at least one job.");
  if (action === "cancel" && !confirm(`Cancel ${ids.length} selected job(s)?`)) return;

  let ok = 0;
  for (const id of ids) {
    try {
      await api(`/jobs/${id}/${action}`, { method: "POST", body: JSON.stringify({ reason: "Dashboard bulk action" }) });
      ok += 1;
    } catch (e) {
      toast(`Job #${id}: ${e.message}`);
    }
  }
  await loadCore();
  filterJobs();
  if (appState.currentJob?.id) await showJob(appState.currentJob.id);
  toast(`${action} applied to ${ok} job(s).`);
}

async function showJob(id) {
  const detail = await api(`/jobs/${id}`);
  appState.currentJob = detail;
  markSelectedJob(id);
  const artifacts = detail.artifacts || {};
  const logs = (await api(`/logs?job_id=${id}&limit=80`).catch(() => ({ logs: [] }))).logs || [];
  document.getElementById("job-detail").innerHTML = `
    <div class="panel-head">
      <h2>#${detail.id}: ${esc(detail.keyword)}</h2>
      <div class="toolbar" style="margin-bottom:0">
        ${statusBadge(detail.status)}
      </div>
    </div>
    <div class="panel-body grid">
      <div class="split"><span class="muted">Stage</span><strong>${esc(detail.stage)}</strong></div>
      <div class="split"><span class="muted">Elapsed</span><strong>${elapsedSince(detail.created_at, ["completed", "failed", "canceled", "cancelled"].includes(detail.status) ? detail.updated_at : null)}</strong></div>
      <div class="split"><span class="muted">Started</span><strong>${fmtDate(detail.started_at || detail.created_at)}</strong></div>
      <div class="split"><span class="muted">Upload Time</span><strong>${jobUploadTime(detail)}</strong></div>
      ${progressBar(detail.progress)}
      <div class="steps">${stages.map(([key, label]) => stepHtml(key, label, detail)).join("")}</div>
      ${jobControls(detail)}
      ${artifactSection(artifacts, detail.id)}
      ${detail.errors?.length ? `<div class="panel danger-zone"><div class="panel-head"><h3>Errors</h3></div><div class="panel-body">${detail.errors.map(e => `<p><strong>${esc(e.error_type)}</strong> ${esc(e.error_message)}</p>`).join("")}</div></div>` : ""}
      <div class="logbox">${renderLogLines(logs.reverse())}</div>
    </div>
  `;
}

function markSelectedJob(id) {
  document.querySelectorAll("[data-job]").forEach(row => {
    row.classList.toggle("selected", String(row.dataset.job) === String(id));
  });
}

function jobControls(job) {
  const status = job.status || "";
  const canPause = ["pending", "processing", "retrying"].includes(status);
  const canResume = canPause;
  const canCancel = ["pending", "processing", "retrying", "paused"].includes(status);
  const canRetry = ["failed", "canceled", "cancelled"].includes(status);
  const buttons = [];

  if (canPause) buttons.push(`<button class="btn" data-job-action="pause" data-id="${job.id}">Pause</button>`);
  if (canResume) buttons.push(`<button class="btn" data-job-action="resume" data-id="${job.id}">Resume</button>`);
  if (canRetry) buttons.push(`<button class="btn" data-job-action="retry" data-id="${job.id}">Retry</button>`);
  if (canCancel) buttons.push(`<button class="btn danger" data-job-action="cancel" data-id="${job.id}">Cancel</button>`);

  return buttons.length ? `<div class="toolbar">${buttons.join("")}</div>` : "";
}

function stepHtml(key, label, job) {
  const current = stages.findIndex(s => s[0] === job.stage);
  const idx = stages.findIndex(s => s[0] === key);
  let cls = "";
  if ((job.status === "failed" || job.status === "canceled" || job.status === "cancelled") && key === job.stage) cls = "failed";
  else if (idx < current || job.status === "completed") cls = "done";
  else if (idx === current) cls = "active";
  return `<div class="step ${cls}">${esc(label)}</div>`;
}

function artifactSection(a, jobId) {
  const images = [
    ["U1 Hero", a.image_u1 || a.hero_image_url || a.midjourney_image_url],
    ["U2 Variant", a.image_u2 || a.midjourney_image_url_2],
    ["Pinterest Pin", a.pinterest_pin_path ? `/${a.pinterest_pin_path}` : a.pin_url],
  ].filter(x => x[1]);
  const article = a.wp_post_url || a.article_html || a.article_title;
  if (!images.length && !article) return `<div class="empty">No artifacts yet.</div>`;
  const articlePreviewOpen = appState.openArticlePreviews.has(String(jobId)) ? " open" : "";
  return `
    ${images.length ? `<div class="artifact-grid">${images.map(([name, url]) => `<a class="artifact" href="${esc(url)}" target="_blank"><img src="${esc(url)}" alt="${esc(name)}"><div>${esc(name)}</div></a>`).join("")}</div>` : ""}
    ${a.wp_post_url ? `<a class="btn primary" href="${esc(a.wp_post_url)}" target="_blank">Open WordPress Post</a>` : ""}
    ${a.article_html ? `<details class="article-preview-panel" data-article-preview="${esc(jobId)}"${articlePreviewOpen}><summary class="btn">Article Preview</summary><div class="panel-body">${a.article_html}</div></details>` : ""}
  `;
}

async function jobAction(action, id) {
  if (["cancel"].includes(action) && !confirm(`Confirm ${action} for job #${id}?`)) return;
  const res = await api(`/jobs/${id}/${action}`, { method: "POST", body: JSON.stringify({ reason: "Dashboard action" }) });
  toast(action === "retry" ? `Retry queued for job #${res.job_id}` : `Job #${id} ${res.status || res.action || action}`);
  await loadCore();
  filterJobs();
  await showJob(id);
}

async function renderNewBatch() {
  appState.websites = (await api("/websites").catch(() => ({ websites: [] }))).websites || [];
  appState.batchWebsiteReady = false;
  const suggested = (() => {
    try {
      return JSON.parse(localStorage.getItem("batchScheduleSettings") || "{}");
    } catch (_) {
      return {};
    }
  })();
  const suggestionText = [
    suggested.mode ? `Last mode: ${suggested.mode}` : "",
    suggested.keywords_per_day ? `${suggested.keywords_per_day}/day` : "",
    suggested.delay_between_jobs_hours !== undefined && suggested.delay_between_jobs_hours !== "" ? `${suggested.delay_between_jobs_hours}h delay` : "",
    suggested.start_time_each_day ? `starts ${suggested.start_time_each_day}` : "",
  ].filter(Boolean).join(" · ");
  app.innerHTML = `
    <div class="grid wide-right">
      <section class="panel">
        <div class="panel-head"><h2>Batch Settings</h2></div>
        <div class="panel-body">
          <label class="field">Target Website <span class="required">*</span></label>
          <select id="batch-site" required><option value="">Select website</option>${appState.websites.map(w => `<option value="${w.id}">${esc(w.name)} - ${esc(w.base_url)}</option>`).join("")}</select>
          <p class="field-help">Choose where this batch will publish.</p>
          <div id="batch-site-status" class="form-message info">Checking selected website...</div>
          ${suggestionText ? `<div class="form-message info compact">Suggested from last batch: ${esc(suggestionText)}</div>` : ""}
          <div class="form-row" style="margin-top:12px"><div><label class="field">Batch Name</label><input id="batch-name" placeholder="Optional campaign name"><p class="field-help">Used only to identify this batch later.</p></div><div><label class="field">Template</label><select><option>Default article pipeline</option></select><p class="field-help">Keeps the current article generation workflow.</p></div></div>
          <label class="field">Distribution Mode <span class="required">*</span></label>
          <select id="batch-distribution-mode" required>
            <option value="auto" selected>Auto Mode (recommended)</option>
            <option value="manual">Manual Mode</option>
          </select>
          <p class="field-help">Auto spreads keywords evenly. Manual gives you exact control.</p>
          <div class="form-row">
            <div><label class="field">Start Date <span class="required">*</span></label><input id="batch-schedule-date" type="date" required placeholder="yyyy-mm-dd"><p class="field-help">First day jobs can start.</p></div>
            <div><label class="field">Start Time Each Day <span class="required">*</span></label><input id="batch-start-time" type="time" required placeholder="08:00"><p class="field-help">First publish slot for each scheduled day.</p></div>
          </div>
          <div id="auto-schedule-fields">
            <label class="field">Max Jobs Per Day <span class="tooltip" title="Optional cap. Leave empty and Auto Mode will choose a balanced daily volume.">?</span></label>
            <input id="batch-max-jobs-per-day" type="number" min="1" step="1" placeholder="Optional, e.g. 5">
            <p class="field-help">Optional. Auto Mode uses this as the maximum number of jobs for any day.</p>
          </div>
          <div id="manual-schedule-fields">
            <div class="form-row">
              <div><label class="field">Keywords Per Day <span class="required">*</span> <span class="tooltip" title="How many keywords can be scheduled on one day.">?</span></label><input id="batch-keywords-per-day" type="number" min="1" step="1" placeholder="Required in manual mode"><p class="field-help">Manual Mode requires the exact number of jobs allowed per day.</p></div>
              <div><label class="field">Delay Between Jobs <span class="required">*</span> <span class="tooltip" title="Time gap between each job. Choose no delay to run jobs back-to-back with a small safety gap.">?</span></label><select id="batch-delay-hours"><option value="">Select delay</option><option value="0">No delay (run jobs back-to-back)</option><option value="1">1 hour</option><option value="2">2 hours</option><option value="3">3 hours</option></select><p class="field-help">No delay still adds a small 10-second buffer to avoid collisions.</p></div>
            </div>
          </div>
          <div class="form-row">
            <div><label class="field">Timezone <span class="required">*</span></label><select id="batch-timezone" required><option value="">Select timezone</option><option value="Africa/Casablanca">Africa/Casablanca</option><option value="UTC">UTC</option><option value="America/New_York">America/New_York</option><option value="Europe/London">Europe/London</option></select><p class="field-help">Schedule timestamps are saved using this timezone.</p></div>
          </div>
          <div id="batch-delay-note" class="form-message info" hidden>Jobs will run continuously with a minimal 10-second gap.</div>
          <label class="field">Keywords <span class="required">*</span></label>
          <textarea id="batch-keywords" required placeholder="One keyword per line"></textarea>
          <p class="field-help">Paste keywords one per line or upload a CSV.</p>
          <div id="batch-submit-message" class="form-message" hidden></div>
          <div class="toolbar" style="margin-top:12px"><input id="csv-file" type="file" accept=".csv,text/csv"><button class="btn" id="preview-batch" type="button">Preview</button><button class="btn primary" id="submit-batch" type="button" disabled>Submit Batch</button></div>
        </div>
      </section>
      <section class="panel batch-preview-panel">
        <div class="panel-head"><h2>Preview</h2><span class="mini muted" id="estimate">No keywords</span></div>
        <div class="panel-body" id="batch-preview"><div class="empty">Paste keywords or upload a CSV.</div></div>
      </section>
    </div>
  `;
  document.getElementById("csv-file").addEventListener("change", importCsv);
  document.getElementById("preview-batch").addEventListener("click", previewBatch);
  document.getElementById("submit-batch").addEventListener("click", submitBatch);
  document.getElementById("batch-site").addEventListener("change", async () => {
    await checkBatchWebsite();
    updateBatchFormState();
  });
  ["batch-distribution-mode", "batch-schedule-date", "batch-start-time", "batch-max-jobs-per-day", "batch-keywords-per-day", "batch-delay-hours", "batch-timezone", "batch-keywords"].forEach(id => {
    document.getElementById(id)?.addEventListener("input", previewBatch);
    document.getElementById(id)?.addEventListener("change", previewBatch);
  });
  checkBatchWebsite().then(updateBatchFormState);
  previewBatch();
}

async function checkBatchWebsite() {
  const site = document.getElementById("batch-site");
  const status = document.getElementById("batch-site-status");
  const submit = document.getElementById("submit-batch");
  const websiteId = Number(site?.value || 0);
  if (!site || !status || !submit) return false;
  if (!websiteId) {
    appState.batchWebsiteReady = false;
    status.hidden = false;
    status.className = "form-message error";
    status.textContent = "Add or select a website before submitting.";
    updateBatchFormState();
    return false;
  }
  status.hidden = false;
  status.className = "form-message info";
  status.textContent = "Checking WordPress image upload access...";
  appState.batchWebsiteReady = false;
  updateBatchFormState();
  try {
    const res = await api(`/websites/${websiteId}/test`, { method: "POST" });
    if (!res.ok) {
      appState.batchWebsiteReady = false;
      status.className = "form-message error";
      status.textContent = res.message || "Selected website cannot upload images.";
      updateBatchFormState();
      return false;
    }
    appState.batchWebsiteReady = true;
    status.className = "form-message success";
    status.textContent = res.message || "Website is ready.";
    updateBatchFormState();
    return true;
  } catch (error) {
    appState.batchWebsiteReady = false;
    status.className = "form-message error";
    status.textContent = error.message || "Could not test selected website.";
    updateBatchFormState();
    return false;
  }
}

function keywords() {
  return document.getElementById("batch-keywords").value.split(/\r?\n|,/).map(x => x.trim()).filter(Boolean);
}

async function importCsv(e) {
  const file = e.target.files[0];
  if (!file) return;
  document.getElementById("batch-keywords").value = await file.text();
  previewBatch();
}

function previewBatch() {
  const list = keywords();
  const schedule = buildBatchSchedule(list);
  const mode = document.getElementById("batch-distribution-mode")?.value || "auto";
  const noDelay = mode === "manual" && Number(document.getElementById("batch-delay-hours")?.value) === 0;
  const perDayInput = document.getElementById("batch-keywords-per-day");
  const manualFields = document.getElementById("manual-schedule-fields");
  const autoFields = document.getElementById("auto-schedule-fields");
  const delayNote = document.getElementById("batch-delay-note");
  if (manualFields) manualFields.hidden = mode !== "manual";
  if (autoFields) autoFields.hidden = mode !== "auto";
  if (perDayInput) perDayInput.disabled = false;
  if (delayNote) delayNote.hidden = !noDelay;
  const days = schedule.length ? new Set(schedule.map(item => item.scheduled_at.slice(0, 10))).size : 0;
  const estimate = mode === "auto"
    ? `${list.length} jobs evenly distributed${days ? ` over ${days} day${days === 1 ? "" : "s"}` : ""}`
    : noDelay
      ? `${list.length} jobs back-to-back`
      : `${list.length} jobs${days ? ` over ${days} day${days === 1 ? "" : "s"}` : ""}`;
  document.getElementById("estimate").textContent = list.length ? estimate : "No keywords";
  document.getElementById("batch-preview").innerHTML = list.length
    ? `<ol class="batch-preview-list">${list.map((keyword, index) => {
        const item = schedule[index];
        const timing = item
          ? `${item.scheduled_at.replace("T", " ")} ${item.timezone}`
          : "Add start date, time, and timezone to calculate schedule";
        return `<li><strong>${esc(keyword)}</strong><br><span class="mini muted">${esc(timing)}</span></li>`;
      }).join("")}</ol>`
    : `<div class="empty">No keywords detected.</div>`;
  updateBatchFormState();
}

function buildBatchSchedule(list) {
  const date = document.getElementById("batch-schedule-date")?.value;
  const startTime = document.getElementById("batch-start-time")?.value;
  const timezone = document.getElementById("batch-timezone")?.value;
  if (!list.length || !date || !startTime || !timezone) return [];
  const mode = document.getElementById("batch-distribution-mode")?.value || "auto";
  const manualPerDay = Number(document.getElementById("batch-keywords-per-day")?.value || 0);
  const manualDelayRaw = document.getElementById("batch-delay-hours")?.value;
  const maxJobsPerDay = Number(document.getElementById("batch-max-jobs-per-day")?.value || 0);
  const perDay = mode === "auto"
    ? calculateAutoKeywordsPerDay(list.length, maxJobsPerDay)
    : Math.max(1, manualPerDay);
  const delayHours = mode === "auto" ? 0 : Number(manualDelayRaw);
  if (mode === "manual" && (!manualPerDay || manualDelayRaw === "")) return [];
  const noDelay = delayHours === 0;
  const start = new Date(`${date}T${startTime}:00`);
  const autoDayCounts = mode === "auto" ? buildAutoDayCounts(list.length, maxJobsPerDay) : [];
  let dayOffset = 0;
  let slot = 0;
  return list.map((keyword, index) => {
    if (mode === "auto") {
      let cursor = index;
      dayOffset = 0;
      for (const count of autoDayCounts) {
        if (cursor < count) {
          slot = cursor;
          break;
        }
        cursor -= count;
        dayOffset += 1;
      }
    } else {
      dayOffset = Math.floor(index / perDay);
      slot = index % perDay;
    }
    const scheduled = new Date(start.getTime());
    scheduled.setDate(start.getDate() + dayOffset);
    if (noDelay) {
      scheduled.setSeconds(start.getSeconds() + (slot * 10), 0);
    } else {
      scheduled.setHours(start.getHours() + (slot * delayHours), start.getMinutes(), 0, 0);
    }
    const yyyy = scheduled.getFullYear();
    const mm = String(scheduled.getMonth() + 1).padStart(2, "0");
    const dd = String(scheduled.getDate()).padStart(2, "0");
    const hh = String(scheduled.getHours()).padStart(2, "0");
    const mi = String(scheduled.getMinutes()).padStart(2, "0");
    const ss = String(scheduled.getSeconds()).padStart(2, "0");
    return { keyword, scheduled_at: `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}`, timezone };
  });
}

function calculateAutoKeywordsPerDay(totalKeywords, maxJobsPerDay) {
  if (!totalKeywords) return 0;
  return Math.max(...buildAutoDayCounts(totalKeywords, maxJobsPerDay));
}

function buildAutoDayCounts(totalKeywords, maxJobsPerDay) {
  if (!totalKeywords) return [];
  const cap = maxJobsPerDay > 0 ? Math.max(1, Math.min(totalKeywords, maxJobsPerDay)) : 10;
  const days = Math.max(1, Math.ceil(totalKeywords / cap));
  const base = Math.floor(totalKeywords / days);
  const extra = totalKeywords % days;
  return Array.from({ length: days }, (_, index) => base + (index < extra ? 1 : 0));
}

function getBatchValidationError() {
  const list = keywords();
  const mode = document.getElementById("batch-distribution-mode")?.value || "auto";
  const websiteId = Number(document.getElementById("batch-site")?.value || 0);
  const date = document.getElementById("batch-schedule-date")?.value;
  const startTime = document.getElementById("batch-start-time")?.value;
  const timezone = document.getElementById("batch-timezone")?.value;
  if (!websiteId) return "Select a target website.";
  if (!appState.batchWebsiteReady) return "Wait until the selected website is verified.";
  if (!date) return "Choose a start date.";
  if (!startTime) return "Choose a start time.";
  if (!timezone) return "Choose a timezone.";
  if (!list.length) return "Enter at least one keyword.";
  if (mode === "manual") {
    if (!Number(document.getElementById("batch-keywords-per-day")?.value || 0)) return "Enter keywords per day.";
    if ((document.getElementById("batch-delay-hours")?.value || "") === "") return "Select delay between jobs.";
  }
  return "";
}

function updateBatchFormState() {
  const submit = document.getElementById("submit-batch");
  if (!submit) return;
  const error = getBatchValidationError();
  submit.disabled = Boolean(error);
  submit.title = error || "Submit batch";
}

async function submitBatch() {
  const list = keywords();
  const websiteId = Number(document.getElementById("batch-site").value || 0);
  const msg = document.getElementById("batch-submit-message");
  const btn = document.getElementById("submit-batch");
  const showMessage = (kind, text) => {
    msg.hidden = false;
    msg.className = `form-message ${kind}`;
    msg.textContent = text;
  };
  msg.hidden = true;
  const validationError = getBatchValidationError();
  if (validationError) {
    showMessage("error", validationError);
    return;
  }
  if (!(await checkBatchWebsite())) {
    showMessage("error", "Fix the selected website credentials before submitting this batch.");
    return;
  }
  const mode = document.getElementById("batch-distribution-mode").value;
  const maxJobsPerDay = Number(document.getElementById("batch-max-jobs-per-day").value || 0);
  const autoPerDay = calculateAutoKeywordsPerDay(list.length, maxJobsPerDay);
  const keywordsPerDay = mode === "auto" ? autoPerDay : Number(document.getElementById("batch-keywords-per-day").value);
  const delayHours = mode === "auto" ? 0 : Number(document.getElementById("batch-delay-hours").value);
  const startDate = document.getElementById("batch-schedule-date").value;
  const startTime = document.getElementById("batch-start-time").value;
  const timezone = document.getElementById("batch-timezone").value;
  btn.disabled = true;
  btn.textContent = "Checking...";
  showMessage("info", "Checking website credentials before queueing the batch...");
  try {
    localStorage.setItem("batchScheduleSettings", JSON.stringify({
      mode,
      keywords_per_day: keywordsPerDay,
      delay_between_jobs_hours: delayHours,
      start_time_each_day: startTime,
      timezone,
    }));
    const res = await api("/generate", {
      method: "POST",
      body: JSON.stringify({
        website_id: websiteId,
        batch_name: document.getElementById("batch-name").value,
        keywords: list,
        distribution_mode: mode,
        max_jobs_per_day: maxJobsPerDay || null,
        scheduled_time: `${startDate}T${startTime}`,
        schedule_start_date: startDate,
        keywords_per_day: keywordsPerDay,
        delay_between_jobs_hours: delayHours,
        start_time_each_day: startTime,
        timezone,
      })
    });
    showMessage("success", res.message || "Batch queued.");
    toast(res.message || "Batch queued.");
    setTimeout(() => navigate("/jobs-page"), 650);
  } catch (error) {
    showMessage("error", error.message || "Batch could not be submitted.");
    toast(error.message || "Batch could not be submitted.");
  } finally {
    btn.textContent = "Submit Batch";
    updateBatchFormState();
  }
}

async function renderWebsites() {
  document.querySelectorAll("body > .action-menu-panel").forEach(item => item.remove());
  appState.websites = (await api("/websites").catch(() => ({ websites: [] }))).websites || [];
  appState.pinTemplates = (await api("/pin-templates").catch(() => ({ templates: [] }))).templates || [];
  const templateOptions = appState.pinTemplates.map(t => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join("");
  const templateLabel = id => (appState.pinTemplates.find(t => t.id === id)?.label || id || "Default");
  const editingSite = appState.websites.find(w => String(w.id) === String(appState.editingWebsiteId));
  const showWebsiteEditor = appState.websiteEditorOpen || !!editingSite;
  const previewTemplate = editingSite?.pin_template || appState.pinTemplates[0]?.id || "";
  const previewUrl = id => `/pin-templates/${encodeURIComponent(id || previewTemplate)}/preview`;
  app.innerHTML = `
    <div class="grid ${showWebsiteEditor ? "wide-left" : ""}">
      <section class="panel">
        <div class="panel-head"><h2>Websites</h2><div class="toolbar"><span class="mini muted">${appState.websites.length} saved</span><button class="btn primary" id="add-website">Add Website</button></div></div>
        <div class="table-wrap"><table class="websites-table"><thead><tr><th>Name</th><th>URL</th><th>User</th><th>Pin Template</th><th>Post Status</th><th>Categories</th><th>Added</th><th>Actions</th></tr></thead><tbody>${appState.websites.map(w => `<tr><td><strong>${esc(w.name)}</strong></td><td>${esc(w.base_url)}</td><td>${esc(w.username)}</td><td>${esc(templateLabel(w.pin_template))}</td><td>${esc((w.publish_status || "draft").toUpperCase())}</td><td><strong>${Number(w.category_count || 0)}</strong><br><span class="mini muted">${w.categories_synced_at ? `synced ${fmtDate(w.categories_synced_at)}` : "not synced"}</span></td><td>${fmtDate(w.created_at)}</td><td><div class="action-menu"><button type="button" class="icon-btn action-menu-toggle" data-action-menu="${w.id}" aria-label="Website actions" aria-expanded="false">...</button><div class="action-menu-panel" data-action-menu-panel="${w.id}"><button type="button" data-site-edit="${w.id}">Edit</button><button type="button" data-site-test="${w.id}">Test</button><button type="button" data-site-sync-categories="${w.id}">Sync Categories</button><button type="button" class="danger" data-site-delete="${w.id}">Delete</button></div></div></td></tr>`).join("") || `<tr><td colspan="8"><div class="empty">No websites yet.</div></td></tr>`}</tbody></table></div>
      </section>
      ${showWebsiteEditor ? `
      <section class="panel">
        <div class="panel-head"><h2>${editingSite ? "Edit Website" : "Add Website"}</h2>${editingSite ? `<span class="mini muted">#${editingSite.id}</span>` : ""}</div>
        <div class="panel-body">
          <label class="field">Name</label><input id="site-name" value="${esc(editingSite?.name || "")}">
          <label class="field" style="margin-top:10px">Base URL</label><input id="site-url" placeholder="https://example.com" value="${esc(editingSite?.base_url || "")}">
          <label class="field" style="margin-top:10px">Username</label><input id="site-user" value="${esc(editingSite?.username || "")}">
          <label class="field" style="margin-top:10px">App Password</label><input id="site-pass" type="password" placeholder="${editingSite ? "Leave blank to keep existing password" : ""}">
          <label class="field" style="margin-top:10px">WordPress Post Status</label>
          <select id="site-publish-status">
            <option value="draft">Draft</option>
            <option value="publish">Publish</option>
          </select>
          <label class="field" style="margin-top:10px">Pinterest Pin Template</label><select id="site-pin-template">${templateOptions}</select>
          <div class="template-style-editor">
            <label class="field">Template Style</label>
            <label class="field" style="margin-top:8px">Font</label>
            <select id="pin-font-family">${pinFontSelectOptions()}</select>
            <div class="color-grid">
              <label class="color-field">
                <span>Band background</span>
                <input id="pin-band-color" type="color" value="#ff585d">
                <code data-value-for="pin-band-color">#ff585d</code>
              </label>
              <label class="color-field">
                <span>Font color</span>
                <input id="pin-font-color" type="color" value="#ffffff">
                <code data-value-for="pin-font-color">#ffffff</code>
              </label>
            </div>
            <label class="field" style="margin-top:12px">Subtitle</label>
            <input id="pin-badge-text" placeholder="easy recipe">
            <select id="pin-badge-font-family">${pinFontSelectOptions()}</select>
            <div class="color-grid" style="margin-top:10px">
              <label class="color-field">
                <span>Subtitle background</span>
                <input id="pin-badge-bg" type="color" value="#ffffff">
                <code data-value-for="pin-badge-bg">#ffffff</code>
              </label>
              <label class="color-field">
                <span>Subtitle font color</span>
                <input id="pin-badge-fill" type="color" value="#111111">
                <code data-value-for="pin-badge-fill">#111111</code>
              </label>
            </div>
            <button class="btn" id="save-pin-template-style" type="button">Save Website Template Style</button>
          </div>
          <div class="toolbar" style="margin-top:10px">
            <a class="btn" id="open-pin-template-preview" href="${esc(previewUrl(previewTemplate))}" target="_blank" rel="noopener">Open Preview</a>
          </div>
          <a id="pin-template-preview-link" href="${esc(previewUrl(previewTemplate))}" target="_blank" rel="noopener">
            <img id="pin-template-preview-img" src="${esc(previewUrl(previewTemplate))}" alt="Pinterest pin template preview" style="width:100%; max-width:220px; aspect-ratio:2/3; object-fit:cover; margin-top:12px; border:1px solid var(--border); border-radius:8px; box-shadow:var(--shadow-sm);">
          </a>
          <div class="toolbar" style="margin-top:14px">
            <button class="btn primary" id="save-site">${editingSite ? "Update Website" : "Save Website"}</button>
            <button class="btn" id="cancel-site-edit">Cancel</button>
          </div>
        </div>
      </section>
      ` : ""}
    </div>
  `;
  document.getElementById("add-website").addEventListener("click", () => {
    appState.editingWebsiteId = null;
    appState.websiteEditorOpen = true;
    renderWebsites();
  });
  if (showWebsiteEditor) {
    if (editingSite) document.getElementById("site-pin-template").value = editingSite.pin_template || "";
    document.getElementById("site-publish-status").value = editingSite?.publish_status || "draft";
    updatePinTemplatePreview();
    document.getElementById("save-site").addEventListener("click", saveWebsite);
    document.getElementById("site-pin-template").addEventListener("change", () => {
      updatePinTemplatePreview();
    });
    document.getElementById("save-pin-template-style").addEventListener("click", savePinTemplateStyle);
    ["pin-band-color", "pin-font-color", "pin-font-family", "pin-badge-text", "pin-badge-font-family", "pin-badge-bg", "pin-badge-fill"].forEach(id => {
      document.getElementById(id).addEventListener("input", updateTemplateColorLabels);
    });
    document.getElementById("cancel-site-edit")?.addEventListener("click", () => {
      appState.editingWebsiteId = null;
      appState.websiteEditorOpen = false;
      renderWebsites();
    });
  }
}

function pinTemplatePreviewUrl() {
  const templateId = activePinTemplateId();
  const editingSite = appState.websites.find(w => String(w.id) === String(appState.editingWebsiteId));
  if (appState.editingWebsiteId && editingSite && valOrEmpty("site-pin-template") === (editingSite.pin_template || "")) {
    return `/websites/${encodeURIComponent(appState.editingWebsiteId)}/pin-template-preview`;
  }
  return `/pin-templates/${encodeURIComponent(templateId)}/preview`;
}

function updatePinTemplatePreview() {
  const url = pinTemplatePreviewUrl();
  const previewUrl = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
  const img = document.getElementById("pin-template-preview-img");
  const link = document.getElementById("pin-template-preview-link");
  const open = document.getElementById("open-pin-template-preview");
  if (img) img.src = previewUrl;
  if (link) link.href = previewUrl;
  if (open) open.href = previewUrl;
  loadPinTemplateStyle();
}

function updateTemplateColorLabels() {
  document.querySelectorAll("[data-value-for]").forEach(label => {
    const input = document.getElementById(label.dataset.valueFor);
    if (input) label.textContent = input.type === "checkbox" ? (input.checked ? "on" : "off") : input.value;
  });
}

function activePinTemplateId() {
  return valOrEmpty("template-admin-select") || valOrEmpty("site-pin-template") || appState.pinTemplates[0]?.id || "";
}

function valOrEmpty(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : "";
}

function setValue(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value;
}

function setChecked(id, value) {
  const el = document.getElementById(id);
  if (el) el.checked = !!value;
}

function checked(id) {
  return !!document.getElementById(id)?.checked;
}

async function loadPinTemplateStyle() {
  const templateId = activePinTemplateId();
  if (!templateId) return;
  const requestId = ++appState.pinStyleRequestId;
  const editingSite = appState.websites.find(w => String(w.id) === String(appState.editingWebsiteId));
  const styleUrl = appState.editingWebsiteId && editingSite && valOrEmpty("site-pin-template") === (editingSite.pin_template || "")
    ? `/websites/${encodeURIComponent(appState.editingWebsiteId)}/pin-template-style`
    : `/pin-templates/${encodeURIComponent(templateId)}/style`;
  const style = await api(styleUrl).catch(() => null);
  if (!style || requestId !== appState.pinStyleRequestId || templateId !== activePinTemplateId()) return;
  setValue("pin-band-color", style.band_background || "#ff585d");
  setValue("pin-band-border-color", style.band_border_color || "#ffffff");
  setValue("pin-band-border-width", style.band_border_width || 0);
  setValue("pin-band-radius", style.band_radius || 0);
  setValue("pin-font-color", style.font_color || "#ffffff");
  setValue("pin-font-family", style.font_family || "");
  setValue("pin-font-size-max", style.font_size_max || 92);
  setValue("pin-font-size-min", style.font_size_min || 44);
  setValue("pin-max-lines", style.max_lines || 2);
  setValue("pin-max-words", style.max_words || 8);
  setChecked("pin-uppercase", style.uppercase !== false);
  setValue("pin-stroke-color", style.stroke_fill || "#111111");
  setValue("pin-stroke-width", style.stroke_width || 0);
  setValue("pin-shadow-color", style.shadow_fill || "#111111");
  setChecked("pin-badge-enabled", !!style.badge_enabled);
  setValue("pin-badge-text", style.badge_text || "");
  setValue("pin-badge-font-family", style.badge_font_family || style.font_family || "");
  setValue("pin-badge-bg", style.badge_background || "#ffffff");
  setValue("pin-badge-fill", style.badge_fill || "#111111");
  setValue("pin-badge-border", style.badge_border_color || "#111111");
  setValue("pin-badge-font-size", style.badge_font_size || 34);
  setValue("pin-badge-width", style.badge_width || 450);
  setValue("pin-badge-height", style.badge_height || 56);
  setValue("pin-badge-radius", style.badge_radius || 14);
  setChecked("pin-accent-enabled", !!style.accent_enabled);
  setValue("pin-accent-text", style.accent_text || "");
  setValue("pin-accent-fill", style.accent_fill || "#ffd21a");
  setValue("pin-accent-stroke", style.accent_stroke_fill || "#111111");
  setValue("pin-accent-font-size", style.accent_font_size || 116);
  updateTemplateColorLabels();
}

async function savePinTemplateStyle() {
  const templateId = activePinTemplateId();
  if (!templateId) return toast("Choose a pin template first.");
  const payload = {};
  payload.template_id = templateId;
  const addValue = (field, id) => {
    if (document.getElementById(id)) payload[field] = valOrEmpty(id) || undefined;
  };
  const addNumber = (field, id) => {
    if (document.getElementById(id)) payload[field] = Number(valOrEmpty(id) || 0);
  };
  const addBoolean = (field, id) => {
    if (document.getElementById(id)) payload[field] = checked(id);
  };
  addValue("band_background", "pin-band-color");
  addValue("band_border_color", "pin-band-border-color");
  addNumber("band_border_width", "pin-band-border-width");
  addNumber("band_radius", "pin-band-radius");
  addValue("font_color", "pin-font-color");
  addValue("font_family", "pin-font-family");
  addNumber("font_size_max", "pin-font-size-max");
  addNumber("font_size_min", "pin-font-size-min");
  addNumber("max_lines", "pin-max-lines");
  addNumber("max_words", "pin-max-words");
  addBoolean("uppercase", "pin-uppercase");
  addValue("stroke_fill", "pin-stroke-color");
  addNumber("stroke_width", "pin-stroke-width");
  addValue("shadow_fill", "pin-shadow-color");
  addBoolean("badge_enabled", "pin-badge-enabled");
  addValue("badge_text", "pin-badge-text");
  addValue("badge_font_family", "pin-badge-font-family");
  addValue("badge_background", "pin-badge-bg");
  addValue("badge_fill", "pin-badge-fill");
  addValue("badge_border_color", "pin-badge-border");
  addNumber("badge_font_size", "pin-badge-font-size");
  addNumber("badge_width", "pin-badge-width");
  addNumber("badge_height", "pin-badge-height");
  addNumber("badge_radius", "pin-badge-radius");
  addBoolean("accent_enabled", "pin-accent-enabled");
  addValue("accent_text", "pin-accent-text");
  addValue("accent_fill", "pin-accent-fill");
  addValue("accent_stroke_fill", "pin-accent-stroke");
  addNumber("accent_font_size", "pin-accent-font-size");
  const saveUrl = appState.editingWebsiteId && valOrEmpty("site-pin-template")
    ? `/websites/${encodeURIComponent(appState.editingWebsiteId)}/pin-template-style`
    : `/pin-templates/${encodeURIComponent(templateId)}/style`;
  await api(saveUrl, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  toast(appState.editingWebsiteId ? "Website template style saved." : "Template saved.");
  const freshUrl = `${pinTemplatePreviewUrl()}?refresh=true&t=${Date.now()}`;
  const img = document.getElementById("pin-template-preview-img");
  const link = document.getElementById("pin-template-preview-link");
  const open = document.getElementById("open-pin-template-preview");
  if (img) img.src = freshUrl;
  if (link) link.href = freshUrl;
  if (open) open.href = freshUrl;
}

function pinTemplateEditorFields() {
  return `
    <div class="template-style-editor template-admin-editor">
      <div class="form-row">
        <label class="color-field"><span>Band background</span><input id="pin-band-color" type="color" value="#ff585d"><code data-value-for="pin-band-color">#ff585d</code></label>
        <label class="color-field"><span>Band border</span><input id="pin-band-border-color" type="color" value="#ffffff"><code data-value-for="pin-band-border-color">#ffffff</code></label>
      </div>
      <div class="form-row">
        <label class="color-field"><span>Font color</span><input id="pin-font-color" type="color" value="#ffffff"><code data-value-for="pin-font-color">#ffffff</code></label>
        <label class="color-field"><span>Text stroke</span><input id="pin-stroke-color" type="color" value="#111111"><code data-value-for="pin-stroke-color">#111111</code></label>
      </div>
      <div class="form-row">
        <label class="field">Font family<input id="pin-font-family" placeholder="Lilita One"></label>
        <label class="field">Shadow color<input id="pin-shadow-color" type="color" value="#111111"></label>
      </div>
      <div class="form-row">
        <label class="field">Max font size<input id="pin-font-size-max" type="number" min="24" max="180"></label>
        <label class="field">Min font size<input id="pin-font-size-min" type="number" min="18" max="120"></label>
      </div>
      <div class="form-row">
        <label class="field">Max lines<input id="pin-max-lines" type="number" min="1" max="4"></label>
        <label class="field">Max words<input id="pin-max-words" type="number" min="1" max="16"></label>
      </div>
      <div class="form-row">
        <label class="field">Stroke width<input id="pin-stroke-width" type="number" min="0" max="12"></label>
        <label class="field">Band border width<input id="pin-band-border-width" type="number" min="0" max="24"></label>
      </div>
      <div class="form-row">
        <label class="field">Band radius<input id="pin-band-radius" type="number" min="0" max="120"></label>
        <label class="field checkbox-field"><input id="pin-uppercase" type="checkbox"> Uppercase title</label>
      </div>
      <hr class="soft-divider">
      <div class="form-row">
        <label class="field checkbox-field"><input id="pin-badge-enabled" type="checkbox"> Show badge</label>
        <label class="field">Badge text<input id="pin-badge-text" placeholder="easy recipe"></label>
      </div>
      <div class="form-row">
        <label class="color-field"><span>Badge background</span><input id="pin-badge-bg" type="color" value="#ffffff"><code data-value-for="pin-badge-bg">#ffffff</code></label>
        <label class="color-field"><span>Badge text color</span><input id="pin-badge-fill" type="color" value="#111111"><code data-value-for="pin-badge-fill">#111111</code></label>
      </div>
      <div class="form-row">
        <label class="color-field"><span>Badge border</span><input id="pin-badge-border" type="color" value="#111111"><code data-value-for="pin-badge-border">#111111</code></label>
        <label class="field">Badge font size<input id="pin-badge-font-size" type="number" min="12" max="90"></label>
      </div>
      <div class="form-row">
        <label class="field">Badge width<input id="pin-badge-width" type="number" min="80" max="900"></label>
        <label class="field">Badge height<input id="pin-badge-height" type="number" min="24" max="140"></label>
      </div>
      <div class="form-row">
        <label class="field">Badge radius<input id="pin-badge-radius" type="number" min="0" max="80"></label>
      </div>
      <hr class="soft-divider">
      <div class="form-row">
        <label class="field checkbox-field"><input id="pin-accent-enabled" type="checkbox"> Show accent text</label>
        <label class="field">Accent text<input id="pin-accent-text" placeholder="Delicious"></label>
      </div>
      <div class="form-row">
        <label class="color-field"><span>Accent color</span><input id="pin-accent-fill" type="color" value="#ffd21a"><code data-value-for="pin-accent-fill">#ffd21a</code></label>
        <label class="color-field"><span>Accent stroke</span><input id="pin-accent-stroke" type="color" value="#111111"><code data-value-for="pin-accent-stroke">#111111</code></label>
      </div>
      <label class="field">Accent font size<input id="pin-accent-font-size" type="number" min="24" max="220"></label>
    </div>
  `;
}

async function renderPinTemplates() {
  appState.pinTemplates = (await api("/pin-templates").catch(() => ({ templates: [] }))).templates || [];
  const options = appState.pinTemplates.map(t => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join("");
  const current = appState.pinTemplates[0]?.id || "";
  app.innerHTML = `
    <div class="grid wide-left">
      <section class="panel">
        <div class="panel-head"><h2>Template Editor</h2><span class="mini muted">${appState.pinTemplates.length} templates</span></div>
        <div class="panel-body">
          <label class="field">Choose Template</label>
          <select id="template-admin-select">${options}</select>
          ${pinTemplateEditorFields()}
          <div class="toolbar" style="margin-top:14px">
            <button class="btn primary" id="save-template-admin-style">Save Template</button>
            <a class="btn" id="open-pin-template-preview" href="/pin-templates/${encodeURIComponent(current)}/preview" target="_blank" rel="noopener">Open Preview</a>
          </div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Preview</h2><button class="btn" id="refresh-template-preview">Refresh</button></div>
        <div class="panel-body preview-stage">
          <a id="pin-template-preview-link" href="/pin-templates/${encodeURIComponent(current)}/preview" target="_blank" rel="noopener">
            <img id="pin-template-preview-img" src="/pin-templates/${encodeURIComponent(current)}/preview" alt="Pinterest pin template preview" class="template-preview-large">
          </a>
        </div>
      </section>
    </div>
  `;
  if (current) document.getElementById("template-admin-select").value = current;
  updatePinTemplatePreview();
  document.getElementById("template-admin-select").addEventListener("change", updatePinTemplatePreview);
  document.getElementById("save-template-admin-style").addEventListener("click", savePinTemplateStyle);
  document.getElementById("refresh-template-preview").addEventListener("click", () => {
    const url = `${pinTemplatePreviewUrl()}?refresh=true&t=${Date.now()}`;
    document.getElementById("pin-template-preview-img").src = url;
    document.getElementById("pin-template-preview-link").href = url;
    document.getElementById("open-pin-template-preview").href = url;
  });
  document.querySelectorAll(".template-admin-editor input").forEach(input => input.addEventListener("input", updateTemplateColorLabels));
}

async function saveWebsite() {
  const payload = {
    name: val("site-name"),
    base_url: val("site-url"),
    username: val("site-user"),
    pin_template: val("site-pin-template"),
    publish_status: val("site-publish-status"),
  };
  const password = val("site-pass");
  if (password || !appState.editingWebsiteId) payload.password = password;

  if (appState.editingWebsiteId) {
    await api(`/websites/${appState.editingWebsiteId}`, { method: "PUT", body: JSON.stringify(payload) });
    toast("Website updated.");
  } else {
    await api("/websites", { method: "POST", body: JSON.stringify(payload) });
    toast("Website saved.");
  }
  appState.editingWebsiteId = null;
  appState.websiteEditorOpen = false;
  renderWebsites();
}

async function renderApiKeys() {
  const keys = (await api("/api-keys").catch(() => ({ keys: [] }))).keys || [];
  app.innerHTML = `<div class="grid cols-2">${keys.map(k => `
    <section class="panel">
      <div class="panel-head"><h2>${esc(k.service)}</h2>${statusBadge(k.configured ? "configured" : "missing")}</div>
      <div class="panel-body grid">
        <p class="muted">${esc(k.description)}</p>
        <div class="code">${esc(k.env_var)} = ${esc(k.masked || "not set")}</div>
        <input id="key-${k.id}" type="password" placeholder="Paste new value">
        <div class="toolbar"><button class="btn primary" data-key-save="${k.id}">Save</button><button class="btn" data-key-test="${k.id}">Test Connection</button></div>
        <div id="key-result-${k.id}" class="mini muted"></div>
      </div>
    </section>`).join("")}</div>`;
}

async function renderPrompts() {
  const prompts = (await api("/prompts").catch(() => ({ prompts: [] }))).prompts || [];
  app.innerHTML = `<div class="grid cols-2">${prompts.map(p => `
    <section class="panel">
      <div class="panel-head"><h2>${esc(p.name)}</h2><span class="mini muted">${fmtDate(p.updated_at)}</span></div>
      <div class="panel-body">
        <p class="muted">${esc(p.description)}</p>
        <p class="mini muted">Variables: ${(p.variables || []).map(v => `{${esc(v)}}`).join(", ")}</p>
        <textarea id="prompt-${p.id}">${esc(p.content)}</textarea>
        <div class="toolbar" style="margin-top:10px"><button class="btn primary" data-prompt-save="${p.id}">Save</button><button class="btn" data-prompt-test="${p.id}">Test</button><button class="btn" data-prompt-history="${p.id}">History</button></div>
        <div id="prompt-result-${p.id}" class="logbox" style="display:none; min-height:100px"></div>
      </div>
    </section>`).join("")}</div>`;
}

async function renderLogs() {
  const [health, logs] = await Promise.all([api("/status").catch(() => ({})), api("/logs?limit=200").catch(() => ({ logs: [] }))]);
  app.innerHTML = `
    <div class="grid cols-4">
      ${metric("Celery", health.celery_status || "unknown", "worker")}
      ${metric("Redis", health.redis_status || "unknown", "broker")}
      ${metric("Database", health.db_status || "unknown", "SQLite")}
      ${metric("Queued", health.queued_jobs ?? 0, "pending jobs")}
    </div>
    <section class="panel" style="margin-top:16px">
      <div class="panel-head"><h2>Live Logs</h2><button class="btn" id="refresh-logs">Refresh</button></div>
      <div class="panel-body"><div class="logbox">${renderLogLines((logs.logs || []).reverse())}</div></div>
    </section>
  `;
  document.getElementById("refresh-logs").addEventListener("click", renderLogs);
}

function renderLogLines(logs) {
  if (!logs.length) return `<div class="empty">No logs yet.</div>`;
  return logs.map(l => `<div class="log-line log-${esc(l.level)}"><span>${fmtDate(l.created_at)}</span><span>${esc(l.level)}</span><span>${esc(l.service)}</span><span>${esc(l.message)}</span></div>`).join("");
}

async function renderSettings() {
  const settings = (await api("/settings").catch(() => ({ settings: {} }))).settings || {};
  app.innerHTML = `
    <div class="grid cols-2">
      ${settingsPanel("execution", settings.execution || {})}
      ${settingsPanel("storage", settings.storage || {})}
      ${settingsPanel("notifications", settings.notifications || {})}
      ${settingsPanel("security", settings.security || {})}
    </div>
    <section class="panel danger-zone" style="margin-top:16px">
      <div class="panel-head"><h2>Danger Zone</h2></div>
      <div class="panel-body toolbar">
        <button class="btn danger" data-danger="reset-stats">Reset Stats</button>
        <button class="btn" data-danger="export-data">Export Data</button>
        <button class="btn danger" data-danger="delete-all-jobs">Delete All Jobs</button>
      </div>
    </section>
  `;
}

function settingsPanel(section, data) {
  return `<section class="panel"><div class="panel-head"><h2>${esc(section)}</h2><button class="btn primary" data-settings-save="${esc(section)}">Save</button></div><div class="panel-body"><textarea id="settings-${esc(section)}" class="code">${esc(JSON.stringify(data, null, 2))}</textarea></div></section>`;
}

function val(id) { return document.getElementById(id).value.trim(); }

async function render() {
  clearInterval(appState.timer);
  renderNav();
  setTitle();
  app.innerHTML = `<div class="empty">Loading...</div>`;
  const path = routePath();
  try {
    if (path === "/") await renderDashboard();
    else if (path === "/jobs-page") await renderJobs();
    else if (path === "/new-batch") await renderNewBatch();
    else if (path === "/websites-page") await renderWebsites();
    else if (path === "/api-keys-page") await renderApiKeys();
    else if (path === "/prompts-page") await renderPrompts();
    else if (path === "/logs-page") await renderLogs();
    else if (path === "/settings-page") await renderSettings();
    attachPageEvents();
  } catch (e) {
    app.innerHTML = `<div class="panel"><div class="panel-body"><strong>Unable to load page.</strong><p class="muted">${esc(e.message)}</p></div></div>`;
  }
}

function attachPageEvents() {
  // Most controls are handled by delegated document-level events because tables
  // and detail panes are frequently re-rendered.
}

function startSocket() {
  const dot = document.getElementById("socket-dot");
  const label = document.getElementById("socket-label");
  try {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/jobs`);
    ws.onopen = () => { dot.className = "dot ok"; label.textContent = "Live"; };
    ws.onmessage = event => {
      const data = JSON.parse(event.data);
      appState.stats = data.stats;
      appState.logs = data.logs || [];
    };
    ws.onerror = () => { dot.className = "dot bad"; label.textContent = "Polling"; };
    ws.onclose = () => {
      dot.className = "dot";
      label.textContent = "Polling";
      setTimeout(startSocket, 5000);
    };
  } catch (_) {
    dot.className = "dot";
    label.textContent = "Polling";
  }
}

document.addEventListener("click", async e => {
  const articlePreview = e.target.closest("[data-article-preview]");
  if (articlePreview && e.target.closest("summary")) {
    setTimeout(() => {
      const id = String(articlePreview.dataset.articlePreview || "");
      if (!id) return;
      if (articlePreview.open) appState.openArticlePreviews.add(id);
      else appState.openArticlePreviews.delete(id);
    }, 0);
    return;
  }
  const actionMenu = e.target.closest("[data-action-menu]");
  if (actionMenu) {
    e.preventDefault();
    e.stopPropagation();
    const id = actionMenu.dataset.actionMenu;
    const panel = document.querySelector(`[data-action-menu-panel="${CSS.escape(id)}"]`);
    const isOpen = panel?.classList.contains("open");
    document.querySelectorAll(".action-menu-panel.open").forEach(item => item.classList.remove("open"));
    document.querySelectorAll("[data-action-menu][aria-expanded='true']").forEach(item => item.setAttribute("aria-expanded", "false"));
    if (panel && !isOpen) {
      document.body.appendChild(panel);
      panel.dataset.portalMenu = "true";
      const rect = actionMenu.getBoundingClientRect();
      const menuWidth = 210;
      const menuHeight = 188;
      const spaceBelow = window.innerHeight - rect.bottom;
      const top = spaceBelow >= menuHeight + 16 ? rect.bottom + 8 : rect.top - menuHeight - 8;
      const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, rect.right - menuWidth));
      panel.style.setProperty("--menu-top", `${Math.round(Math.max(12, top))}px`);
      panel.style.setProperty("--menu-left", `${Math.round(left)}px`);
      panel.classList.add("open");
      actionMenu.setAttribute("aria-expanded", "true");
    }
    return;
  }
  if (!e.target.closest(".action-menu-panel") && !e.target.closest("[data-action-menu]")) {
    document.querySelectorAll(".action-menu-panel.open").forEach(item => item.classList.remove("open"));
    document.querySelectorAll("[data-action-menu][aria-expanded='true']").forEach(item => item.setAttribute("aria-expanded", "false"));
  }
  if (e.target.closest("[data-job-checkbox]")) {
    updateSelectedJobsCount();
    return;
  }
  const route = e.target.closest("[data-route]");
  if (route) {
    e.preventDefault();
    navigate(route.dataset.route);
    return;
  }
  const job = e.target.closest("[data-job]");
  if (job) return showJob(job.dataset.job);
  const jobButton = e.target.closest("[data-job-action]");
  if (jobButton) return jobAction(jobButton.dataset.jobAction, jobButton.dataset.id);
  const refreshJob = e.target.closest("[data-refresh-job]");
  if (refreshJob) {
    await showJob(refreshJob.dataset.refreshJob);
    return toast("Job steps refreshed.");
  }
  const siteTest = e.target.closest("[data-site-test]");
  if (siteTest) {
    document.querySelectorAll(".action-menu-panel.open").forEach(item => item.classList.remove("open"));
    const res = await api(`/websites/${siteTest.dataset.siteTest}/test`, { method: "POST" });
    return toast(res.message || "Website tested.");
  }
  const siteSyncCategories = e.target.closest("[data-site-sync-categories]");
  if (siteSyncCategories) {
    document.querySelectorAll(".action-menu-panel.open").forEach(item => item.classList.remove("open"));
    siteSyncCategories.disabled = true;
    siteSyncCategories.textContent = "Syncing...";
    try {
      const res = await api(`/websites/${siteSyncCategories.dataset.siteSyncCategories}/sync-categories`, { method: "POST" });
      toast(res.message || "Categories synced.");
      return renderWebsites();
    } catch (error) {
      toast(error.message || "Category sync failed.");
      return;
    }
  }
  const siteEdit = e.target.closest("[data-site-edit]");
  if (siteEdit) {
    document.querySelectorAll(".action-menu-panel.open").forEach(item => item.classList.remove("open"));
    appState.editingWebsiteId = siteEdit.dataset.siteEdit;
    appState.websiteEditorOpen = true;
    return renderWebsites();
  }
  const siteDelete = e.target.closest("[data-site-delete]");
  if (siteDelete) {
    document.querySelectorAll(".action-menu-panel.open").forEach(item => item.classList.remove("open"));
    if (!confirm("Delete this website?")) return;
    await api(`/websites/${siteDelete.dataset.siteDelete}`, { method: "DELETE" });
    toast("Website deleted.");
    return renderWebsites();
  }
  const keySave = e.target.closest("[data-key-save]");
  if (keySave) {
    const id = keySave.dataset.keySave;
    await api(`/api-keys/${id}`, { method: "PUT", body: JSON.stringify({ value: val(`key-${id}`) }) });
    toast("API key saved.");
    return renderApiKeys();
  }
  const keyTest = e.target.closest("[data-key-test]");
  if (keyTest) {
    const id = keyTest.dataset.keyTest;
    const res = await api(`/api-keys/test/${id}`, { method: "POST" });
    document.getElementById(`key-result-${id}`).textContent = res.message;
    return;
  }
  const promptSave = e.target.closest("[data-prompt-save]");
  if (promptSave) {
    const id = promptSave.dataset.promptSave;
    await api(`/prompts/${id}`, { method: "PUT", body: JSON.stringify({ content: document.getElementById(`prompt-${id}`).value }) });
    return toast("Prompt saved.");
  }
  const promptTest = e.target.closest("[data-prompt-test]");
  if (promptTest) {
    const id = promptTest.dataset.promptTest;
    const res = await api(`/prompts/${id}/test`, { method: "POST", body: JSON.stringify({ keyword: "chocolate cake", website_name: "Demo Site", article_title: "Chocolate Cake", article_content: "Demo article content" }) });
    const box = document.getElementById(`prompt-result-${id}`);
    box.style.display = "block";
    box.textContent = res.output;
    return;
  }
  const promptHistory = e.target.closest("[data-prompt-history]");
  if (promptHistory) {
    const id = promptHistory.dataset.promptHistory;
    const res = await api(`/prompts/${id}/history`);
    const box = document.getElementById(`prompt-result-${id}`);
    box.style.display = "block";
    box.innerHTML = renderLogLines((res.history || []).map(h => ({ created_at: h.created_at, level: "info", service: "history", message: h.content.slice(0, 240) })));
    return;
  }
  const settingsSave = e.target.closest("[data-settings-save]");
  if (settingsSave) {
    const section = settingsSave.dataset.settingsSave;
    await api("/settings", { method: "PUT", body: JSON.stringify({ section, value: JSON.parse(document.getElementById(`settings-${section}`).value) }) });
    return toast("Settings saved.");
  }
  const danger = e.target.closest("[data-danger]");
  if (danger) {
    if (!confirm(`Run ${danger.dataset.danger}?`)) return;
    const res = await api(`/settings/danger/${danger.dataset.danger}`, { method: "POST" });
    toast(res.message || "Action complete.");
    return renderSettings();
  }
});
window.addEventListener("popstate", render);
document.getElementById("refresh-page")?.addEventListener("click", render);
render();
startSocket();
