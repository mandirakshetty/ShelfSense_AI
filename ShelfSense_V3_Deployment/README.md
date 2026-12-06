# ShelfSense AI — Backend Deployment (V3)

FastAPI + YOLOv8 + SAHI computer-vision backend for Smart Retail Inventory Management (Chilled Beverages & Juices).

## Setup & Run
1. Open a terminal in `ShelfSense_V3_Deployment`.
2. Activate the Python virtual environment (`.\myenv\Scripts\Activate.ps1` on Windows, or create one and `pip install -r requirements.txt`).
3. Start the API server:
   ```powershell
   uvicorn main:app --host 127.0.0.1 --port 8000
   ```
4. Verify API docs at `http://127.0.0.1:8000/docs` and `GET /health`.

## Key Endpoints
- `GET /health` — Server status, configured categories/zones, generic fallback & video status.
- `POST /predict` — Single or multi-image batch shelf scan (`file` or `files`, with `category`, `zone_id`, `scan_mode`, `auto_track`).
- `POST /predict-video` — Short video shelf analysis (`video_mode`: `best_frame` for stationary shelves or `pan_keyframes` for panning clips).
- `GET /store/inventory` — Latest inventory summed across selected categories, zones, and dates.
- `POST /audits/{audit_id}/set-baseline` — Save detected counts as the zone's Initial Stock Baseline.
- `POST /audits/{audit_id}/replenishment` — Manager approvals (`Approved`, `Restocked`, `Dismissed`) + backroom stock updates.
- `GET /reports/analytics` — Store ROI, labor savings, revenue protected/at risk, and SKU/zone trends.
- `GET /model/metrics` — Validation & test accuracy metrics (`model_metrics.json`, `class_metrics.csv`).
- `POST /config/reference` & `DELETE /config/reference` — Upload or remove an empty-shelf reference image (`empty_reference.png`) for verified empty-space detection.
- `GET /exports/{name}` — Download `audit_history.csv`, `shelf_history.csv`, `summary_history.csv`, or `replenishment_log.csv` for Excel/Tableau.

## Notes
- `best.pt` detects 13 beverage SKUs (`classes.json`); `generic.pt` flags unrecognised products as `Unknown product` so they are not misclassified as empty shelf space.
- Update `shelf_config.json` and `catalogue.json` (or configure directly from the frontend Settings/Inventory pages).
- Empty reference verification requires matching camera angle and image resolution.
- All shelf availability counts and alerts are estimates based on visible front-row facings.
