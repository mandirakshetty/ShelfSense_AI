# ShelfSense AI — Store Manager Frontend

A React + Vite dashboard for Smart Retail Inventory Management, connected to the FastAPI + YOLOv8 + SAHI backend in `ShelfSense_V3_Deployment`.

## Features

- **Overview Dashboard**: Live annotated shelf snapshot, summed product counts, stock remaining %, low-stock/stockout alerts, zone breakdown, and baseline-vs-today comparison chart.
- **Shelf Scanner**: Upload single or multiple shelf images (with thumbnail strip) or a short video (`best_frame` for stationary shelves or `pan_keyframes` for panning videos), inspect bounding-box detections (`Recognised`, `Low-confidence`, `Unknown product`, `Empty gap / Empty tier`), and calibrate Initial Baseline Stock with one click.
- **Inventory**: Filter by category, zone(s), and date range; toggle between summed store totals and per-zone breakdown; edit target capacities, minimum thresholds, backroom stock, and unit prices.
- **Replenishment**: Priority-ranked restock & order queue with manager approvals (`Approve`, `Restocked`, `Dismiss`), printable pick-list, excess stock monitor, and CSV export.
- **Reports**: Business impact & ROI metrics (manual audit hours & labor cost saved, revenue/margin protected, revenue at risk), trends, SKU summary, and Tableau/Excel CSV exports.
- **Settings**: Category & zone builder, store cost parameters, empty-shelf reference photo upload (`POST /config/reference`), and live AI model accuracy metrics (`mAP@50`, precision, recall, per-SKU breakdown).

## Requirements

- Node.js 18+ (20 LTS recommended)
- Python environment for the backend (`ShelfSense_V3_Deployment`)

## 1. Start the Backend

```powershell
cd ShelfSense_V3_Deployment
.\myenv\Scripts\Activate.ps1
uvicorn main:app --host 127.0.0.1 --port 8000
```

Verify `http://127.0.0.1:8000/docs`.

## 2. Start the Frontend

```powershell
cd shelfsense-frontend
npm install
npm run dev
```

Ensure `.env` contains:

```env
VITE_API_BASE_URL=http://127.0.0.1:8000
VITE_DEMO_MODE=false
```

Open `http://localhost:5173`.

## 3. Build for Production

```bash
npm run build
npm run preview
```

Deploy `dist/` to a static host, deploy FastAPI separately, set `VITE_API_BASE_URL`, and update FastAPI CORS `allow_origins` with your frontend origin.
