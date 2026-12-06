import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, CheckCheck, Download, PackageCheck, Printer, XCircle, Boxes } from "lucide-react";
import StatusBadge from "../components/StatusBadge";
import EmptyState from "../components/EmptyState";
import CategoryZoneFilter from "../components/CategoryZoneFilter";
import { SkeletonStatGrid, SkeletonTable } from "../components/Skeleton";
import { downloadCsv, fmt, money, pct, categoryLabel } from "../services/format";
import { fetchStoreInventory, submitReplenishment } from "../services/api";

const TABS = ["Needs Action", "Completed", "Excess Stock"];

export default function Replenishment({ latest, storeInventory, config, onAuditUpdated }) {
  const [category, setCategory] = useState(config?.categories?.[0]?.id || "Juice");
  const [selectedZones, setSelectedZones] = useState([]);
  const [filteredStore, setFilteredStore] = useState(null);
  const [loading, setLoading] = useState(false);

  const [tab, setTab] = useState("Needs Action");
  const [draftQty, setDraftQty] = useState({});
  const [draftNote, setDraftNote] = useState({});
  const [busyKey, setBusyKey] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [showPickList, setShowPickList] = useState(false);

  const currency = config?.business_params?.currency_symbol || "₹";

  useEffect(() => {
    const cats = config?.categories || [];
    if (cats.length && category !== "All" && !cats.some((c) => c.id === category)) {
      setCategory(cats[0].id);
    }
  }, [config, category]);

  useEffect(() => {
    const zonesParam = selectedZones.length ? selectedZones.join(",") : "";
    let cancelled = false;
    setLoading(true);
    fetchStoreInventory({ category, zones: zonesParam })
      .then((res) => {
        if (!cancelled) setFilteredStore(res);
      })
      .catch(() => {
        if (!cancelled) setFilteredStore(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category, selectedZones, storeInventory]);

  const activeStore = filteredStore || storeInventory;
  const allItems = activeStore?.by_zone_item?.length ? activeStore.by_zone_item : latest?.inventory || [];

  useEffect(() => {
    const q = {};
    const n = {};
    allItems.forEach((r) => {
      const key = `${r.audit_id}::${r.zone_id || r.shelf_id}::${r.product}`;
      q[key] = r.replenishment_quantity > 0 ? r.replenishment_quantity : r.proposed_refill || 0;
      n[key] = r.manager_note || "";
    });
    setDraftQty(q);
    setDraftNote(n);
  }, [allItems]);

  const refillRows = useMemo(
    () =>
      allItems.filter(
        (r) =>
          (r.proposed_refill || 0) > 0 || ["Approved", "Restocked", "Dismissed"].includes(r.approval_status)
      ),
    [allItems]
  );
  const excessRows = useMemo(
    () => allItems.filter((r) => (r.excess_units || 0) > 0 || r.status === "Excess Stock"),
    [allItems]
  );

  const needsActionRows = useMemo(
    () => refillRows.filter((r) => ["Pending Manager Review", "Approved"].includes(r.approval_status)),
    [refillRows]
  );
  const completedRows = useMemo(
    () => refillRows.filter((r) => ["Restocked", "Dismissed"].includes(r.approval_status)),
    [refillRows]
  );

  const visibleRows = tab === "Needs Action" ? needsActionRows : tab === "Completed" ? completedRows : excessRows;

  const stats = useMemo(() => {
    const pending = refillRows.filter((r) => r.approval_status === "Pending Manager Review");
    const approved = refillRows.filter((r) => r.approval_status === "Approved");
    const restocked = refillRows.filter((r) => r.approval_status === "Restocked");
    const confirmedUnits = refillRows
      .filter((r) => ["Approved", "Restocked"].includes(r.approval_status))
      .reduce((s, r) => s + (r.replenishment_quantity || 0), 0);
    const proposedUnits = refillRows.reduce((s, r) => s + (r.proposed_refill || 0), 0);
    const atRisk = pending.reduce((s, r) => s + (r.revenue_at_risk || 0), 0);
    return { pending, approved, restocked, confirmedUnits, proposedUnits, atRisk };
  }, [refillRows]);

  const submitBatchByAudit = async (rowsWithActions, label) => {
    if (!rowsWithActions.length) return;
    setBusyKey(label);
    setError("");
    setFeedback("");
    try {
      const byAudit = new Map();
      rowsWithActions.forEach(({ auditId, action }) => {
        if (!byAudit.has(auditId)) byAudit.set(auditId, []);
        byAudit.get(auditId).push(action);
      });
      for (const [aid, actions] of byAudit.entries()) {
        const updated = await submitReplenishment(aid, actions);
        await onAuditUpdated?.(updated);
      }
      setFeedback(`Saved ${rowsWithActions.length} manager decision(s).`);
    } catch (e) {
      setError(e.message || "Failed to update replenishment status.");
    } finally {
      setBusyKey("");
    }
  };

  const singleAction = (row, status) => {
    const zid = row.zone_id || row.shelf_id;
    const key = `${row.audit_id}::${zid}::${row.product}`;
    const qty = status === "Dismissed" ? 0 : Math.max(0, Number(draftQty[key] ?? row.proposed_refill ?? 0));
    submitBatchByAudit(
      [
        {
          auditId: row.audit_id,
          action: {
            zone_id: zid,
            shelf_id: zid,
            product: row.product,
            approval_status: status,
            replenishment_quantity: qty,
            manager_note: draftNote[key] || "",
          },
        },
      ],
      key
    );
  };

  const approveAllPending = () => {
    const batch = stats.pending.map((row) => {
      const zid = row.zone_id || row.shelf_id;
      const key = `${row.audit_id}::${zid}::${row.product}`;
      return {
        auditId: row.audit_id,
        action: {
          zone_id: zid,
          shelf_id: zid,
          product: row.product,
          approval_status: "Approved",
          replenishment_quantity: Math.max(0, Number(draftQty[key] ?? row.proposed_refill ?? 0)),
          manager_note: draftNote[key] || "Approved",
        },
      };
    });
    submitBatchByAudit(batch, "bulk-approve");
  };

  const restockAllApproved = () => {
    const batch = stats.approved.map((row) => {
      const zid = row.zone_id || row.shelf_id;
      const key = `${row.audit_id}::${zid}::${row.product}`;
      return {
        auditId: row.audit_id,
        action: {
          zone_id: zid,
          shelf_id: zid,
          product: row.product,
          approval_status: "Restocked",
          replenishment_quantity: Math.max(
            0,
            Number(draftQty[key] ?? row.replenishment_quantity ?? row.proposed_refill ?? 0)
          ),
          manager_note: draftNote[key] || "Restocked on shelf",
        },
      };
    });
    submitBatchByAudit(batch, "bulk-restock");
  };

  const pickListItems = refillRows.filter(
    (r) => ["Approved", "Restocked"].includes(r.approval_status) && (r.replenishment_quantity || 0) > 0
  );

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STORE ACTIONS &amp; APPROVALS</div>
          <h1>Replenishment</h1>
          <p>Filter by Category &amp; Zone(s), review Today vs Initial %, and approve order or pull quantities.</p>
        </div>
        <div className="heading-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={!pickListItems.length}
            onClick={() => setShowPickList(true)}
          >
            <Printer size={15} /> Pick-list ({pickListItems.length})
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!refillRows.length}
            onClick={() => downloadCsv(refillRows, "shelfsense-replenishment.csv")}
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
      />

      {loading && !activeStore ? (
        <SkeletonStatGrid count={4} />
      ) : (
        <div className="result-kpis">
          <div>
            <small>Pending review</small>
            <strong>{fmt(stats.pending.length)}</strong>
          </div>
          <div>
            <small>Approved to order/pull</small>
            <strong>{fmt(stats.approved.length)}</strong>
          </div>
          <div>
            <small>Restocked</small>
            <strong className="text-green">{fmt(stats.restocked.length)}</strong>
          </div>
          <div>
            <small>Confirmed / Suggested</small>
            <strong>
              {fmt(stats.confirmedUnits)} / {fmt(stats.proposedUnits)}
            </strong>
          </div>
          <div>
            <small>Pending value at risk</small>
            <strong className="text-orange">{money(stats.atRisk, currency)}</strong>
          </div>
        </div>
      )}

      {error && (
        <div className="error-banner">
          <AlertTriangle size={16} />
          {error}
        </div>
      )}
      {feedback && (
        <div className="success-banner">
          <CheckCircle2 size={16} />
          {feedback}
        </div>
      )}

      <section className="panel">
        <div className="toolbar wrap-toolbar">
          <div className="pill-tabs">
            {TABS.map((t) => (
              <button
                type="button"
                key={t}
                className={`pill-tab ${tab === t ? "active" : ""}`}
                onClick={() => setTab(t)}
              >
                {t}
                {t === "Needs Action" && needsActionRows.length > 0 && <span>{needsActionRows.length}</span>}
                {t === "Completed" && completedRows.length > 0 && <span>{completedRows.length}</span>}
                {t === "Excess Stock" && excessRows.length > 0 && <span>{excessRows.length}</span>}
              </button>
            ))}
          </div>
          <div className="toolbar-controls">
            {stats.pending.length > 0 && (
              <button type="button" className="primary-button small" disabled={!!busyKey} onClick={approveAllPending}>
                <CheckCheck size={14} /> Approve all ({stats.pending.length})
              </button>
            )}
            {stats.approved.length > 0 && (
              <button
                type="button"
                className="secondary-button small"
                disabled={!!busyKey}
                onClick={restockAllApproved}
              >
                <PackageCheck size={14} /> Mark approved restocked ({stats.approved.length})
              </button>
            )}
          </div>
        </div>

        {loading && !activeStore ? (
          <SkeletonTable rows={5} />
        ) : tab === "Excess Stock" ? (
          excessRows.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Zone</th>
                    <th>Product</th>
                    <th>Today</th>
                    <th>Initial Target</th>
                    <th>Excess</th>
                    <th>Recommended Action</th>
                  </tr>
                </thead>
                <tbody>
                  {excessRows.map((r, i) => (
                    <tr key={i}>
                      <td>
                        <span className="shelf-tag">{r.zone_name || r.zone_id}</span>
                      </td>
                      <td>
                        <b>{r.product}</b>
                      </td>
                      <td className="tabular">
                        <b>{fmt(r.visible_count)}</b>
                      </td>
                      <td className="tabular">{fmt(r.initial_stock ?? r.capacity)}</td>
                      <td className="tabular">
                        <strong className="text-orange">+{fmt(r.excess_units)}</strong>
                      </td>
                      <td>Keep in backroom or adjust Initial Stock in Store Setup</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="No excess inventory" text="All scanned products are within initial target levels." />
          )
        ) : visibleRows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Zone</th>
                  <th>Product</th>
                  <th>Visible (×Depth)</th>
                  <th>Est. Shelf / Cap</th>
                  <th>Util. %</th>
                  <th>Suggested</th>
                  <th>Order Qty</th>
                  <th>Note</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r, i) => {
                  const zid = r.zone_id || r.shelf_id;
                  const key = `${r.audit_id}::${zid}::${r.product}`;
                  const isBusy = busyKey === key;
                  const depth = r.depth_per_facing ?? 1;
                  const estShelf = r.estimated_shelf_stock ?? r.visible_count;
                  return (
                    <tr key={`${key}-${i}`}>
                      <td>
                        <StatusBadge status={r.priority || "Medium"} />
                      </td>
                      <td>
                        <span className="shelf-tag">{r.zone_name || zid}</span>
                      </td>
                      <td>
                        <b>{r.product}</b>
                        <div className="sub-meta">{r.status}</div>
                      </td>
                      <td className="tabular">
                        <b>{fmt(r.visible_count)}</b> <span className="muted">×{depth}</span>
                      </td>
                      <td className="tabular">
                        {fmt(estShelf)} / {fmt(r.initial_stock ?? r.capacity)}
                      </td>
                      <td className="tabular">{r.availability_percent == null ? "—" : pct(r.availability_percent)}</td>
                      <td className="tabular">
                        <b>{fmt(r.proposed_refill)}</b>
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          max={999}
                          className="inline-qty"
                          value={draftQty[key] ?? r.proposed_refill ?? 0}
                          onChange={(e) => setDraftQty((prev) => ({ ...prev, [key]: e.target.value }))}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          className="inline-note"
                          placeholder="Optional note..."
                          value={draftNote[key] ?? ""}
                          onChange={(e) => setDraftNote((prev) => ({ ...prev, [key]: e.target.value }))}
                        />
                      </td>
                      <td>
                        <StatusBadge status={r.approval_status} />
                      </td>
                      <td>
                        <div className="row-actions">
                          {r.approval_status !== "Restocked" && (
                            <button
                              type="button"
                              className="action-btn approve"
                              disabled={isBusy || !!busyKey}
                              onClick={() => singleAction(r, "Approved")}
                            >
                              Approve
                            </button>
                          )}
                          {r.approval_status !== "Restocked" && (
                            <button
                              type="button"
                              className="action-btn restock"
                              disabled={isBusy || !!busyKey}
                              onClick={() => singleAction(r, "Restocked")}
                            >
                              Restocked
                            </button>
                          )}
                          {r.approval_status !== "Dismissed" && (
                            <button
                              type="button"
                              className="action-btn dismiss"
                              disabled={isBusy || !!busyKey}
                              title="Dismiss"
                              onClick={() => singleAction(r, "Dismissed")}
                            >
                              <XCircle size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="Nothing in this queue"
            text="Scan shelf photos in Shelf scanner or switch tabs to view completed orders."
          />
        )}
      </section>

      {showPickList && (
        <div className="modal-backdrop" onClick={() => setShowPickList(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-heading">
              <div>
                <h2>
                  <Boxes size={18} className="inline-icon" /> Restock &amp; Order Pick-List
                </h2>
                <p>
                  {config?.business_params?.store_name || "Store"} · Category: {categoryLabel(config, category)}
                </p>
              </div>
              <div className="row-actions">
                <button type="button" className="primary-button small" onClick={() => window.print()}>
                  <Printer size={14} /> Print
                </button>
                <button type="button" className="secondary-button small" onClick={() => setShowPickList(false)}>
                  Close
                </button>
              </div>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Done</th>
                    <th>Zone</th>
                    <th>Product</th>
                    <th>Order / Pull Qty</th>
                    <th>Backroom Available</th>
                    <th>Status</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {pickListItems.map((r, idx) => (
                    <tr key={idx}>
                      <td>
                        <input type="checkbox" defaultChecked={r.approval_status === "Restocked"} />
                      </td>
                      <td>
                        <span className="shelf-tag">{r.zone_name || r.zone_id}</span>
                      </td>
                      <td>
                        <b>{r.product}</b>
                      </td>
                      <td className="tabular">
                        <b>{fmt(r.replenishment_quantity)}</b>
                      </td>
                      <td className="tabular">{fmt(r.backroom_stock ?? 0)}</td>
                      <td>
                        <StatusBadge status={r.approval_status} />
                      </td>
                      <td>{r.manager_note || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
