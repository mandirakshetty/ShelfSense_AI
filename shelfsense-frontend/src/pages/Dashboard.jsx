import { useEffect, useMemo, useState } from "react";
import {
  Boxes,
  ScanLine,
  AlertTriangle,
  PackageCheck,
  ArrowRight,
  Clock3,
  Camera,
  Eye,
  Layers,
  ClipboardList,
} from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts";
import StatCard from "../components/StatCard";
import StatusBadge from "../components/StatusBadge";
import EmptyState from "../components/EmptyState";
import CategoryZoneFilter from "../components/CategoryZoneFilter";
import { SkeletonStatGrid, SkeletonTable } from "../components/Skeleton";
import { fmt, money, pct, shortDate, categoryLabel } from "../services/format";
import { auditImageUrl, fetchStoreInventory } from "../services/api";

export default function Dashboard({ latest, storeInventory, audits, config, onNavigate, onSelectAudit }) {
  const [category, setCategory] = useState(config?.categories?.[0]?.id || "Juice");
  const [selectedZones, setSelectedZones] = useState([]);
  const [filteredStore, setFilteredStore] = useState(null);
  const [loadingFilter, setLoadingFilter] = useState(false);
  const [previewAudit, setPreviewAudit] = useState(null);
  const currency = config?.business_params?.currency_symbol || "₹";

  useEffect(() => {
    const cats = config?.categories || [];
    if (cats.length && category !== "All" && !cats.some((c) => c.id === category)) {
      setCategory(cats[0].id);
    }
  }, [config, category]);

  const catDisplay = category === "All" ? "All Categories" : categoryLabel(config, category);

  useEffect(() => {
    const zonesParam = selectedZones.length ? selectedZones.join(",") : "";
    if ((!category || category === "All") && !zonesParam) {
      setFilteredStore(null);
      return;
    }
    let cancelled = false;
    setLoadingFilter(true);
    fetchStoreInventory({ category, zones: zonesParam })
      .then((res) => {
        if (!cancelled) setFilteredStore(res);
      })
      .catch(() => {
        if (!cancelled) setFilteredStore(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingFilter(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category, selectedZones, storeInventory]);

  const activeStore = filteredStore || storeInventory;
  const s = activeStore?.summary || {};
  const zonesList = activeStore?.zones || [];
  const storeProducts = activeStore?.by_product || [];
  const storeZoneItems = activeStore?.by_zone_item || [];

  const activeAlerts = storeZoneItems.filter(
    (x) =>
      !["Restocked", "Dismissed"].includes(x.approval_status) &&
      ["Potential Stockout", "Low Stock", "Excess Stock"].includes(x.status)
  );

  const chart = useMemo(
    () =>
      storeProducts.map((x) => ({
        name: x.product.length > 12 ? `${x.product.slice(0, 11)}…` : x.product,
        visible: x.visible_count ?? 0,
        estimated: x.configured === false ? 0 : x.estimated_shelf_stock ?? x.visible_count ?? 0,
        capacity: x.configured === false ? 0 : x.initial_stock ?? x.capacity ?? 0,
      })),
    [storeProducts]
  );

  const recent = audits.slice(0, 6);
  const showInitialSkeleton = !activeStore && loadingFilter;

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STORE OPERATIONS</div>
          <h1>
            Welcome, Manager <span></span>
          </h1>
          <p>
            {config?.business_params?.store_name || "ShelfSense Store"} · Real-time computer vision shelf counts vs
            initial baselines across {catDisplay}.
          </p>
        </div>
        <div className="heading-actions">
          <button type="button" className="secondary-button" onClick={() => onNavigate("Replenishment")}>
            <ClipboardList size={15} /> Replenishment
          </button>
          <button type="button" className="primary-button" onClick={() => onNavigate("Shelf scanner")}>
            <ScanLine size={16} /> Scan shelf
          </button>
        </div>
      </div>

      <CategoryZoneFilter
        config={config}
        category={category}
        onCategoryChange={setCategory}
        selectedZones={selectedZones}
        onZonesChange={setSelectedZones}
      />

      {showInitialSkeleton ? (
        <SkeletonStatGrid count={4} />
      ) : (
        <div className="stat-grid">
          <StatCard
            label="Visible bottles detected"
            value={fmt(s.total_detected ?? 0)}
            detail={`Detected by CV across ${s.zones_scanned || 0} zone(s)`}
            icon={ScanLine}
            tone="blue"
          />
          <StatCard
            label="Estimated shelf stock"
            value={
              s.total_estimated_stock != null
                ? fmt(s.total_estimated_stock)
                : s.total_detected
                  ? fmt(s.total_detected)
                  : "—"
            }
            detail={
              s.total_initial_stock
                ? `Visible × depth · vs ${fmt(s.total_initial_stock)} capacity`
                : "Configure depth & capacity in Store Setup"
            }
            icon={Boxes}
            tone="purple"
          />
          <StatCard
            label="Shelf capacity utilization"
            value={s.shelf_availability == null ? "—" : pct(s.shelf_availability)}
            detail={`${fmt(s.empty_regions || 0)} potential empty space(s) · ${fmt(s.excess_products || 0)} overstock`}
            icon={PackageCheck}
            tone="orange"
          />
          <StatCard
            label="Replenishment & review"
            value={`${fmt((s.low_stock_products || 0) + (s.stockout_products || 0))} / ${fmt(s.pending_approvals || 0)}`}
            detail={`${fmt(s.stockout_products || 0)} stockouts · ${money(s.revenue_at_risk || 0, currency)} at risk`}
            icon={AlertTriangle}
            tone="pink"
          />
        </div>
      )}

      {zonesList.length > 0 && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>
                <Layers size={16} className="inline-icon" /> Zone breakdown ({catDisplay})
              </h2>
              <p>Health and shelf availability per scanned zone.</p>
            </div>
            <button type="button" className="text-button" onClick={() => onNavigate("Inventory")}>
              Full Inventory <ArrowRight size={14} />
            </button>
          </div>
          <div className="shelf-strip">
            {zonesList.map((z) => {
              const avail = z.shelf_availability ?? 0;
              return (
                <div className="shelf-card" key={`${z.category}-${z.zone_id}`}>
                  <div className="shelf-card-top">
                    <span className="shelf-tag">{z.zone_name}</span>
                    <StatusBadge
                      status={
                        z.stockout_products > 0
                          ? "Potential Stockout"
                          : z.low_stock_products > 0
                            ? "Low Stock"
                            : "Healthy"
                      }
                    />
                  </div>
                  <strong className="tabular">{fmt(z.total_detected)} visible</strong>
                  <small>
                    Est. {fmt(z.total_estimated_stock ?? z.total_detected)} units ·{" "}
                    {z.shelf_availability == null ? "—" : pct(z.shelf_availability)} utilized · {fmt(z.empty_regions)}{" "}
                    gap(s)
                  </small>
                  <div className="zone-mini-bar">
                    <i style={{ width: `${Math.min(100, Math.max(4, avail))}%` }} />
                  </div>
                  <small>{shortDate(z.timestamp)}</small>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="dashboard-grid">
        <section className="panel shelf-snapshot-panel">
          <div className="panel-heading">
            <div>
              <h2>
                <Camera size={16} className="inline-icon" /> Latest shelf snapshot
              </h2>
              <p>
                {latest
                  ? `${categoryLabel(config, latest.category)} · ${latest.zone_name || latest.zone_id} · ${shortDate(
                    latest.timestamp
                  )}`
                  : "Annotated computer vision detections & empty shelf gaps"}
              </p>
            </div>
            {latest?.audit_id && (
              <button type="button" className="text-button" onClick={() => setPreviewAudit(latest)}>
                Full view <Eye size={14} />
              </button>
            )}
          </div>
          {latest?.audit_id ? (
            <>
              <div
                className="annotated-frame dashboard-frame"
                onClick={() => setPreviewAudit(latest)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && setPreviewAudit(latest)}
              >
                <img src={auditImageUrl(latest.audit_id)} alt="Latest annotated shelf snapshot" />
              </div>
              <div className="preview-legend" style={{ marginBottom: 0 }}>
                <span>
                  <i className="legend-green" />
                  Recognised ({fmt(latest.summary?.total_detected ?? 0)})
                </span>
                <span>
                  <i className="legend-orange" />
                  Uncertain ({fmt(latest.summary?.uncertain_products ?? 0)})
                </span>
                <span>
                  <i className="legend-purple" />
                  Unknown ({fmt(latest.summary?.unknown_products ?? 0)})
                </span>
                <span>
                  <i className="legend-red" />
                  Empty gaps ({fmt(latest.summary?.empty_regions ?? 0)})
                </span>
              </div>
            </>
          ) : (
            <EmptyState
              title="No shelf image scanned yet"
              text="Upload a shelf photo or short video to view bounding-box product detections and empty-space alerts."
              action={
                <button type="button" className="secondary-button" onClick={() => onNavigate("Shelf scanner")}>
                  Scan shelf now
                </button>
              }
            />
          )}
        </section>

        <section className="panel alerts-panel">
          <div className="panel-heading">
            <div>
              <h2>Order &amp; low-stock alerts</h2>
              <p>Prioritized items needing replenishment</p>
            </div>
            <span className="counter tabular">{activeAlerts.length}</span>
          </div>
          {activeAlerts.slice(0, 6).map((item, i) => (
            <div className="alert-row" key={`${item.zone_id}-${item.product}-${i}`}>
              <div className={`alert-symbol ${item.status === "Potential Stockout" ? "red" : "amber"}`}>
                <AlertTriangle size={16} />
              </div>
              <div className="alert-copy">
                <strong>
                  {item.product} ({item.zone_name || item.zone_id})
                </strong>
                <small className="tabular">
                  {item.visible_count} visible · Est. {item.estimated_shelf_stock ?? item.visible_count}/
                  {item.initial_stock ?? item.capacity} (
                  {item.availability_percent == null ? "—" : pct(item.availability_percent)}) · {item.approval_status}
                </small>
              </div>
              <StatusBadge status={item.status} />
            </div>
          ))}
          {!activeAlerts.length && (
            <EmptyState title="No alerts" text="All monitored products in this filter are healthy." />
          )}
          {activeAlerts.length > 0 && (
            <button type="button" className="text-button full-button" onClick={() => onNavigate("Replenishment")}>
              Approve orders &amp; refills <ArrowRight size={14} />
            </button>
          )}
        </section>
      </div>

      <div className="dashboard-grid">
        <section className="panel chart-panel">
          <div className="panel-heading">
            <div>
              <h2>Detected vs Estimated Stock vs Capacity</h2>
              <p>
                Visible front-row detections vs estimated shelf stock (visible × depth) across{" "}
                {selectedZones.length ? selectedZones.join(", ") : "all zones"} in {catDisplay}
              </p>
            </div>
            <button type="button" className="text-button" onClick={() => onNavigate("Inventory")}>
              View inventory <ArrowRight size={14} />
            </button>
          </div>
          {chart.length ? (
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} margin={{ top: 10, right: 10, left: -14, bottom: 26 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748b" }} angle={-22} textAnchor="end" interval={0} />
                  <YAxis tick={{ fontSize: 11, fill: "#64748b" }} allowDecimals={false} />
                  <Tooltip
                    cursor={{ fill: "#f1f5f9" }}
                    contentStyle={{
                      borderRadius: 10,
                      border: "1px solid #e2e8f0",
                      boxShadow: "0 8px 20px rgba(15,23,42,.08)",
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11.5, paddingTop: 4 }} />
                  <Bar dataKey="visible" name="Visible Detected" fill="#0ea5e9" radius={[5, 5, 0, 0]} />
                  <Bar dataKey="estimated" name="Estimated Shelf Stock" fill="#2563eb" radius={[5, 5, 0, 0]} />
                  <Bar dataKey="capacity" name="Shelf Capacity" fill="#cbd5e1" radius={[5, 5, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              title="Stock comparison will appear here"
              text="Scan shelf image(s) or a short video to compare today's stock against initial levels."
              action={
                <button type="button" className="secondary-button" onClick={() => onNavigate("Shelf scanner")}>
                  Open shelf scanner
                </button>
              }
            />
          )}
        </section>

        <section className="panel insight-panel">
          <div className="insight-icon">
            <PackageCheck size={19} />
          </div>
          <div>
            <h2>Manager Operations Playbook</h2>
            <p>
              <b>1. Configure Store Setup:</b> Add your shelf zones and enter Initial Stock per SKU once in Store Setup.
            </p>
            <p>
              <b>2. Scan Shelves:</b> Upload shelf photos or short videos—or click <b>Set as Initial Baseline</b> on Day 1.
            </p>
            <p>
              <b>3. Approve &amp; Restock:</b> Review low-stock alerts, adjust order quantities, and print the staff pick-list.
            </p>
            <button type="button" className="text-button" onClick={() => onNavigate("Store Setup")}>
              Configure zones &amp; initial stock <ArrowRight size={14} />
            </button>
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Recent scans</h2>
            <p>Timestamped history of uploaded shelf images &amp; videos</p>
          </div>
          <button type="button" className="text-button" onClick={() => onNavigate("Reports")}>
            Period reports <ArrowRight size={14} />
          </button>
        </div>
        {showInitialSkeleton ? (
          <SkeletonTable rows={4} />
        ) : recent.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Audit</th>
                  <th>Category / Zone</th>
                  <th>Detected</th>
                  <th>% Remaining</th>
                  <th>Date &amp; Time</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {recent.map((a) => (
                  <tr key={a.audit_id} className={a.audit_id === latest?.audit_id ? "active-row" : ""}>
                    <td className="mono">{a.audit_id?.slice(0, 8)}</td>
                    <td>
                      <span className="shelf-tag">
                        {categoryLabel(config, a.category)} · {a.zone_name || a.zone_id || "Z1"}
                      </span>
                    </td>
                    <td className="tabular">
                      <b>{a.summary?.total_detected ?? 0}</b>
                    </td>
                    <td className="tabular">
                      {a.summary?.shelf_availability == null ? "—" : pct(a.summary.shelf_availability)}
                    </td>
                    <td>{shortDate(a.timestamp)}</td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="action-btn approve" onClick={() => onSelectAudit?.(a.audit_id)}>
                          Load
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          title="View shelf image"
                          onClick={() => setPreviewAudit(a)}
                        >
                          <Eye size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No scan history yet" text="Upload a shelf photo or video in Shelf scanner." />
        )}
      </section>

      <div className="last-scan">
        <Clock3 size={14} />
        {latest
          ? `Latest scan: ${categoryLabel(config, latest.category)} / ${latest.zone_name || latest.zone_id} · ${shortDate(
            latest.timestamp
          )}`
          : "No scans recorded yet"}
        <span />
        <Camera size={14} />
        Image &amp; Video Shelf Intelligence
      </div>

      {previewAudit && (
        <div className="modal-backdrop" onClick={() => setPreviewAudit(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-heading">
              <div>
                <h2>
                  Audit Snapshot · {categoryLabel(config, previewAudit.category)} /{" "}
                  {previewAudit.zone_name || previewAudit.zone_id}
                </h2>
                <p>
                  {shortDate(previewAudit.timestamp)} · {previewAudit.summary?.total_detected ?? 0} units counted
                </p>
              </div>
              <button type="button" className="secondary-button small" onClick={() => setPreviewAudit(null)}>
                Close
              </button>
            </div>
            <div className="annotated-frame">
              <img src={auditImageUrl(previewAudit.audit_id)} alt="Annotated shelf audit" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
