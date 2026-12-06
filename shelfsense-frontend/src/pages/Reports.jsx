import { useEffect, useMemo, useState } from "react";
import { Download, FileSpreadsheet, TrendingDown, Clock3, ScanLine, Printer, Eye, IndianRupee } from "lucide-react";
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import EmptyState from "../components/EmptyState";
import StatusBadge from "../components/StatusBadge";
import CategoryZoneFilter, { getPeriodRange } from "../components/CategoryZoneFilter";
import StatCard from "../components/StatCard";
import { SkeletonStatGrid, SkeletonTable } from "../components/Skeleton";
import { downloadCsv, fmt, money, pct, shortDate, categoryLabel } from "../services/format";
import { auditImageUrl, downloadExport, fetchAnalytics, fetchAudits } from "../services/api";

export default function Reports({ audits, analytics, config, onSelectAudit }) {
  const [category, setCategory] = useState(config?.categories?.[0]?.id || "Juice");
  const [selectedZones, setSelectedZones] = useState([]);
  const [period, setPeriod] = useState("all");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [periodAnalytics, setPeriodAnalytics] = useState(null);
  const [periodAudits, setPeriodAudits] = useState(null);
  const [loading, setLoading] = useState(false);
  const [modalAudit, setModalAudit] = useState(null);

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
    Promise.all([
      fetchAnalytics({ category, zones: zonesParam, startDate, endDate }),
      fetchAudits({ limit: 50, category, zones: zonesParam, startDate, endDate }),
    ])
      .then(([an, au]) => {
        if (!cancelled) {
          setPeriodAnalytics(an);
          setPeriodAudits(au.audits || []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category, selectedZones, period, customStart, customEnd, audits]);

  const activeAnalytics = periodAnalytics || analytics;
  const activeAudits = periodAudits || audits;

  const ov = activeAnalytics?.overview || {};
  const skuPerf = activeAnalytics?.sku_performance || [];
  const zonePerf = activeAnalytics?.zone_performance || [];
  const impact = activeAnalytics?.business_impact || {};

  const trend = useMemo(() => {
    if (activeAnalytics?.trend?.length) {
      return activeAnalytics.trend.map((t) => ({
        name: t.label,
        detected: t.total_detected,
        availability: t.shelf_availability ?? 0,
      }));
    }
    return [];
  }, [activeAnalytics]);

  const summaryRows = activeAudits.map((a) => ({
    audit_id: a.audit_id,
    category: a.category || "Juice",
    zone_id: a.zone_id || "Z1",
    timestamp: a.timestamp,
    source_type: a.source_type || "image",
    total_detected: a.summary?.total_detected,
    shelf_availability: a.summary?.shelf_availability,
    stockouts: a.summary?.stockout_products,
    low_stock: a.summary?.low_stock_products,
    excess_units: a.summary?.excess_units,
    proposed_refill_units: a.summary?.proposed_refill_units,
    confirmed_refill_units: a.summary?.replenishment_units,
  }));

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ANALYTICS &amp; BUSINESS IMPACT</div>
          <h1>Reports</h1>
          <p>
            Filter by Category, Zone(s), and Date/Time Period to track stock changes, stockout trends, and store ROI.
          </p>
        </div>
        <div className="heading-actions">
          <button type="button" className="secondary-button" onClick={() => window.print()}>
            <Printer size={15} /> Print report
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!summaryRows.length}
            onClick={() => downloadCsv(summaryRows, "shelfsense-audit-history.csv")}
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

      {loading && !activeAnalytics ? (
        <SkeletonStatGrid count={4} />
      ) : (
        <div className="stat-grid">
          <StatCard
            label="Scans in filter"
            value={fmt(ov.total_audits ?? activeAudits.length)}
            detail={`${fmt(ov.total_detections ?? 0)} total units counted`}
            icon={FileSpreadsheet}
            tone="blue"
          />
          <StatCard
            label="Avg % vs Initial"
            value={ov.avg_availability == null ? "—" : pct(ov.avg_availability)}
            detail={`Order fulfillment: ${pct(ov.fulfillment_rate ?? 0)}`}
            icon={ScanLine}
            tone="purple"
          />
          <StatCard
            label="Low stock & stockouts"
            value={fmt((ov.total_stockout_incidents || 0) + (ov.total_low_stock_incidents || 0))}
            detail={`${fmt(ov.total_stockout_incidents || 0)} stockouts · ${fmt(ov.total_excess_incidents || 0)} excess`}
            icon={TrendingDown}
            tone="orange"
          />
          <StatCard
            label="Revenue protected"
            value={money(impact.revenue_protected ?? 0, currency)}
            detail={`${impact.manual_hours_saved ?? 0} hrs saved (${money(impact.labor_cost_saved ?? 0, currency)})`}
            icon={IndianRupee}
            tone="pink"
          />
        </div>
      )}

      <section className="panel impact-panel-full">
        <div className="panel-heading">
          <div>
            <h2>Business impact summary</h2>
            <p>
              How automated visual stock monitoring reduces stockouts, saves manual auditing labor, and protects retail
              revenue.
            </p>
          </div>
        </div>
        <div className="impact-grid">
          <div>
            <small>Manual audit time saved</small>
            <strong>{impact.manual_hours_saved ?? 0} hrs</strong>
            <span className="sub-meta">
              {impact.manual_time_per_audit_min ?? 6} min manual vs {impact.avg_scan_time_sec ?? 10}s AI scan
            </span>
          </div>
          <div>
            <small>Auditing labor cost saved</small>
            <strong>{money(impact.labor_cost_saved ?? 0, currency)}</strong>
            <span className="sub-meta">Based on manager hourly cost setting</span>
          </div>
          <div>
            <small>Revenue protected (restocked)</small>
            <strong className="text-green">{money(impact.revenue_protected ?? 0, currency)}</strong>
            <span className="sub-meta">Margin protected: {money(impact.margin_protected ?? 0, currency)}</span>
          </div>
          <div>
            <small>Active revenue at risk</small>
            <strong className="text-orange">{money(impact.revenue_at_risk ?? 0, currency)}</strong>
            <span className="sub-meta">From pending unapproved stock alerts</span>
          </div>
        </div>
      </section>

      <div className="dashboard-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Stock &amp; % remaining trend</h2>
              <p>Across scans in the selected filter</p>
            </div>
          </div>
          {trend.length > 1 ? (
            <div className="chart-wrap tall">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trend}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748b" }} />
                  <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "#64748b" }} allowDecimals={false} />
                  <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 11, fill: "#64748b" }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 10,
                      border: "1px solid #e2e8f0",
                      boxShadow: "0 8px 20px rgba(15,23,42,.08)",
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11.5 }} />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="detected"
                    name="Counted units"
                    stroke="#2563eb"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="availability"
                    name="% vs Initial"
                    stroke="#7c3aed"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              title="More scans needed for trends"
              text="Run at least two shelf scans in this filter to view trends."
            />
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Zone comparison</h2>
              <p>Average % remaining &amp; counts by zone</p>
            </div>
          </div>
          {zonePerf.length ? (
            <div className="chart-wrap tall">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={zonePerf}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="zone_name" tick={{ fontSize: 11, fill: "#64748b" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#64748b" }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 10,
                      border: "1px solid #e2e8f0",
                      boxShadow: "0 8px 20px rgba(15,23,42,.08)",
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11.5 }} />
                  <Bar dataKey="avg_availability" name="Avg % Remaining" fill="#2563eb" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="avg_recognised" name="Avg Units" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState title="No zone metrics yet" text="Zone metrics appear once scans are recorded." />
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Product summary (Initial vs Avg Counted)</h2>
            <p>Aggregated across the selected category, zones, and period</p>
          </div>
          <button
            type="button"
            className="secondary-button small"
            disabled={!skuPerf.length}
            onClick={() => downloadCsv(skuPerf, "shelfsense-sku-report.csv")}
          >
            <Download size={14} /> Export SKU CSV
          </button>
        </div>
        {loading && !activeAnalytics ? (
          <SkeletonTable rows={5} />
        ) : skuPerf.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Scans</th>
                  <th>Avg Initial</th>
                  <th>Avg Today</th>
                  <th>Avg % Left</th>
                  <th>Stockouts</th>
                  <th>Low Stock</th>
                  <th>Proposed</th>
                  <th>Restocked</th>
                </tr>
              </thead>
              <tbody>
                {skuPerf.map((s) => {
                  const badgeStatus =
                    s.latest_approval_status === "Restocked"
                      ? "Restocked"
                      : s.latest_status ||
                        (s.avg_availability >= 70
                          ? "Healthy"
                          : s.stockout_count > 0
                          ? "Potential Stockout"
                          : "Low Stock");
                  return (
                    <tr key={s.product}>
                      <td>
                        <b>{s.product}</b>
                      </td>
                      <td className="tabular">{fmt(s.audits_count)}</td>
                      <td className="tabular">{s.avg_initial ?? "—"}</td>
                      <td className="tabular">
                        <b>{s.avg_visible}</b>
                      </td>
                      <td className="tabular">
                        <StatusBadge status={badgeStatus} /> {pct(s.avg_availability)}
                      </td>
                      <td className={`tabular ${s.stockout_count > 0 ? "text-red" : ""}`}>
                        <b>{fmt(s.stockout_count)}</b>
                      </td>
                      <td className="tabular">{fmt(s.low_stock_count)}</td>
                      <td className="tabular">{fmt(s.proposed_units)}</td>
                      <td className="tabular text-green">
                        <b>{fmt(s.restocked_units)}</b>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No product records in filter" text="Upload a shelf image or video in Shelf scanner." />
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Server CSV Exports (Excel / Tableau)</h2>
            <p>Download backend-persisted audit logs structured for BI tools.</p>
          </div>
          <span className="counter">CSV</span>
        </div>
        <div className="export-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => downloadExport("audit_history.csv").catch((e) => window.alert(e.message))}
          >
            <Download size={14} /> Inventory audit
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => downloadExport("shelf_history.csv").catch((e) => window.alert(e.message))}
          >
            <Download size={14} /> Zone metrics
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => downloadExport("summary_history.csv").catch((e) => window.alert(e.message))}
          >
            <Download size={14} /> Summary KPIs
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => downloadExport("replenishment_log.csv").catch((e) => window.alert(e.message))}
          >
            <Download size={14} /> Replenishment log
          </button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Timestamped audit history</h2>
            <p>
              <Clock3 size={14} className="inline-icon" /> Every scan with date &amp; time
            </p>
          </div>
        </div>
        {activeAudits.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Audit</th>
                  <th>Category / Zone</th>
                  <th>Type</th>
                  <th>Date &amp; Time</th>
                  <th>Counted</th>
                  <th>% Left</th>
                  <th>Order Qty</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {activeAudits.map((a) => (
                  <tr key={a.audit_id}>
                    <td className="mono">{a.audit_id?.slice(0, 8)}</td>
                    <td>
                      <span className="shelf-tag">
                        {categoryLabel(config, a.category)} · {a.zone_name || a.zone_id || "Z1"}
                      </span>
                    </td>
                    <td>{a.source_type === "video" ? "Video" : "Image"}</td>
                    <td>{shortDate(a.timestamp)}</td>
                    <td className="tabular">
                      <b>{a.summary?.total_detected ?? 0}</b>
                    </td>
                    <td className="tabular">
                      {a.summary?.shelf_availability == null ? "—" : pct(a.summary.shelf_availability)}
                    </td>
                    <td className="tabular">
                      {fmt(a.summary?.proposed_refill_units ?? 0)} / {fmt(a.summary?.replenishment_units ?? 0)}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="action-btn approve" onClick={() => onSelectAudit?.(a.audit_id)}>
                          Load
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          title="View shelf image"
                          onClick={() => setModalAudit(a)}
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
          <EmptyState
            title="No scans in this period"
            text="Scan a shelf image or short video to build your audit history."
          />
        )}
      </section>

      {modalAudit && (
        <div className="modal-backdrop" onClick={() => setModalAudit(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-heading">
              <div>
                <h2>
                  Audit Snapshot · {categoryLabel(config, modalAudit.category)} /{" "}
                  {modalAudit.zone_name || modalAudit.zone_id}
                </h2>
                <p>
                  {shortDate(modalAudit.timestamp)} · {modalAudit.summary?.total_detected ?? 0} detections
                </p>
              </div>
              <button type="button" className="secondary-button small" onClick={() => setModalAudit(null)}>
                Close
              </button>
            </div>
            <div className="annotated-frame">
              <img src={auditImageUrl(modalAudit.audit_id)} alt="Historical annotated shelf" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
