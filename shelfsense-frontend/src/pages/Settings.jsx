import { useEffect, useRef, useState } from "react";
import {
  Server,
  CheckCircle2,
  AlertCircle,
  MapPin,
  Plus,
  Trash2,
  Save,
  RotateCcw,
  Layers,
  Camera,
  Cpu,
  Boxes,
} from "lucide-react";
import {
  deleteReferenceImage,
  fetchModelMetrics,
  getHealth,
  resetAllAudits,
  saveBusinessParams,
  saveCatalogue,
  saveCategories,
  uploadReferenceImage,
} from "../services/api";
import { pct } from "../services/format";

export default function Settings({ apiStatus, setApiStatus, config, onConfigSaved, onResetDone }) {
  const refInputRef = useRef(null);
  const [health, setHealth] = useState(null);
  const [modelMetrics, setModelMetrics] = useState(null);
  const [showPerClass, setShowPerClass] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const [categories, setCategories] = useState([
    { id: "Juice", name: "Chilled Beverages & Juices", zones: [{ id: "Z1", name: "Zone 1" }] },
  ]);
  const [selectedCatId, setSelectedCatId] = useState("Juice");
  const [newCatName, setNewCatName] = useState("");
  const [newZoneName, setNewZoneName] = useState("");

  const [biz, setBiz] = useState({
    store_name: "ShelfSense Store #01",
    default_unit_price: 40,
    gross_margin_percent: 22,
    manual_audit_minutes_per_zone: 6,
    staff_hourly_cost: 180,
    stockout_lost_sales_factor: 0.65,
  });

  const [draftCat, setDraftCat] = useState(null);
  const [newSkuName, setNewSkuName] = useState("");
  const [newSkuDepth, setNewSkuDepth] = useState(1);
  const [newSkuCap, setNewSkuCap] = useState(12);
  const [newSkuMin, setNewSkuMin] = useState(4);
  const [newSkuBackroom, setNewSkuBackroom] = useState(24);
  const [newSkuPrice, setNewSkuPrice] = useState(40);

  const check = async () => {
    setApiStatus("checking");
    setError("");
    try {
      const [h, mm] = await Promise.all([getHealth(), fetchModelMetrics().catch(() => null)]);
      setHealth(h);
      if (mm) setModelMetrics(mm);
      setApiStatus("ready");
    } catch (e) {
      setHealth(null);
      setError(e.message);
      setApiStatus("offline");
    }
  };

  useEffect(() => {
    check();
  }, []);

  useEffect(() => {
    if (config?.categories?.length) {
      setCategories(JSON.parse(JSON.stringify(config.categories)));
      if (!config.categories.some((c) => c.id === selectedCatId)) {
        setSelectedCatId(config.categories[0].id);
      }
    }
    if (config?.business_params) setBiz((prev) => ({ ...prev, ...config.business_params }));
    if (config?.catalogue) setDraftCat(JSON.parse(JSON.stringify(config.catalogue)));
  }, [config]);

  const activeCategory = categories.find((c) => c.id === selectedCatId) || categories[0];

  const addCategory = () => {
    const name = newCatName.trim();
    if (!name) return;
    const id = name;
    if (categories.some((c) => c.id.toLowerCase() === id.toLowerCase())) return;
    setCategories((prev) => [...prev, { id, name, zones: [{ id: "Z1", name: "Zone 1" }] }]);
    setSelectedCatId(id);
    setNewCatName("");
  };

  const addZoneToCategory = () => {
    if (!activeCategory) return;
    const nextNum = (activeCategory.zones?.length || 0) + 1;
    let zid = `Z${nextNum}`;
    while (activeCategory.zones.some((z) => z.id === zid)) {
      zid = `Z${nextNum + Math.floor(Math.random() * 90 + 10)}`;
    }
    const zname = newZoneName.trim() || `Zone ${nextNum}`;
    setCategories((prev) =>
      prev.map((c) =>
        c.id === activeCategory.id ? { ...c, zones: [...c.zones, { id: zid, name: zname }] } : c
      )
    );
    setNewZoneName("");
  };

  const renameZone = (zid, val) => {
    setCategories((prev) =>
      prev.map((c) =>
        c.id === activeCategory.id
          ? { ...c, zones: c.zones.map((z) => (z.id === zid ? { ...z, name: val } : z)) }
          : c
      )
    );
  };

  const removeZone = (zid) => {
    setCategories((prev) =>
      prev.map((c) =>
        c.id === activeCategory.id && c.zones.length > 1
          ? { ...c, zones: c.zones.filter((z) => z.id !== zid) }
          : c
      )
    );
  };

  const handleSaveCategories = async () => {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await saveCategories(categories);
      await onConfigSaved?.();
      setMsg("Store categories & zones saved.");
    } catch (e) {
      setError(e.message || "Failed to save categories.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInitialStock = async () => {
    if (!draftCat) return;
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await saveCatalogue(draftCat);
      await onConfigSaved?.();
      setMsg("Initial stock levels and product targets saved. Future scans will compare against these baselines.");
    } catch (e) {
      setError(e.message || "Failed to save initial stock.");
    } finally {
      setBusy(false);
    }
  };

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

  const addProductTarget = () => {
    const name = newSkuName.trim();
    if (!name) return;
    const depth = Math.max(1, Number(newSkuDepth) || 1);
    const cap = Math.max(1, Number(newSkuCap) || 12);
    const min = Math.max(0, Math.min(cap - 1, Number(newSkuMin) || 0));
    setDraftCat((prev) => ({
      ...(prev || {
        defaults: { depth_per_facing: 1, capacity: 12, minimum: 4, unit_price: 40, backroom_stock: 24 },
        zones: {},
        zone_targets: {},
      }),
      products: {
        ...(prev?.products || {}),
        [name]: {
          configured: true,
          depth_per_facing: depth,
          capacity: cap,
          minimum: min,
          backroom_stock: Math.max(0, Number(newSkuBackroom) || 0),
          unit_price: Math.max(1, Number(newSkuPrice) || 40),
        },
      },
    }));
    setNewSkuName("");
  };

  const removeProductTarget = (prod) => {
    setDraftCat((prev) => {
      const nextProducts = { ...(prev?.products || {}) };
      delete nextProducts[prod];
      return { ...prev, products: nextProducts };
    });
  };

  const handleSaveBiz = async () => {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await saveBusinessParams({
        ...biz,
        default_unit_price: Number(biz.default_unit_price),
        gross_margin_percent: Number(biz.gross_margin_percent),
        manual_audit_minutes_per_zone: Number(biz.manual_audit_minutes_per_zone),
        staff_hourly_cost: Number(biz.staff_hourly_cost),
        stockout_lost_sales_factor: Number(biz.stockout_lost_sales_factor),
      });
      await onConfigSaved?.();
      setMsg("Manager profile & cost settings saved.");
    } catch (e) {
      setError(e.message || "Failed to save settings.");
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm("Clear all saved shelf audits, images, and CSV logs to start fresh?")) return;
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const res = await resetAllAudits(true);
      await onResetDone?.();
      setMsg(`Cleared ${res.deleted_files} audit file(s). Ready for fresh scans.`);
    } catch (e) {
      setError(e.message || "Failed to reset audit data.");
    } finally {
      setBusy(false);
    }
  };

  const handleRefUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const res = await uploadReferenceImage(file);
      await Promise.all([check(), onConfigSaved?.()]);
      setMsg(
        `Saved empty shelf reference (${res.dimensions?.[0]}×${res.dimensions?.[1]}). Future scans of matching dimensions will verify empty spaces.`
      );
    } catch (err) {
      setError(err.message || "Failed to upload reference image.");
    } finally {
      setBusy(false);
      if (refInputRef.current) refInputRef.current.value = "";
    }
  };

  const handleRefDelete = async () => {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await deleteReferenceImage();
      await Promise.all([check(), onConfigSaved?.()]);
      setMsg("Removed empty shelf reference image.");
    } catch (err) {
      setError(err.message || "Failed to remove reference image.");
    } finally {
      setBusy(false);
    }
  };

  const testSplit =
    (modelMetrics?.overall || []).find((m) => m.split === "test") || (modelMetrics?.overall || [])[0];
  const perClassTest = (modelMetrics?.per_class || []).filter((c) => c.split === "test");
  const availableClasses = (config?.classes || []).filter((c) => !draftCat?.products?.[c]);

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STORE CONFIGURATION &amp; BASELINES</div>
          <h1>Store Setup</h1>
          <p>Configure store categories, shelf zones, manager-defined initial stock targets, and cost parameters.</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="secondary-button" onClick={check}>
            Check API
          </button>
          <button type="button" className="secondary-button text-red" disabled={busy} onClick={handleReset}>
            <RotateCcw size={15} /> Reset all audits
          </button>
        </div>
      </div>

      {msg && (
        <div className="success-banner">
          <CheckCircle2 size={16} />
          {msg}
        </div>
      )}
      {error && (
        <div className="error-banner">
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      <section className="panel settings-panel">
        <div className="settings-heading">
          <div className="settings-icon">
            <Server size={20} />
          </div>
          <div>
            <h2>FastAPI backend</h2>
            <p>Connection &amp; inference runtime status</p>
          </div>
          <span className={`connection-pill ${apiStatus === "ready" ? "online" : "offline"}`}>
            <i />
            {apiStatus === "ready" ? "Connected" : "Offline"}
          </span>
        </div>
        {health && (
          <div className="health-result success-banner">
            <CheckCircle2 size={17} />
            <span>
              Status: <b>{health.status}</b> · Categories: <b>{health.categories_count ?? 1}</b> · Active Zones:{" "}
              <b>{health.zones_count ?? 1}</b> · Generic Fallback:{" "}
              <b>{health.generic_enabled ? "Enabled" : "Off"}</b> · Video:{" "}
              <b>{health.video_enabled ? "Enabled" : "Disabled"}</b>
            </span>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>
              <Layers size={16} className="inline-icon" /> 1. Store Categories &amp; Zones
            </h2>
            <p>Keep 1 zone for a single cooler, or add zones for each aisle/display rack.</p>
          </div>
          <button type="button" className="primary-button small" disabled={busy} onClick={handleSaveCategories}>
            <Save size={14} /> Save structure
          </button>
        </div>

        <div className="add-sku-bar">
          <label>
            Active Category:
            <select value={activeCategory?.id || "Juice"} onChange={(e) => setSelectedCatId(e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <input
            placeholder="Optional new category (e.g. Snacks)"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
          />
          <button type="button" className="secondary-button small" onClick={addCategory}>
            <Plus size={14} /> Add category
          </button>
        </div>

        {activeCategory && (
          <>
            <div className="add-sku-bar" style={{ background: "#f8fafd" }}>
              <span>
                <MapPin size={14} className="inline-icon" /> Zones inside <b>{activeCategory.name}</b>:
              </span>
              <input
                placeholder={`Zone name (e.g. Zone ${(activeCategory.zones?.length || 0) + 1} - Left Cooler)`}
                style={{ flex: 1, minWidth: 200 }}
                value={newZoneName}
                onChange={(e) => setNewZoneName(e.target.value)}
              />
              <button type="button" className="secondary-button small" onClick={addZoneToCategory}>
                <Plus size={14} /> Add zone
              </button>
            </div>

            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Zone ID</th>
                    <th>Zone Name</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {(activeCategory.zones || []).map((z) => (
                    <tr key={z.id}>
                      <td>
                        <span className="shelf-tag">{z.id}</span>
                      </td>
                      <td>
                        <input
                          className="inline-note"
                          style={{ width: 280 }}
                          value={z.name}
                          onChange={(e) => renameZone(z.id, e.target.value)}
                        />
                      </td>
                      <td>
                        {activeCategory.zones.length > 1 && (
                          <button
                            type="button"
                            className="icon-button"
                            title="Remove zone"
                            onClick={() => removeZone(z.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>
              <Boxes size={16} className="inline-icon" /> 2. Shelf Configuration &amp; Depth per Facing
            </h2>
            <p>
              Set <b>Depth / Facing</b> (bottles behind each front-row bottle) and <b>Shelf Capacity</b> once per SKU.
              Estimated Shelf Stock = Visible Detected × Depth.
            </p>
          </div>
          <button
            type="button"
            className="primary-button small"
            disabled={busy || !draftCat}
            onClick={handleSaveInitialStock}
          >
            <Save size={14} /> Save shelf config
          </button>
        </div>

        <div className="add-sku-bar">
          <input
            list="known-sku-classes"
            placeholder="Add product (e.g. Coca-Cola)"
            style={{ flex: 1, minWidth: 160 }}
            value={newSkuName}
            onChange={(e) => setNewSkuName(e.target.value)}
          />
          <datalist id="known-sku-classes">
            {availableClasses.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <label>
            Depth / Facing
            <input type="number" min={1} value={newSkuDepth} onChange={(e) => setNewSkuDepth(e.target.value)} />
          </label>
          <label>
            Shelf Capacity
            <input type="number" min={1} value={newSkuCap} onChange={(e) => setNewSkuCap(e.target.value)} />
          </label>
          <label>
            Low Min
            <input type="number" min={0} value={newSkuMin} onChange={(e) => setNewSkuMin(e.target.value)} />
          </label>
          <label>
            Backroom
            <input type="number" min={0} value={newSkuBackroom} onChange={(e) => setNewSkuBackroom(e.target.value)} />
          </label>
          <label>
            Price (₹)
            <input type="number" min={1} value={newSkuPrice} onChange={(e) => setNewSkuPrice(e.target.value)} />
          </label>
          <button type="button" className="secondary-button small" onClick={addProductTarget}>
            <Plus size={14} /> Add product
          </button>
        </div>

        {draftCat && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Depth / Facing</th>
                  <th>Shelf Capacity (Max)</th>
                  <th>Low-Stock Min</th>
                  <th>Backroom Stock</th>
                  <th>Unit Price (₹)</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(draftCat.products || {}).map(([prod, cfg]) => {
                  const unconfigured = cfg.configured === false || !cfg.capacity;
                  return (
                    <tr key={prod}>
                      <td>
                        <b>{prod}</b>
                        {unconfigured && <div className="sub-meta text-orange">Not configured</div>}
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
                      <td>
                        <button
                          type="button"
                          className="icon-button"
                          title="Remove product"
                          onClick={() => removeProductTarget(prod)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>3. Manager Profile &amp; Store Cost Parameters</h2>
            <p>Used for business impact &amp; manual auditing savings in Reports</p>
          </div>
          <button type="button" className="primary-button small" disabled={busy} onClick={handleSaveBiz}>
            <Save size={14} /> Save profile
          </button>
        </div>
        <div className="biz-params-grid">
          <label>
            Store name
            <input value={biz.store_name} onChange={(e) => setBiz({ ...biz, store_name: e.target.value })} />
          </label>
          <label>
            Avg unit price (₹)
            <input
              type="number"
              min={1}
              value={biz.default_unit_price}
              onChange={(e) => setBiz({ ...biz, default_unit_price: e.target.value })}
            />
          </label>
          <label>
            Gross margin (%)
            <input
              type="number"
              min={1}
              max={90}
              value={biz.gross_margin_percent}
              onChange={(e) => setBiz({ ...biz, gross_margin_percent: e.target.value })}
            />
          </label>
          <label>
            Manual audit time / zone (min)
            <input
              type="number"
              step="0.5"
              min={0.5}
              value={biz.manual_audit_minutes_per_zone}
              onChange={(e) => setBiz({ ...biz, manual_audit_minutes_per_zone: e.target.value })}
            />
          </label>
          <label>
            Staff hourly wage (₹)
            <input
              type="number"
              min={10}
              value={biz.staff_hourly_cost}
              onChange={(e) => setBiz({ ...biz, staff_hourly_cost: e.target.value })}
            />
          </label>
          <label>
            Stockout lost-sales factor
            <input
              type="number"
              step="0.05"
              min={0.1}
              max={1}
              value={biz.stockout_lost_sales_factor}
              onChange={(e) => setBiz({ ...biz, stockout_lost_sales_factor: e.target.value })}
            />
          </label>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>
              <Camera size={16} className="inline-icon" /> 4. Empty Shelf Reference Image (Optional)
            </h2>
            <p>
              Upload a photo of your empty rack from the same angle &amp; resolution to verify detected gaps against bare
              shelf background.
            </p>
          </div>
          <span className={`connection-pill ${health?.reference_configured ? "online" : "offline"}`}>
            <i />
            {health?.reference_configured ? "Configured" : "Not configured"}
          </span>
        </div>
        <div className="row-actions">
          <input ref={refInputRef} type="file" accept="image/*" hidden onChange={handleRefUpload} />
          <button
            type="button"
            className="secondary-button small"
            disabled={busy}
            onClick={() => refInputRef.current?.click()}
          >
            <Camera size={14} /> {health?.reference_configured ? "Replace empty reference" : "Upload empty shelf photo"}
          </button>
          {health?.reference_configured && (
            <button type="button" className="secondary-button small text-red" disabled={busy} onClick={handleRefDelete}>
              <Trash2 size={14} /> Remove reference
            </button>
          )}
        </div>
      </section>

      {testSplit && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>
                <Cpu size={16} className="inline-icon" /> Computer Vision Model Accuracy ({testSplit.split.toUpperCase()}{" "}
                split)
              </h2>
              <p>
                Custom YOLOv8 + SAHI sliced inference across {modelMetrics?.classes?.length || 13} beverage SKUs.
              </p>
            </div>
            <button type="button" className="secondary-button small" onClick={() => setShowPerClass((v) => !v)}>
              {showPerClass ? "Hide SKU metrics" : "View per-SKU accuracy"}
            </button>
          </div>
          <div className="impact-grid" style={{ marginTop: 4, marginBottom: showPerClass ? 14 : 0 }}>
            <div>
              <small>mAP@50</small>
              <strong>{pct((testSplit.mAP50 || 0) * 100)}</strong>
            </div>
            <div>
              <small>Precision</small>
              <strong>{pct((testSplit.precision || 0) * 100)}</strong>
            </div>
            <div>
              <small>Recall</small>
              <strong>{pct((testSplit.recall || 0) * 100)}</strong>
            </div>
            <div>
              <small>mAP@50-95</small>
              <strong>{pct((testSplit.mAP50_95 || 0) * 100)}</strong>
            </div>
          </div>
          {showPerClass && perClassTest.length > 0 && (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>SKU / Brand</th>
                    <th>Test Boxes</th>
                    <th>Precision</th>
                    <th>Recall</th>
                    <th>mAP@50</th>
                  </tr>
                </thead>
                <tbody>
                  {perClassTest.map((c) => (
                    <tr key={c.product}>
                      <td>
                        <b>{c.product}</b>
                      </td>
                      <td className="tabular">{c.support_boxes}</td>
                      <td className="tabular">{pct((c.precision || 0) * 100)}</td>
                      <td className="tabular">{pct((c.recall || 0) * 100)}</td>
                      <td className="tabular">
                        <b>{pct((c.mAP50 || 0) * 100)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
