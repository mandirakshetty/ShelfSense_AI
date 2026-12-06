# ShelfSense AI — Smart Retail Inventory Management

**ShelfSense AI** is a computer vision-based retail shelf monitoring and store manager intelligence platform. Focused on **Chilled Beverages & Juices** (13 retail SKUs), it turns shelf photos and short videos into real-time product counts, empty-space alerts, estimated shelf availability, and manager-approved replenishment pick-lists.

---

## Key Capabilities

- **Computer Vision Product Detection (`YOLOv8 + SAHI`)**:
  - Slicing-Aided Hyper-Inference (`512×512` overlapping tiles) with per-SKU confidence thresholds and brand-aware deduplication (`best.pt`) across **13 beverage SKUs** (`Coca-Cola`, `Coke Zero`, `Pepsi`, `Sprite`, `Sprite Zero`, `Fanta`, `Mountain Dew`, `7UP`, `Thums Up`, `Maaza`, `Frooti`, `Limca`, `Mirinda`).
  - Generic object fallback (`generic.pt`) flags unrecognised/new products as **`Unknown product`** so they are not mistaken for empty shelf space.
- **Empty Space & Empty Tier Detection**:
  - Dynamically clusters detections into shelf rows, identifies horizontal gaps (`Detected Empty Space` / `Verified Empty Space` against an optional `empty_reference.png`), detects completely empty shelf tiers (`Empty Shelf Tier`), and estimates missing facings.
- **Detected vs. Estimated Shelf Stock Separation**:
  - **Visible Shelf Stock**: Exact front-row bottles/facings detected by computer vision.
  - **Estimated Shelf Stock**: `Visible Facings × Manager-Configured Depth per Facing` (e.g., `5 × 3 = 15`), evaluated against configured **Shelf Capacity** and **Low-Stock Minimum**.
  - **Backroom & Total Store Inventory**: Tracks reserve backroom inventory (`Estimated Shelf + Backroom`) and deducts confirmed restocks automatically.
  - **Unconfigured Handling**: Newly auto-tracked SKUs without configured depth/capacity are marked **`Not Configured`** rather than inventing quantities.
- **Multi-Image & Video Scanning**:
  - Upload single or multiple shelf photos (summed per zone or added incrementally) or short videos (`best_frame` for stationary shelves or `pan_keyframes` for panning across shelves).
  - Side-by-side **Original vs. Annotated CV** comparison preview and one-click **Set as Initial Baseline**.
- **Store Manager Dashboard & Replenishment Workflow**:
  - **Overview**: KPI cards, zone breakdown bars, latest annotated shelf snapshot, active alerts, and Detected vs. Estimated vs. Capacity chart.
  - **Inventory**: Filter by category, zone(s), and period; toggle between summed totals and per-zone views; CSV export.
  - **Replenishment**: Priority-ranked queue (`Critical`, `High`, `Medium`, `Overstock`), inline quantity/note editing, bulk approvals (`Pending Manager Review` → `Approved` → `Restocked` / `Dismissed`), and printable staff **Pick-List**.
  - **Reports & Business Impact**: Audit time saved, labor cost saved, revenue & margin protected, active revenue at risk, SKU/zone trends, and Excel/Tableau CSV exports (`audit_history.csv`, `shelf_history.csv`, `summary_history.csv`, `replenishment_log.csv`).

---

## Model Performance (`best.pt`)

Evaluated on the held-out **test** split (`ShelfSense_V3_Deployment/model_metrics.json`):

| Metric | Validation Split | Test Split |
| :--- | :---: | :---: |
| **Precision** | 80.1% | **86.9%** |
| **Recall** | 75.1% | **82.7%** |
| **mAP@50** | 79.3% | **86.5%** |
| **mAP@50-95** | 58.9% | **66.0%** |

---

## Repository Structure

```text
ShelfSense_AI/
├── README.md
├── .gitignore
├── ShelfSense_V3_Deployment/        # FastAPI + YOLOv8 + SAHI backend
│   ├── main.py                      # REST API endpoints
│   ├── shelf_pipeline.py            # Detection, gap analysis, inventory & ROI analytics
│   ├── best.pt                      # Custom 13-SKU YOLOv8 weights
│   ├── generic.pt                   # Generic bottle fallback detector
│   ├── catalogue.json               # Product depth, capacity, minimum, backroom & price
│   ├── shelf_config.json            # Store categories & shelf zones
│   ├── store_settings.json          # Store profile & ROI cost parameters
│   ├── classes.json                 # Model class index mapping
│   ├── model_metrics.json           # Overall validation/test metrics
│   ├── class_metrics.csv            # Per-SKU precision/recall/mAP
│   ├── requirements.txt
│   └── outputs/                     # Persisted audit JSONs, annotated images & CSV exports
└── shelfsense-frontend/             # React 18 + Vite store manager dashboard
    ├── src/
    │   ├── App.jsx
    │   ├── styles.css
    │   ├── components/              # Sidebar, Topbar, StatCard, StatusBadge, Skeleton, Filters
    │   ├── hooks/                   # useAudit state management
    │   ├── pages/                   # Overview, Scanner, Inventory, Replenishment, Reports, Store Setup
    │   └── services/                # FastAPI client & formatters
    ├── .env.example
    └── package.json
```

---

## Quick Start

### 1. Start the FastAPI Backend

```powershell
cd ShelfSense_V3_Deployment
python -m venv myenv
.\myenv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

Verify the API docs at `http://127.0.0.1:8000/docs` and health check at `http://127.0.0.1:8000/health`.

### 2. Start the React Frontend

Open a second terminal:

```powershell
cd shelfsense-frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Open `http://localhost:5173`.

---

## Core API Endpoints

| Method & Path | Purpose |
| :--- | :--- |
| `GET /health` | Backend readiness, configured zones, SKU count, video & generic status |
| `POST /predict` | Single or multi-image batch shelf scan |
| `POST /predict-video` | Short video shelf analysis (`best_frame` or `pan_keyframes`) |
| `GET /store/inventory` | Summed inventory across categories, zones, and dates |
| `POST /audits/{audit_id}/set-baseline` | Save detected counts × depth as zone baseline capacity |
| `POST /audits/{audit_id}/replenishment` | Submit manager decisions (`Approved`, `Restocked`, `Dismissed`) |
| `GET /reports/analytics` | Store ROI, labor savings, revenue protected/at risk, SKU & zone metrics |
| `GET /model/metrics` | Overall & per-SKU model validation/test metrics |
| `PUT /config/categories`, `PUT /config/catalogue`, `PUT /config/business` | Manage zones, shelf depth/capacity, and cost settings |
| `POST /config/reference`, `DELETE /config/reference` | Upload or remove empty-shelf reference photo |
| `GET /exports/{name}` | Download `audit_history.csv`, `shelf_history.csv`, `summary_history.csv`, `replenishment_log.csv` |

---

## Real-World Business Impact & Scope

- **Reduced Stockouts & Lost Sales**: Flags low-stock and zero-facing SKUs early and prioritizes restocking by revenue at risk.
- **Lower Manual Auditing Cost**: Replaces ~6-minute manual per-zone audits with ~10-second CV scans.
- **Backroom vs. Reorder Clarity**: Separates shelf pull-forward/backroom dispatch from supplier reorders.
- **Planogram & Over-Facing Control**: Highlights excess facings crowding out high-turn SKUs.
- **Scope Note**: Camera-based detection measures visible front-row facings; estimated total shelf stock relies on manager-configured `depth_per_facing` assuming uniform depth behind visible bottles.
