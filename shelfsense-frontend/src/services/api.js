const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, options);
  } catch {
    throw new Error(`Cannot reach ShelfSense API at ${API_BASE}. Start the FastAPI server and check VITE_API_BASE_URL.`);
  }
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      message = body.detail || body.message || message;
    } catch {
      const body = await response.text();
      if (body) message = body;
    }
    throw new Error(message);
  }
  return response;
}

function buildQuery(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  });
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export async function getHealth() {
  if (DEMO_MODE) return { status: "demo", generic_enabled: false, video_enabled: false };
  return (await request("/health")).json();
}

export async function analyseShelfBatch(files, { category = "Juice", zoneId = "Z1", scanMode = "replace", autoTrack = true } = {}) {
  if (DEMO_MODE) throw new Error("Demo mode is enabled. Set VITE_DEMO_MODE=false and connect your FastAPI backend.");
  const form = new FormData();
  const list = Array.isArray(files) ? files : [files];
  list.forEach(f => form.append("files", f));
  return (await request(`/predict${buildQuery({ category, zone_id: zoneId, scan_mode: scanMode, auto_track: autoTrack })}`, {
    method: "POST",
    body: form,
  })).json();
}

export async function analyseVideo(file, { category = "Juice", zoneId = "Z1", scanMode = "replace", autoTrack = true, videoMode = "best_frame" } = {}) {
  if (DEMO_MODE) throw new Error("Demo mode is enabled. Set VITE_DEMO_MODE=false and connect your FastAPI backend.");
  const form = new FormData();
  form.append("file", file);
  return (await request(`/predict-video${buildQuery({ category, zone_id: zoneId, scan_mode: scanMode, auto_track: autoTrack, video_mode: videoMode })}`, {
    method: "POST",
    body: form,
  })).json();
}

export async function fetchStoreInventory({ category = "", zones = "", startDate = "", endDate = "" } = {}) {
  return (await request(`/store/inventory${buildQuery({ category, zones, start_date: startDate, end_date: endDate })}`)).json();
}

export async function fetchAudits({ limit = 50, category = "", zones = "", startDate = "", endDate = "" } = {}) {
  return (await request(`/audits${buildQuery({ limit, category, zones, start_date: startDate, end_date: endDate })}`)).json();
}

export async function resetAllAudits(resetZones = true) {
  return (await request(`/audits${buildQuery({ reset_zone_expectations: resetZones })}`, { method: "DELETE" })).json();
}

export async function fetchAuditDetail(auditId) {
  return (await request(`/audits/${encodeURIComponent(auditId)}?include_image=true`)).json();
}

export function auditImageUrl(auditId) {
  return `${API_BASE}/audits/${encodeURIComponent(auditId)}/image`;
}

export async function setAuditBaseline(auditId) {
  return (await request(`/audits/${encodeURIComponent(auditId)}/set-baseline`, { method: "POST" })).json();
}

export async function submitReplenishment(auditId, actions) {
  return (await request(`/audits/${encodeURIComponent(auditId)}/replenishment`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ actions }),
  })).json();
}

export async function fetchConfig() {
  return (await request("/config")).json();
}

export async function saveCategories(categories) {
  return (await request("/config/categories", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(categories),
  })).json();
}

export async function saveCatalogue(catalogue) {
  return (await request("/config/catalogue", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(catalogue),
  })).json();
}

export async function saveBusinessParams(params) {
  return (await request("/config/business", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  })).json();
}

export async function fetchAnalytics({ category = "", zones = "", startDate = "", endDate = "" } = {}) {
  return (await request(`/reports/analytics${buildQuery({ category, zones, start_date: startDate, end_date: endDate })}`)).json();
}

export async function fetchModelMetrics() {
  return (await request("/model/metrics")).json();
}

export async function uploadReferenceImage(file) {
  const form = new FormData();
  form.append("file", file);
  return (await request("/config/reference", { method: "POST", body: form })).json();
}

export async function deleteReferenceImage() {
  return (await request("/config/reference", { method: "DELETE" })).json();
}

export async function downloadExport(name) {
  const response = await request(`/exports/${encodeURIComponent(name)}`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
