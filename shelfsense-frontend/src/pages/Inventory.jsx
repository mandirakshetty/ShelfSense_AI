import { useEffect, useMemo, useState } from "react";
import { Search, Download, SlidersHorizontal, Boxes, Pencil, CheckCircle2, AlertCircle } from "lucide-react";
import StatusBadge from "../components/StatusBadge";
import EmptyState from "../components/EmptyState";
import CategoryZoneFilter, { getPeriodRange } from "../components/CategoryZoneFilter";
import { SkeletonTable } from "../components/Skeleton";
import { fmt, pct, downloadCsv } from "../services/format";
import { fetchStoreInventory, saveCatalogue } from "../services/api";

export default function Inventory({ storeInventory, search, config, onConfigSaved }) {
  const [category, setCategory] = useState(config?.categories?.[0]?.id || "Juice");
  const [selectedZones, setSelectedZones] = useState([]);
  const [period, setPeriod] = useState("all");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [filteredData, setFilteredData] = useState(null);
  const [loading, setLoading] = useState(false);

  const [viewLevel, setViewLevel] = useState("store");
  const [statusFilter, setStatusFilter] = useState("All");
  const [editing, setEditing] = useState(false);
  const [draftCat, setDraftCat] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const currency = config?.business_params?.currency_symbol || "₹";

  useEffect(() => {
    const cats = config?.categories || [];
    if (cats.length && category !== "All" && !cats.some((c) => c.id === category)) {
      setCategory(cats[0].id);
    }
  }, [config, category]);

  useEffect(() => {
    const { startDate, endDate } = getPeriodRange(period, customStart, customEnd);
    const zonesParam = selectedZones.length ? selectedZones.join(",") : "";
    let cancelled = false;
    setLoading(true);
    fetchStoreInventory({ category, zones: zonesParam, startDate, endDate })
      .then((res) => {
        if (!cancelled) setFilteredData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category, selectedZones, period, customStart, customEnd, storeInventory]);

  useEffect(() => {
    if (config?.catalogue) setDraftCat(JSON.parse(JSON.stringify(config.catalogue)));
  }, [config]);

  const activeData = filteredData || storeInventory;
  const productRows = activeData?.by_product || [];
  const zoneRows = activeData?.by_zone_item || [];

  const filteredRows = useMemo(() => {
    const base = viewLevel === "store" ? productRows : zoneRows;
    return base.filter((r) => {
      const zoneStr = viewLevel === "store" ? (r.zones || []).join(" ") : r.zone_id || "";
      const match = `${r.product} ${zoneStr} ${r.status}`.toLowerCase().includes(search.toLowerCase());
      const stOk = statusFilter === "All" || r.status === statusFilter;
      return match && stOk;
    });
  }, [viewLevel, productRows, zoneRows, search, statusFilter]);

  const updateProductField = (prod, field, val) => {
    setDraftCat((prev) => {
      const curr = prev?.products?.[prod] || {};
      const num = val === "" ? null : Number(val);
      const next = { ...curr, [field]: num };
      if (field === "capacity") {
        next.configured = Boolean(num && num > 0);
        if (next.configured && (next.minimum === null || next.minimum === undefined)) {
          next.minimum = Math.max(0, Math.min(num - 1, Math.floor(num / 3)));
        }
      }
      return {
        ...prev,
        products: {
          ...(prev?.products || {}),
          [prod]: next,
        },
      };
    });
  };

  const handleSaveTargets = async () => {
    if (!draftCat) return;
    setSaving(true);
    setErr("");
    setMsg("");
    try {
      await saveCatalogue(draftCat);
      await onConfigSaved?.();
      setMsg("Initial target capacities and thresholds saved.");
      setEditing(false);
    } catch (e) {
      setErr(e.message || "Failed to save targets.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STOCK CONTROL</div>
          <h1>Inventory (Summed by Filter)</h1>
          <p>
            Automatically sums stock across your selected Category, Zone(s), and Period—showing Initial vs Today &amp; %
            remaining.
          </p>
        </div>
        <div className="heading-actions">
          <button type="button" className="secondary-button" onClick={() => setEditing((v) => !v)}>
            <Pencil size={15} /> {editing ? "Close targets" : "Edit initial targets"}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!filteredRows.length}
            onClick={() => downloadCsv(filteredRows, "shelfsense-inventory.csv")}
          >
            <Download size={15} /> Export CSV
          </button>
        </div>
      </div>

      <CategoryZoneFilter
        config={config}
        category={category}
        onCategoryChange={setCategory}
        selectedZones={selectedZones}
        onZonesChange={setSelectedZones}
        period={period}
        onPeriodChange={setPeriod}
        customStart={customStart}
        onCustomStartChange={setCustomStart}
        customEnd={customEnd}
        onCustomEndChange={setCustomEnd}
        showPeriod
      />

      {msg && (
        <div className="success-banner">
          <CheckCircle2 size={16} />
          {msg}
        </div>
      )}
      {err && (
        <div className="error-banner">
          <AlertCircle size={16} />
          {err}
        </div>
      )}

      {editing && draftCat && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Default Initial Stock Targets (Per Zone)</h2>
              <p>Or enter these once in Store Setup, or click "Set as Initial Baseline" in Shelf scanner.</p>
            </div>
            <button type="button" className="primary-button small" disabled={saving} onClick={handleSaveTargets}>
              {saving ? "Saving..." : "Save targets"}
            </button>
          </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Depth / Facing</th>
                <th>Shelf Capacity</th>
                <th>Low-Stock Min</th>
                <th>Backroom Stock</th>
                <th>Price ({currency.includes("â") ? "₹" : currency})</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(draftCat.products || {}).map(([prod, cfg]) => (
                <tr key={prod}>
                  <td>
                    <b>{prod}</b>
                    {(cfg.configured === false || !cfg.capacity) && (
                      <div className="sub-meta text-orange">Not configured</div>
                    )}
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      placeholder="e.g. 3"
                      className="inline-qty"
                      value={cfg.depth_per_facing ?? ""}
                      onChange={(e) => updateProductField(prod, "depth_per_facing", e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      placeholder="e.g. 20"
                      className="inline-qty"
                      value={cfg.capacity ?? ""}
                      onChange={(e) => updateProductField(prod, "capacity", e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      placeholder="e.g. 6"
                      className="inline-qty"
                      value={cfg.minimum ?? ""}
                      onChange={(e) => updateProductField(prod, "minimum", e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      className="inline-qty"
                      value={cfg.backroom_stock ?? 0}
                      onChange={(e) => updateProductField(prod, "backroom_stock", e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      className="inline-qty"
                      value={cfg.unit_price ?? 40}
                      onChange={(e) => updateProductField(prod, "unit_price", e.target.value)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </section>
      )}

      <section className="panel">
        <div className="toolbar wrap-toolbar">
          <div className="toolbar-title">
            <Boxes size={18} />
            <b>{viewLevel === "store" ? "Summed Product Totals" : "Zone-by-Zone Breakdown"}</b>
            <span className="counter tabular">{filteredRows.length}</span>
          </div>
          <div className="toolbar-controls wrap-toolbar">
            <div className="pill-tabs">
              <button
                type="button"
                className={`pill-tab ${viewLevel === "store" ? "active" : ""}`}
                onClick={() => setViewLevel("store")}
              >
                Total Sum
              </button>
              <button
                type="button"
                className={`pill-tab ${viewLevel === "zone" ? "active" : ""}`}
                onClick={() => setViewLevel("zone")}
              >
                By Zone
              </button>
            </div>
            <label className="filter-select">
              <SlidersHorizontal size={14} />
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option>All</option>
                <option>Healthy</option>
                <option>Low Stock</option>
                <option>Potential Stockout</option>
                <option>Excess Stock</option>
                <option>Not Configured</option>
              </select>
            </label>
            <label className="table-search">
              <Search size={14} />
              <input value={search} readOnly placeholder="Use top bar search" />
            </label>
          </div>
        </div>

        {loading && !activeData ? (
          <SkeletonTable rows={6} />
        ) : filteredRows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>{viewLevel === "store" ? "Zones Included" : "Zone"}</th>
                  <th>Visible Detected</th>
                  <th>Depth</th>
                  <th>Estimated Shelf</th>
                  <th>Shelf Capacity</th>
                  <th>Utilization %</th>
                  <th>Backroom</th>
                  <th>Total Store Inv.</th>
                  <th>Order Needed</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const isCfg = r.configured !== false && (r.capacity ?? 0) > 0;
                  const estShelf = isCfg ? r.estimated_shelf_stock ?? r.visible_count : null;
                  const backroom = r.backroom_stock ?? 0;
                  const totalStore = isCfg ? r.total_store_inventory ?? estShelf + backroom : null;
                  return (
                    <tr key={`${r.product}-${r.zone_id || i}`}>
                      <td>
                        <div className="product-cell">
                          <div className="product-thumb">{r.product.slice(0, 2).toUpperCase()}</div>
                          <b>{r.product}</b>
                        </div>
                      </td>
                      <td>
                        {viewLevel === "store"
                          ? (r.zones || []).map((z) => (
                              <span key={z} className="shelf-tag" style={{ marginRight: 4 }}>
                                {z}
                              </span>
                            ))
                          : <span className="shelf-tag">{r.zone_name || r.zone_id}</span>}
                      </td>
                      <td className="tabular">
                        <b>{fmt(r.visible_count)}</b>
                      </td>
                      <td className="tabular">{isCfg ? `×${r.depth_per_facing ?? 1}` : "—"}</td>
                      <td className="tabular">
                        {isCfg ? <b>{fmt(estShelf)}</b> : <span className="muted">Not configured</span>}
                      </td>
                      <td className="tabular">
                        {isCfg ? fmt(r.initial_stock ?? r.capacity) : <span className="muted">Not configured</span>}
                      </td>
                      <td>
                        {isCfg && r.availability_percent != null ? (
                          <div className="availability-cell">
                            <div className="progress">
                              <i style={{ width: `${Math.min(100, r.availability_percent)}%` }} />
                            </div>
                            <span className="tabular">{pct(r.availability_percent)}</span>
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="tabular">{fmt(backroom)}</td>
                      <td className="tabular">
                        {totalStore != null ? <b>{fmt(totalStore)}</b> : <span className="muted">Not configured</span>}
                      </td>
                      <td className="tabular">
                        {r.proposed_refill > 0 ? <b className="text-orange">{fmt(r.proposed_refill)}</b> : "—"}
                      </td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No inventory scans found"
            text="Upload shelf photos in Shelf scanner to see total stock summed across your selected category and zones."
          />
        )}
      </section>
    </div>
  );
}
