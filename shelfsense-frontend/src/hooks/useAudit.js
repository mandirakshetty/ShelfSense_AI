import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchAnalytics,
  fetchAuditDetail,
  fetchAudits,
  fetchConfig,
  fetchStoreInventory,
} from "../services/api";

const KEY = "shelfsense.auditHistory.v3";

function stripImage(report) {
  if (!report) return report;
  const { annotated_image, annotated_images, ...rest } = report;
  return rest;
}

export function useAudit() {
  const [audits, setAudits] = useState(() => {
    try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
  });
  const [storeInventory, setStoreInventory] = useState(null);
  const [config, setConfig] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [activeAuditId, setActiveAuditId] = useState(null);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(audits.slice(0, 30)));
    } catch {
      // ignore
    }
  }, [audits]);

  const refreshConfig = useCallback(async () => {
    try {
      const cfg = await fetchConfig();
      setConfig(cfg);
      return cfg;
    } catch {
      return null;
    }
  }, []);

  const refreshStoreInventory = useCallback(async (filters = {}) => {
    try {
      const data = await fetchStoreInventory(filters);
      setStoreInventory(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  const refreshAnalytics = useCallback(async (filters = {}) => {
    try {
      const data = await fetchAnalytics(filters);
      setAnalytics(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  const syncFromBackend = useCallback(async () => {
    try {
      const [{ audits: serverAudits }] = await Promise.all([
        fetchAudits({ limit: 50 }),
        refreshConfig(),
        refreshStoreInventory(),
        refreshAnalytics(),
      ]);
      if (!serverAudits?.length) {
        setAudits([]);
        setActiveAuditId(null);
        return;
      }
      let topDetail = null;
      try {
        topDetail = stripImage(await fetchAuditDetail(serverAudits[0].audit_id));
      } catch {
        topDetail = null;
      }
      setAudits(prev => {
        const prevMap = new Map(prev.map(a => [a.audit_id, a]));
        return serverAudits.map((sa, idx) =>
          idx === 0 && topDetail
            ? { ...prevMap.get(sa.audit_id), ...topDetail }
            : { ...prevMap.get(sa.audit_id), ...sa }
        );
      });
    } catch {
      // offline fallback
    }
  }, [refreshConfig, refreshStoreInventory, refreshAnalytics]);

  useEffect(() => {
    syncFromBackend();
  }, [syncFromBackend]);

  const latest = useMemo(() => {
    if (activeAuditId) {
      return audits.find(a => a.audit_id === activeAuditId) || audits[0] || null;
    }
    return audits[0] || null;
  }, [audits, activeAuditId]);

  const addAudit = useCallback(async (report, filename) => {
    const light = stripImage(report);
    const enriched = {
      ...light,
      source_filename: filename || light.source_filename || "Shelf media",
      client_saved_at: new Date().toISOString(),
    };
    setAudits(prev => [enriched, ...prev.filter(a => a.audit_id !== enriched.audit_id)].slice(0, 50));
    setActiveAuditId(enriched.audit_id);
    await Promise.all([refreshStoreInventory(), refreshAnalytics(), refreshConfig()]);
  }, [refreshStoreInventory, refreshAnalytics, refreshConfig]);

  const updateAudit = useCallback(async (updatedReport) => {
    const light = stripImage(updatedReport);
    setAudits(prev => prev.map(a => a.audit_id === light.audit_id ? { ...a, ...light } : a));
    await Promise.all([refreshStoreInventory(), refreshAnalytics(), refreshConfig()]);
  }, [refreshStoreInventory, refreshAnalytics, refreshConfig]);

  const selectAudit = useCallback(async (auditId) => {
    setActiveAuditId(auditId);
    try {
      const detail = stripImage(await fetchAuditDetail(auditId));
      setAudits(prev => prev.map(a => a.audit_id === auditId ? { ...a, ...detail } : a));
      return detail;
    } catch {
      return audits.find(a => a.audit_id === auditId) || null;
    }
  }, [audits]);

  const totals = useMemo(() => {
    const s = storeInventory?.summary || latest?.summary || {};
    return {
      zonesScanned: s.zones_scanned ?? (latest ? 1 : 0),
      detections: s.total_detected ?? latest?.detections?.length ?? 0,
      initialStock: s.total_initial_stock ?? 0,
      uncertain: latest?.summary?.uncertain_products ?? 0,
      availability: s.shelf_availability,
      lowStock: s.low_stock_products ?? 0,
      stockouts: s.stockout_products ?? 0,
      excessProducts: s.excess_products ?? 0,
      excessUnits: s.excess_units ?? 0,
      empty: s.empty_regions ?? 0,
      proposed: s.proposed_refill_units ?? 0,
      confirmed: s.replenishment_units ?? 0,
      pendingApprovals: s.pending_approvals ?? 0,
      approvedItems: s.approved_items ?? 0,
      restockedItems: s.restocked_items ?? 0,
      revenueAtRisk: s.revenue_at_risk ?? 0,
      revenueProtected: s.revenue_protected ?? 0,
    };
  }, [storeInventory, latest]);

  return {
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
    refreshConfig,
    refreshStoreInventory,
    refreshAnalytics,
  };
}
