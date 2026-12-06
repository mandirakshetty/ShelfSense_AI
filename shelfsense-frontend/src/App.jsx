import { useEffect, useState } from "react";
import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import Dashboard from "./pages/Dashboard";
import Scanner from "./pages/Scanner";
import Inventory from "./pages/Inventory";
import Replenishment from "./pages/Replenishment";
import Reports from "./pages/Reports";
import Settings from "./pages/Settings";
import { useAudit } from "./hooks/useAudit";
import { getHealth } from "./services/api";

export default function App() {
  const [active, setActive] = useState("Overview");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [apiStatus, setApiStatus] = useState("checking");
  const {
    audits,
    latest,
    storeInventory,
    totals,
    config,
    analytics,
    addAudit,
    updateAudit,
    selectAudit,
    syncFromBackend,
  } = useAudit();

  useEffect(() => {
    getHealth().then(() => setApiStatus("ready")).catch(() => setApiStatus("offline"));
  }, []);

  const navigate = (page) => { setActive(page); setMobileOpen(false); };

  const handleSelectAudit = async (auditId) => {
    await selectAudit(auditId);
    setActive("Replenishment");
  };

  const content = {
    "Overview": <Dashboard latest={latest} storeInventory={storeInventory} audits={audits} config={config} onNavigate={navigate} onSelectAudit={handleSelectAudit}/>,
    "Shelf scanner": <Scanner onAudit={addAudit} onAuditUpdated={updateAudit} onNavigate={navigate} config={config}/>,
    "Inventory": <Inventory storeInventory={storeInventory} search={search} config={config} onConfigSaved={syncFromBackend}/>,
    "Replenishment": <Replenishment latest={latest} storeInventory={storeInventory} config={config} onAuditUpdated={updateAudit}/>,
    "Reports": <Reports audits={audits} analytics={analytics} config={config} onSelectAudit={handleSelectAudit}/>,
    "Store Setup": <Settings apiStatus={apiStatus} setApiStatus={setApiStatus} config={config} onConfigSaved={syncFromBackend} onResetDone={syncFromBackend}/>,
  }[active];

  return <div className="app-shell">
    <div className={`mobile-scrim ${mobileOpen ? "show" : ""}`} onClick={() => setMobileOpen(false)}/>
    <div className={`sidebar-wrap ${collapsed ? "collapsed" : ""} ${mobileOpen ? "mobile-open" : ""}`}>
      <Sidebar active={active} onNavigate={navigate} collapsed={collapsed} setCollapsed={setCollapsed} pendingCount={totals.pendingApprovals}/>
    </div>
    <main className="main-area">
      <Topbar title={active} search={search} onSearch={setSearch} onMobileMenu={() => setMobileOpen(true)} apiStatus={apiStatus} latest={latest} storeInventory={storeInventory} config={config} onNavigate={navigate}/>
      <div className="content-area">{content}</div>
      <footer className="app-footer"><span>© 2026 ShelfSense AI</span><span>Smart retail inventory monitoring <i/> Store Manager Edition</span></footer>
    </main>
  </div>;
}
