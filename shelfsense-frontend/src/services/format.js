export const fmt = (value) => new Intl.NumberFormat("en-IN").format(Number(value || 0));
export const pct = (value) => `${Number(value || 0).toFixed(1)}%`;
export const money = (value, symbol = "₹") => {
  const safeSymbol = !symbol || String(symbol).includes("â") ? "₹" : symbol;
  return `${safeSymbol}${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(value || 0))}`;
};
export const shortDate = (value) => value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";

export const categoryLabel = (config, categoryId) => {
  const found = (config?.categories || []).find(c => c.id === categoryId);
  return found?.name || categoryId || "Chilled Beverages";
};

export const statusTone = (status = "") => {
  const s = String(status).toLowerCase();
  if (
    s.includes("stockout") ||
    s.includes("out of stock") ||
    s.includes("critical") ||
    s.includes("empty space") ||
    s.includes("empty shelf") ||
    s.includes("empty tier") ||
    s.includes("shelf gap")
  ) return "danger";
  if (s.includes("not configured") || s.includes("needs setup") || s.includes("low stock") || s.includes("pending") || s.includes("unverified") || s.includes("high") || s.includes("medium") || s.includes("uncertain")) return "warning";
  if (s.includes("healthy") || s.includes("no action") || s.includes("restocked") || s.includes("completed")) return "success";
  if (s.includes("review") || s.includes("potential") || s.includes("approved") || s.includes("overstock") || s.includes("excess") || s.includes("unknown")) return "info";
  return "neutral";
};

export const toCsv = (rows) => {
  if (!rows?.length) return "";
  const headers = Object.keys(rows[0]);
  const esc = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  return [headers.join(","), ...rows.map(row => headers.map(h => esc(row[h])).join(","))].join("\n");
};

export const downloadCsv = (rows, filename) => {
  if (!rows?.length) return;
  const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};
