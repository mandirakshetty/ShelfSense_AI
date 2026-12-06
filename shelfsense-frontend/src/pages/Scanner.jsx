import { useEffect, useRef, useState } from "react";
import {
  Upload,
  ScanLine,
  X,
  FileImage,
  FileVideo,
  CheckCircle2,
  AlertCircle,
  Download,
  RefreshCw,
  ArrowRight,
  MapPin,
  BookmarkCheck,
  Columns2,
} from "lucide-react";
import StatusBadge from "../components/StatusBadge";
import EmptyState from "../components/EmptyState";
import { SkeletonStatGrid, SkeletonTable } from "../components/Skeleton";
import { analyseShelfBatch, analyseVideo, setAuditBaseline } from "../services/api";
import { fmt, pct, downloadCsv, categoryLabel } from "../services/format";

export default function Scanner({ onAudit, onAuditUpdated, onNavigate, config }) {
  const inputRef = useRef(null);
  const categories = config?.categories?.length
    ? config.categories
    : [{ id: "Juice", name: "Chilled Beverages & Juices", zones: [{ id: "Z1", name: "Zone 1" }] }];
  const [category, setCategory] = useState(categories[0]?.id || "Juice");
  const activeCat = categories.find((c) => c.id === category) || categories[0];
  const zones = activeCat?.zones?.length ? activeCat.zones : [{ id: "Z1", name: "Zone 1" }];
  const [zoneId, setZoneId] = useState(zones[0]?.id || "Z1");
  const [scanMode, setScanMode] = useState("replace");
  const [videoMode, setVideoMode] = useState("best_frame");
  const [autoTrack, setAutoTrack] = useState(true);

  const [files, setFiles] = useState([]);
  const [mediaType, setMediaType] = useState("image");
  const [previews, setPreviews] = useState([]);
  const [selectedPreviewIdx, setSelectedPreviewIdx] = useState(0);
  const [compareView, setCompareView] = useState("annotated"); // "annotated" | "original" | "split"
  const [report, setReport] = useState(null);
  const [activeImgIdx, setActiveImgIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [baselineBusy, setBaselineBusy] = useState(false);
  const [baselineMsg, setBaselineMsg] = useState("");
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    if (!categories.some((c) => c.id === category)) setCategory(categories[0].id);
  }, [categories, category]);

  useEffect(() => {
    if (!zones.some((z) => z.id === zoneId)) setZoneId(zones[0].id);
  }, [zones, zoneId]);

  useEffect(() => {
    return () => {
      previews.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [previews]);

  const choose = (fileList) => {
    const arr = Array.from(fileList || []);
    if (!arr.length) return;

    previews.forEach((url) => URL.revokeObjectURL(url));

    const hasVid = arr.some((f) => f.type.startsWith("video/"));
    if (hasVid) {
      if (arr.length > 1) {
        setError("Upload 1 short video at a time, or select multiple shelf images.");
        return;
      }
      const vf = arr[0];
      if (vf.size > 60 * 1024 * 1024) {
        setError("Video exceeds the backend's 60 MB upload limit.");
        return;
      }
      setFiles([vf]);
      setMediaType("video");
      setPreviews([URL.createObjectURL(vf)]);
      setSelectedPreviewIdx(0);
    } else {
      const imgs = arr.filter((f) => f.type.startsWith("image/"));
      if (!imgs.length) {
        setError("Please select shelf image(s) (JPG, PNG, WEBP) or a short video (MP4, MOV, WEBM).");
        return;
      }
      if (imgs.some((f) => f.size > 20 * 1024 * 1024)) {
        setError("One or more images exceed the 20 MB per-file limit.");
        return;
      }
      setFiles(imgs);
      setMediaType("image");
      setPreviews(imgs.map((f) => URL.createObjectURL(f)));
      setSelectedPreviewIdx(0);
    }
    setReport(null);
    setActiveImgIdx(0);
    setCompareView("annotated");
    setBaselineMsg("");
    setError("");
  };

  const run = async () => {
    if (!files.length) return;
    setBusy(true);
    setError("");
    setBaselineMsg("");
    try {
      const opts = { category, zoneId, scanMode, autoTrack, videoMode };
      const data =
        mediaType === "video" ? await analyseVideo(files[0], opts) : await analyseShelfBatch(files, opts);
      setReport(data);
      setActiveImgIdx(0);
      setCompareView("annotated");
      await onAudit(data, files.length > 1 ? `${files.length} shelf images` : files[0].name);
    } catch (e) {
      setError(e.message || "Shelf analysis failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSetBaseline = async () => {
    if (!report?.audit_id) return;
    setBaselineBusy(true);
    setError("");
    setBaselineMsg("");
    try {
      const updated = await setAuditBaseline(report.audit_id);
      setReport((prev) => ({ ...prev, ...updated }));
      await onAuditUpdated?.(updated);
      setBaselineMsg(
        "Saved these counts as your Initial Baseline Stock (100%). Future scans of this zone will show % remaining vs today."
      );
    } catch (e) {
      setError(e.message || "Failed to save baseline.");
    } finally {
      setBaselineBusy(false);
    }
  };

  const clear = () => {
    previews.forEach((url) => URL.revokeObjectURL(url));
    setFiles([]);
    setPreviews([]);
    setSelectedPreviewIdx(0);
    setReport(null);
    setError("");
    setBaselineMsg("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const annotatedList = report?.annotated_images?.length
    ? report.annotated_images
    : report?.annotated_image
    ? [{ index: 1, annotated_image: report.annotated_image }]
    : [];
  const currentAnnotated = annotatedList[activeImgIdx]?.annotated_image || report?.annotated_image || "";
  const currentOriginal = mediaType === "image" ? previews[activeImgIdx] || previews[0] || "" : "";

  const detections = report?.detections || [];
  const uncertainDetections = report?.uncertain_detections || [];
  const unknownDetections = report?.unknown_detections || [];
  const gaps = report?.empty_regions || [];
  const videoMeta = report?.video_summary;

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">COMPUTER VISION</div>
          <h1>Shelf scanner</h1>
          <p>
            Upload one or multiple shelf photos (or a short video) to count products, detect empty spaces, and generate
            replenishment alerts.
          </p>
        </div>
        <div className="mode-chip">
          <span />
          YOLOv8 + SAHI · Multi-Image · Video
        </div>
      </div>

      <div className="scanner-layout">
        <section className="panel upload-panel">
          <div className="panel-heading">
            <div>
              <h2>1. Select category, zone &amp; upload media</h2>
              <p>Select multiple photos at once to sum a wide cooler, or upload a short shelf clip.</p>
            </div>
            <span className="step-number">01</span>
          </div>

          <div className="zone-select-box">
            <div className="two-col-selects">
              <label>
                <span>Category</span>
                <select value={category} onChange={(e) => setCategory(e.target.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>
                  <MapPin size={12} className="inline-icon" /> Zone
                </span>
                <select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                  {zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="pill-tabs" style={{ marginTop: 2 }}>
              <button
                type="button"
                className={`pill-tab ${scanMode === "replace" ? "active" : ""}`}
                onClick={() => setScanMode("replace")}
              >
                New snapshot (Replace {zoneId})
              </button>
              <button
                type="button"
                className={`pill-tab ${scanMode === "add" ? "active" : ""}`}
                onClick={() => setScanMode("add")}
              >
                Add to {zoneId} total (+)
              </button>
            </div>
            <label className="checkbox-inline">
              <input type="checkbox" checked={autoTrack} onChange={(e) => setAutoTrack(e.target.checked)} />
              <span>Auto-track detected brands for future stockout alerts</span>
            </label>
          </div>

          {!files.length ? (
            <div
              className={`dropzone ${drag ? "dragging" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                choose(e.dataTransfer.files);
              }}
              onClick={() => inputRef.current?.click()}
            >
              <div className="upload-icon">
                <Upload size={25} />
              </div>
              <h3>Drop shelf image(s) or a video here</h3>
              <p>
                or <b>browse files</b> (select 1 or multiple shelf photos)
              </p>
              <small>Images (JPG, PNG, WEBP · max 20 MB each) or Video (MP4, MOV, WEBM · max 60 MB)</small>
              <input
                ref={inputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                hidden
                onChange={(e) => choose(e.target.files)}
              />
            </div>
          ) : (
            <div className="selected-file">
              {mediaType === "video" ? (
                <video src={previews[0]} controls className="video-preview" />
              ) : (
                <img src={previews[selectedPreviewIdx] || previews[0]} alt="Selected shelf preview" />
              )}
              {mediaType === "image" && previews.length > 1 && (
                <div className="thumb-strip">
                  {previews.map((src, idx) => (
                    <button
                      type="button"
                      key={idx}
                      className={`thumb-item ${selectedPreviewIdx === idx ? "active" : ""}`}
                      onClick={() => setSelectedPreviewIdx(idx)}
                    >
                      <img src={src} alt={`Preview ${idx + 1}`} />
                      <span>#{idx + 1}</span>
                    </button>
                  ))}
                </div>
              )}
              {mediaType === "video" && (
                <div className="pill-tabs" style={{ padding: "10px 12px 2px" }}>
                  <button
                    type="button"
                    className={`pill-tab ${videoMode === "best_frame" ? "active" : ""}`}
                    onClick={() => setVideoMode("best_frame")}
                  >
                    Stationary shelf (best frame)
                  </button>
                  <button
                    type="button"
                    className={`pill-tab ${videoMode === "pan_keyframes" ? "active" : ""}`}
                    onClick={() => setVideoMode("pan_keyframes")}
                  >
                    Panning video (3 keyframes)
                  </button>
                </div>
              )}
              <div className="file-meta">
                <div className="file-icon">{mediaType === "video" ? <FileVideo size={18} /> : <FileImage size={18} />}</div>
                <div>
                  <strong>{files.length > 1 ? `${files.length} shelf images selected` : files[0].name}</strong>
                  <small>
                    {(files.reduce((s, f) => s + f.size, 0) / 1024 / 1024).toFixed(2)} MB ·{" "}
                    {categoryLabel(config, category)} / {zoneId} ({scanMode === "add" ? "Add to total" : "New snapshot"})
                  </small>
                </div>
                <button type="button" className="icon-button" onClick={clear} aria-label="Remove files">
                  <X size={17} />
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="error-banner" style={{ marginTop: 12 }}>
              <AlertCircle size={17} />
              {error}
            </div>
          )}

          <div className="upload-actions">
            {files.length > 0 && (
              <button type="button" className="secondary-button" onClick={clear}>
                Clear
              </button>
            )}
            <button type="button" className="primary-button" disabled={!files.length || busy} onClick={run}>
              {busy ? (
                <>
                  <RefreshCw className="spin" size={16} /> Analysing...
                </>
              ) : (
                <>
                  <ScanLine size={16} /> Count &amp; update stock
                </>
              )}
            </button>
          </div>
        </section>

        <section className="panel preview-panel">
          <div className="panel-heading">
            <div>
              <h2>2. Detection &amp; comparison preview</h2>
              <p>Compare original shelf photo against AI bounding boxes &amp; detected gaps</p>
            </div>
            <div className="toolbar-controls wrap-toolbar">
              {currentAnnotated && currentOriginal && (
                <div className="pill-tabs">
                  <button
                    type="button"
                    className={`pill-tab ${compareView === "annotated" ? "active" : ""}`}
                    onClick={() => setCompareView("annotated")}
                  >
                    Annotated CV
                  </button>
                  <button
                    type="button"
                    className={`pill-tab ${compareView === "original" ? "active" : ""}`}
                    onClick={() => setCompareView("original")}
                  >
                    Original
                  </button>
                  <button
                    type="button"
                    className={`pill-tab ${compareView === "split" ? "active" : ""}`}
                    onClick={() => setCompareView("split")}
                  >
                    <Columns2 size={12} /> Compare
                  </button>
                </div>
              )}
              {annotatedList.length > 1 && (
                <div className="pill-tabs">
                  {annotatedList.map((item, idx) => (
                    <button
                      type="button"
                      key={idx}
                      className={`pill-tab ${activeImgIdx === idx ? "active" : ""}`}
                      onClick={() => setActiveImgIdx(idx)}
                    >
                      Photo {idx + 1} ({item.detected_count})
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {busy ? (
            <div style={{ display: "grid", gap: 14 }}>
              <SkeletonStatGrid count={3} />
              <SkeletonTable rows={4} />
            </div>
          ) : currentAnnotated ? (
            <>
              {compareView === "split" && currentOriginal ? (
                <div className="comparison-split">
                  <div className="comparison-pane">
                    <div className="comparison-label">Original Shelf Image</div>
                    <img src={currentOriginal} alt="Original shelf upload" />
                  </div>
                  <div className="comparison-pane">
                    <div className="comparison-label">AI Detections &amp; Empty Gaps</div>
                    <img src={currentAnnotated} alt="Annotated shelf detections" />
                  </div>
                </div>
              ) : (
                <div className="annotated-frame">
                  <img
                    src={compareView === "original" && currentOriginal ? currentOriginal : currentAnnotated}
                    alt={compareView === "original" ? "Original shelf image" : "Annotated shelf detections"}
                  />
                </div>
              )}

              <div className="preview-legend">
                <span>
                  <i className="legend-green" />
                  Recognised product
                </span>
                <span>
                  <i className="legend-orange" />
                  Low-confidence
                </span>
                <span>
                  <i className="legend-purple" />
                  Unknown product
                </span>
                <span>
                  <i className="legend-red" />
                  Empty gap (~missing units)
                </span>
              </div>

              <div className="row-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    const a = document.createElement("a");
                    a.href = currentAnnotated;
                    a.download = `shelfsense-${report.audit_id?.slice(0, 8) || "annotated"}.jpg`;
                    a.click();
                  }}
                >
                  <Download size={15} /> Download image
                </button>
                <button type="button" className="secondary-button" disabled={baselineBusy} onClick={handleSetBaseline}>
                  <BookmarkCheck size={15} /> {baselineBusy ? "Saving..." : "Set as Initial Baseline"}
                </button>
                <button type="button" className="primary-button" onClick={() => onNavigate?.("Inventory")}>
                  View Inventory <ArrowRight size={15} />
                </button>
              </div>
              {baselineMsg && (
                <div className="success-banner" style={{ marginTop: 12 }}>
                  <CheckCircle2 size={15} />
                  {baselineMsg}
                </div>
              )}
            </>
          ) : (
            <EmptyState
              title="Your annotated image appears here"
              text="Upload shelf image(s) or a short video to see product counts, unknown items, and empty shelf gaps."
            />
          )}
        </section>
      </div>

      {report && (
        <div className="page-stack result-section">
          <div className="section-title">
            <div>
              <div className="eyebrow">
                SCAN RESULT · {categoryLabel(config, report.category)} / {report.zone_name || report.zone_id}
              </div>
              <h2>Total stock counted</h2>
            </div>
            <span className="completed">
              <CheckCircle2 size={15} /> {report.summary?.images_scanned || 1} image(s) summed
            </span>
          </div>

          <div className="result-kpis">
            <div>
              <small>Visible bottles detected</small>
              <strong>{fmt(report.summary?.total_detected ?? detections.length)}</strong>
            </div>
            <div>
              <small>Estimated shelf stock</small>
              <strong>
                {report.summary?.total_estimated_stock != null
                  ? fmt(report.summary.total_estimated_stock)
                  : "Not configured"}
              </strong>
            </div>
            <div>
              <small>Shelf capacity utilization</small>
              <strong>{report.summary?.shelf_availability == null ? "—" : pct(report.summary.shelf_availability)}</strong>
            </div>
            <div>
              <small>Potential empty spaces</small>
              <strong className="text-red">
                {fmt(report.summary?.empty_regions)} (~{fmt(report.summary?.estimated_missing_units || 0)} slots)
              </strong>
            </div>
            <div>
              <small>Refill / review needed</small>
              <strong className="text-orange">
                {fmt(report.summary?.proposed_refill_units)}
                {(report.summary?.unconfigured_products || 0) > 0 && ` (+${report.summary.unconfigured_products} setup)`}
              </strong>
            </div>
          </div>

          {videoMeta && (
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Video frame sampling</h2>
                  <p>
                    Duration: {videoMeta.duration_sec}s · {videoMeta.frames_analysed} frames sampled · Best frame at{" "}
                    {videoMeta.selected_timestamp_sec}s
                  </p>
                </div>
                <span className="counter">VIDEO</span>
              </div>
              <div className="detection-chips">
                {(videoMeta.frame_timeline || []).map((f) => (
                  <div
                    className={`detection-chip ${f.frame_index === videoMeta.selected_frame_index ? "selected-chip" : ""}`}
                    key={f.frame_index}
                  >
                    <span>t={f.timestamp_sec}s</span>
                    <b>{f.recognised_count} units</b>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Detected vs Estimated Shelf Stock ({report.zone_name || report.zone_id})</h2>
                <p>
                  Visible front-row counts detected by CV vs estimated shelf stock (visible × depth) vs configured
                  capacity.
                </p>
              </div>
              <button
                type="button"
                className="secondary-button small"
                onClick={() => downloadCsv(report.inventory || [], "shelfsense-scan-summary.csv")}
              >
                <Download size={14} /> Export CSV
              </button>
            </div>
            {report.inventory?.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Visible Detected</th>
                      <th>Depth / Facing</th>
                      <th>Estimated Stock</th>
                      <th>Shelf Capacity</th>
                      <th>Utilization %</th>
                      <th>Order Needed</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.inventory.map((r, i) => {
                      const isCfg = r.configured !== false && (r.capacity ?? 0) > 0;
                      const estStock = isCfg ? r.estimated_shelf_stock ?? r.visible_count : null;
                      return (
                        <tr key={i}>
                          <td>
                            <b>{r.product}</b>
                          </td>
                          <td className="tabular">
                            <b>{fmt(r.visible_count)}</b>
                          </td>
                          <td className="tabular">{isCfg ? `×${r.depth_per_facing ?? 1}` : "Not configured"}</td>
                          <td className="tabular">
                            {isCfg ? <b>{fmt(estStock)}</b> : <span className="muted">Not configured</span>}
                          </td>
                          <td className="tabular">
                            {isCfg ? fmt(r.initial_stock ?? r.capacity) : <span className="muted">Not configured</span>}
                          </td>
                          <td className="tabular">
                            {isCfg && r.availability_percent != null ? pct(r.availability_percent) : "—"}
                          </td>
                          <td className="tabular">
                            {r.proposed_refill > 0 ? <b className="text-orange">{r.proposed_refill}</b> : "—"}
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
              <p className="muted">No products detected in this scan.</p>
            )}
          </section>

          {gaps.length > 0 && (
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Empty spaces detected</h2>
                  <p>Horizontal shelf gaps &amp; empty tiers spotted by computer vision.</p>
                </div>
              </div>
              <div className="gap-pills">
                {gaps.map((g, idx) => (
                  <span key={idx} className="gap-pill">
                    <StatusBadge status={g.status} /> {g.shelf_id} · {g.width_percent}% width (~
                    {g.estimated_missing_units} missing)
                  </span>
                ))}
              </div>
            </section>
          )}

          {(uncertainDetections.length > 0 || unknownDetections.length > 0) && (
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Review items (low-confidence &amp; unknown products)</h2>
                  <p>Detections flagged by CV for quick visual verification — unknown items are not treated as empty space.</p>
                </div>
                <span className="counter">{uncertainDetections.length + unknownDetections.length}</span>
              </div>
              <div className="gap-pills">
                {uncertainDetections.slice(0, 12).map((u, idx) => (
                  <span key={`unc-${idx}`} className="gap-pill">
                    <StatusBadge status="Uncertain" /> {u.product} ({Math.round((u.confidence || 0) * 100)}%)
                  </span>
                ))}
                {unknownDetections.length > 0 && (
                  <span className="gap-pill">
                    <StatusBadge status="Unknown" /> {unknownDetections.length} unrecognised item(s) detected by generic model
                  </span>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
