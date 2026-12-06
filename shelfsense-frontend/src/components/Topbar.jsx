import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Search,
  ChevronDown,
  Menu,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Settings,
  ScanLine,
  ClipboardList,
  ChartNoAxesCombined,
  X,
} from "lucide-react";
import StatusBadge from "./StatusBadge";

export default function Topbar({
  title,
  onSearch,
  search,
  onMobileMenu,
  apiStatus,
  latest,
  storeInventory,
  config,
  onNavigate,
}) {
  const [open, setOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const wrapRef = useRef(null);
  const profileRef = useRef(null);

  useEffect(() => {
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const items = storeInventory?.by_zone_item?.length ? storeInventory.by_zone_item : latest?.inventory || [];
  const alerts = items.filter(
    (r) =>
      !["Restocked", "Dismissed"].includes(r.approval_status) &&
      (r.approval_status === "Pending Manager Review" ||
        ["Potential Stockout", "Low Stock", "Excess Stock"].includes(r.status))
  );
  const totalBadge = alerts.length;
  const storeName = config?.business_params?.store_name || "ShelfSense Store #01";
  const primaryCategory = config?.categories?.[0]?.name || "Chilled Beverages";
  const totalZones = config?.categories?.reduce((s, c) => s + (c.zones?.length || 0), 0) || 1;

  const go = (page) => {
    setProfileOpen(false);
    onNavigate?.(page);
  };

  const apiLabel =
    apiStatus === "ready"
      ? "API connected"
      : apiStatus === "checking"
        ? "Connecting..."
        : "API offline";

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="icon-button mobile-menu" onClick={onMobileMenu} aria-label="Open menu">
          <Menu size={19} />
        </button>
        <div className="topbar-title">
          <span>Workspace</span>
          <b>/</b>
          <strong>{title}</strong>
        </div>
      </div>

      <div className="topbar-actions">
        <label className="global-search">
          <Search size={15} />
          <input
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Search products, zones..."
          />
          {search && (
            <button
              type="button"
              className="search-clear"
              onClick={() => onSearch("")}
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </label>

        <div
          className={`connection-pill ${apiStatus === "ready" ? "online" : apiStatus === "checking" ? "checking" : "offline"
            }`}
          title={apiStatus === "ready" ? "FastAPI backend healthy" : "Check backend server in Store Setup"}
        >
          <i aria-hidden="true" />
          <span>{apiLabel}</span>
        </div>

        <div className="notif-wrap" ref={wrapRef}>
          <button
            type="button"
            className="icon-button notification"
            title="Store alerts"
            onClick={() => {
              setOpen((v) => !v);
              setProfileOpen(false);
            }}
            aria-label="Store alerts"
          >
            <Bell size={18} />
            {totalBadge > 0 && <i aria-hidden="true" />}
          </button>

          {open && (
            <div className="notif-popover">
              <div className="notif-head">
                <strong>Store Alerts</strong>
                <span className="counter">{totalBadge}</span>
              </div>
              {totalBadge === 0 ? (
                <div className="notif-empty">
                  <CheckCircle2 size={16} />
                  <span>All scanned zones look healthy.</span>
                </div>
              ) : (
                <div className="notif-list">
                  {alerts.slice(0, 6).map((item, idx) => (
                    <button
                      type="button"
                      key={`${item.zone_id || item.shelf_id}-${item.product}-${idx}`}
                      className="notif-item"
                      onClick={() => {
                        setOpen(false);
                        onNavigate?.("Replenishment");
                      }}
                    >
                      <AlertTriangle
                        size={15}
                        className={item.status === "Potential Stockout" ? "text-red" : "text-orange"}
                      />
                      <div>
                        <b>
                          {item.product} · {item.zone_id || item.shelf_id}
                        </b>
                        <small>
                          {item.visible_count}/{item.capacity} on shelf · {item.approval_status}
                        </small>
                      </div>
                      <StatusBadge status={item.status} />
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                className="text-button full-button"
                onClick={() => {
                  setOpen(false);
                  onNavigate?.("Replenishment");
                }}
              >
                Open replenishment queue <ArrowRight size={13} />
              </button>
            </div>
          )}
        </div>

        <div className="profile-wrap" ref={profileRef}>
          <button
            type="button"
            className="profile"
            onClick={() => {
              setProfileOpen((v) => !v);
              setOpen(false);
            }}
            aria-expanded={profileOpen}
            aria-label="Store Manager menu"
          >
            <div className="avatar">SM</div>
            <div className="profile-copy">
              <strong>Store Manager</strong>
              <small>{primaryCategory}</small>
            </div>
            <ChevronDown size={15} className={profileOpen ? "chevron-open" : ""} />
          </button>

          {profileOpen && (
            <div className="profile-popover">
              <div className="profile-popover-head">
                <strong>{storeName}</strong>
                <small>
                  {primaryCategory} · {totalZones} zone(s)
                </small>
              </div>
              <button type="button" className="profile-menu-item" onClick={() => go("Store Setup")}>
                <Settings size={14} /> Store Setup &amp; Initial Stock
              </button>
              <button type="button" className="profile-menu-item" onClick={() => go("Shelf scanner")}>
                <ScanLine size={14} /> New Shelf Scan
              </button>
              <button type="button" className="profile-menu-item" onClick={() => go("Replenishment")}>
                <ClipboardList size={14} /> Replenishment Queue
              </button>
              <button type="button" className="profile-menu-item" onClick={() => go("Reports")}>
                <ChartNoAxesCombined size={14} /> Business Impact Reports
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
