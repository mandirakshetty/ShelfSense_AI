import {
  LayoutDashboard,
  ScanLine,
  Boxes,
  ClipboardList,
  ChartNoAxesCombined,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  PackageSearch,
} from "lucide-react";

const items = [
  ["Overview", LayoutDashboard],
  ["Shelf scanner", ScanLine],
  ["Inventory", Boxes],
  ["Replenishment", ClipboardList],
  ["Reports", ChartNoAxesCombined],
  ["Store Setup", Settings],
];

export default function Sidebar({ active, onNavigate, collapsed, setCollapsed, pendingCount = 0 }) {
  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="brand">
        <div
          className="brand-mark"
          onClick={() => collapsed && setCollapsed(false)}
          role={collapsed ? "button" : undefined}
          title={collapsed ? "Expand sidebar" : undefined}
        >
          <PackageSearch size={20} strokeWidth={2.2} />
        </div>
        {!collapsed && (
          <div className="brand-text">
            <strong>
              ShelfSense<span>AI</span>
            </strong>
            <small>RETAIL INTELLIGENCE</small>
          </div>
        )}
        <button
          type="button"
          className="icon-button sidebar-toggle"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>

      {!collapsed && <div className="nav-caption">OPERATIONS</div>}
      <nav aria-label="Primary navigation">
        {items.map(([label, Icon]) => (
          <button
            type="button"
            key={label}
            title={collapsed ? label : ""}
            className={`nav-item ${active === label ? "active" : ""}`}
            onClick={() => onNavigate(label)}
          >
            <Icon size={18} strokeWidth={active === label ? 2.2 : 1.9} />
            {!collapsed && <span>{label}</span>}
            {!collapsed && label === "Replenishment" && pendingCount > 0 && (
              <span className="nav-badge">{pendingCount}</span>
            )}
            {collapsed && label === "Replenishment" && pendingCount > 0 && (
              <span className="nav-dot" aria-label={`${pendingCount} pending`} />
            )}
          </button>
        ))}
      </nav>

      {!collapsed && (
        <div className="sidebar-bottom">
          <div className="plan-card">
            <div className="plan-icon">
              <ScanLine size={16} />
            </div>
            <strong>Smart shelf monitoring</strong>
            <p>Turn shelf photos &amp; videos into prioritized restock lists.</p>
            <button type="button" onClick={() => onNavigate("Shelf scanner")}>
              Run a shelf audit <span>→</span>
            </button>
          </div>
          <div className="sidebar-foot">SHELFSENSE AI · ENTERPRISE</div>
        </div>
      )}
    </aside>
  );
}
