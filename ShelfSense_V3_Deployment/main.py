from pathlib import Path
import csv
import json
import tempfile
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from fastapi import Body, FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from shelf_pipeline import DEFAULT_BUSINESS_PARAMS, ShelfPipeline

BASE = Path(__file__).resolve().parent
SHELF_CONFIG_PATH = BASE / 'shelf_config.json'
CATALOGUE_PATH = BASE / 'catalogue.json'
CLASSES_PATH = BASE / 'classes.json'
BUSINESS_PATH = BASE / 'store_settings.json'
REFERENCE_PATH = BASE / 'empty_reference.png'

app = FastAPI(title='ShelfSense AI')
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:4173',
        'http://127.0.0.1:4173',
    ],
    allow_methods=['*'],
    allow_headers=['*'],
)

pipeline = ShelfPipeline(
    weights=BASE / 'best.pt',
    generic_weights=(BASE / 'generic.pt') if (BASE / 'generic.pt').exists() else None,
    output_dir=BASE / 'outputs',
)


def _load_categories():
    raw = json.loads(SHELF_CONFIG_PATH.read_text(encoding='utf-8'))
    if isinstance(raw, dict) and 'categories' in raw:
        return raw['categories']
    # fallback migration if legacy list
    return [{'id': 'Juice', 'name': 'Juice', 'zones': [{'id': 'Z1', 'name': 'Zone 1'}]}]


def _clean_currency(params: Dict[str, Any]) -> Dict[str, Any]:
    sym = str(params.get('currency_symbol') or '₹')
    if 'â' in sym or not sym.strip():
        sym = '₹'
    params['currency_symbol'] = sym
    return params


categories_cfg: List[Dict[str, Any]] = _load_categories()
catalogue: Dict[str, Any] = json.loads(CATALOGUE_PATH.read_text(encoding='utf-8'))
classes: Dict[str, str] = (
    json.loads(CLASSES_PATH.read_text(encoding='utf-8')) if CLASSES_PATH.exists() else {}
)
business_params: Dict[str, Any] = _clean_currency(
    {**DEFAULT_BUSINESS_PARAMS, **json.loads(BUSINESS_PATH.read_text(encoding='utf-8'))}
    if BUSINESS_PATH.exists()
    else dict(DEFAULT_BUSINESS_PARAMS)
)
reference = cv2.imread(str(REFERENCE_PATH)) if REFERENCE_PATH.exists() else None


def _zone_name(category_id: str, zone_id: str) -> str:
    for c in categories_cfg:
        if c['id'] == category_id:
            for z in c.get('zones', []):
                if z['id'] == zone_id:
                    return z['name']
    return zone_id


def _parse_zones_param(zones_str: Optional[str]) -> Optional[List[str]]:
    if not zones_str or zones_str.strip().lower() == 'all':
        return None
    parts = [z.strip() for z in zones_str.split(',') if z.strip()]
    return parts or None


class ReplenishmentActionItem(BaseModel):
    shelf_id: Optional[str] = None
    zone_id: Optional[str] = None
    product: str
    approval_status: str
    replenishment_quantity: Optional[int] = None
    manager_note: Optional[str] = ''


class ReplenishmentBatchRequest(BaseModel):
    actions: List[ReplenishmentActionItem] = Field(default_factory=list)


class ZoneItem(BaseModel):
    id: str
    name: str


class CategoryItem(BaseModel):
    id: str
    name: str
    zones: List[ZoneItem] = Field(default_factory=list)


@app.get('/health')
def health():
    total_zones = sum(len(c.get('zones', [])) for c in categories_cfg)
    return {
        'status': 'ready',
        'generic_enabled': pipeline.generic is not None,
        'video_enabled': True,
        'reference_configured': reference is not None,
        'categories_count': len(categories_cfg),
        'zones_count': total_zones,
        'configured_skus': len(catalogue.get('products', {})),
    }


@app.post('/predict')
def predict(
    file: Optional[UploadFile] = File(None),
    files: Optional[List[UploadFile]] = File(None),
    category: str = Query('Juice'),
    zone_id: str = Query('Z1'),
    scan_mode: str = Query('replace'),
    auto_track: bool = Query(True),
):
    uploads = []
    if files:
        uploads.extend(files)
    if file is not None:
        uploads.append(file)
    if not uploads:
        raise HTTPException(400, 'No image file provided')

    images = []
    for up in uploads:
        raw = up.file.read(20_000_001)
        if len(raw) > 20_000_000:
            raise HTTPException(413, 'Image too large (max 20 MB per file)')
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise HTTPException(400, f'Invalid image: {up.filename}')
        images.append(img)

    try:
        return pipeline.analyse_batch(
            images,
            catalogue,
            category=category,
            zone_id=zone_id,
            zone_name=_zone_name(category, zone_id),
            scan_mode=scan_mode,
            auto_track=auto_track,
            catalogue_path=CATALOGUE_PATH,
            reference=reference,
            business_params=business_params,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post('/predict-video')
def predict_video(
    file: UploadFile = File(...),
    category: str = Query('Juice'),
    zone_id: str = Query('Z1'),
    scan_mode: str = Query('replace'),
    auto_track: bool = Query(True),
    video_mode: str = Query('best_frame'),
):
    raw = file.file.read(60_000_001)
    if len(raw) > 60_000_000:
        raise HTTPException(413, 'Video too large (max 60 MB)')
    suffix = Path(file.filename or 'shelf.mp4').suffix or '.mp4'
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(raw)
        tmp_path = Path(tmp.name)
    try:
        return pipeline.analyse_video(
            tmp_path,
            catalogue,
            category=category,
            zone_id=zone_id,
            zone_name=_zone_name(category, zone_id),
            scan_mode=scan_mode,
            auto_track=auto_track,
            catalogue_path=CATALOGUE_PATH,
            reference=reference,
            business_params=business_params,
            video_mode=video_mode,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))
    finally:
        tmp_path.unlink(missing_ok=True)


@app.get('/store/inventory')
def store_inventory(
    category: Optional[str] = Query(None),
    zones: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    return pipeline.get_store_inventory(
        catalogue,
        categories_config=categories_cfg,
        category=category,
        zone_ids=_parse_zones_param(zones),
        start_date=start_date,
        end_date=end_date,
    )


@app.get('/audits')
def list_audits(
    limit: int = 50,
    category: Optional[str] = Query(None),
    zones: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    return {
        'audits': pipeline.list_audits(
            limit=limit,
            category=category,
            zone_ids=_parse_zones_param(zones),
            start_date=start_date,
            end_date=end_date,
        )
    }


@app.delete('/audits')
def reset_audits(reset_zone_expectations: bool = Query(True)):
    deleted = pipeline.reset_outputs()
    if reset_zone_expectations:
        catalogue['zones'] = {
            f"{c['id']}::{z['id']}": []
            for c in categories_cfg
            for z in c.get('zones', [])
        }
        catalogue['zone_targets'] = {}
        CATALOGUE_PATH.write_text(json.dumps(catalogue, indent=2, ensure_ascii=False), encoding='utf-8')
    return {'status': 'cleared', 'deleted_files': deleted}


@app.get('/audits/{audit_id}')
def get_audit(audit_id: str, include_image: bool = True):
    try:
        return pipeline.get_audit(audit_id, include_image=include_image)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except FileNotFoundError:
        raise HTTPException(404, 'Audit not found')


@app.get('/audits/{audit_id}/image')
def get_audit_image(audit_id: str):
    try:
        pipeline._validate_audit_id(audit_id)
    except ValueError as e:
        raise HTTPException(400, str(e))
    img_path = pipeline.output / f'{audit_id}.jpg'
    if not img_path.exists():
        raise HTTPException(404, 'Audit image not found')
    return FileResponse(img_path, media_type='image/jpeg')


@app.post('/audits/{audit_id}/set-baseline')
def set_baseline(audit_id: str):
    try:
        return pipeline.set_audit_as_baseline(audit_id, catalogue, catalogue_path=CATALOGUE_PATH)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except FileNotFoundError:
        raise HTTPException(404, 'Audit not found')


@app.post('/audits/{audit_id}/replenishment')
def update_replenishment(audit_id: str, body: ReplenishmentBatchRequest):
    if not body.actions:
        raise HTTPException(400, 'At least one replenishment action is required')
    try:
        return pipeline.apply_replenishment_actions(
            audit_id,
            [a.model_dump() for a in body.actions],
            catalogue,
            catalogue_path=CATALOGUE_PATH,
        )
    except FileNotFoundError:
        raise HTTPException(404, 'Audit not found')
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get('/config')
def get_config():
    return {
        'categories': categories_cfg,
        'catalogue': catalogue,
        'classes': list(classes.values()),
        'business_params': business_params,
        'reference_configured': reference is not None,
    }


@app.put('/config/categories')
def update_categories(payload: List[CategoryItem]):
    global categories_cfg
    if not payload:
        raise HTTPException(400, 'At least one category is required')
    cleaned = []
    seen_cats = set()
    for cat in payload:
        cid = cat.id.strip()
        if not cid or cid in seen_cats:
            raise HTTPException(400, 'Category IDs must be unique and non-empty')
        seen_cats.add(cid)
        if not cat.zones:
            raise HTTPException(400, f'Category {cid} must have at least one zone')
        seen_z = set()
        zlist = []
        for z in cat.zones:
            zid = z.id.strip()
            if not zid or zid in seen_z:
                raise HTTPException(400, f'Duplicate or empty zone ID in {cid}')
            seen_z.add(zid)
            zlist.append({'id': zid, 'name': z.name.strip() or zid})
            catalogue.setdefault('zones', {}).setdefault(f'{cid}::{zid}', [])
        cleaned.append({'id': cid, 'name': cat.name.strip() or cid, 'zones': zlist})

    categories_cfg = cleaned
    SHELF_CONFIG_PATH.write_text(json.dumps({'categories': categories_cfg}, indent=2, ensure_ascii=False), encoding='utf-8')
    CATALOGUE_PATH.write_text(json.dumps(catalogue, indent=2, ensure_ascii=False), encoding='utf-8')
    return {'status': 'saved', 'categories': categories_cfg}


@app.put('/config/catalogue')
def update_catalogue(payload: Dict[str, Any] = Body(...)):
    global catalogue
    products = {}
    for prod, cfg in payload.get('products', {}).items():
        raw_cap = cfg.get('capacity')
        raw_depth = cfg.get('depth_per_facing')
        is_configured = cfg.get('configured', True) and raw_cap is not None and str(raw_cap).strip() != ''
        if not is_configured:
            products[prod] = {
                'configured': False,
                'depth_per_facing': None,
                'capacity': None,
                'minimum': None,
                'unit_price': float(cfg.get('unit_price') or business_params.get('default_unit_price', 40)),
                'backroom_stock': max(0, int(cfg.get('backroom_stock') or 0)),
            }
            continue
        cap = int(raw_cap)
        depth = int(raw_depth) if raw_depth is not None and str(raw_depth).strip() != '' else 1
        minimum = int(cfg.get('minimum', 4) if cfg.get('minimum') is not None else 4)
        if depth <= 0:
            raise HTTPException(400, f'Invalid depth_per_facing for {prod} (must be >= 1)')
        if cap <= 0 or minimum < 0 or minimum >= cap:
            raise HTTPException(400, f'Invalid capacity/minimum for {prod} (need 0 <= minimum < capacity)')
        products[prod] = {
            'configured': True,
            'depth_per_facing': depth,
            'capacity': cap,
            'minimum': minimum,
            'unit_price': float(cfg.get('unit_price', business_params.get('default_unit_price', 40))),
            'backroom_stock': max(0, int(cfg.get('backroom_stock', cap * 2))),
        }

    zone_map = {
        k: list(dict.fromkeys(str(s) for s in skus))
        for k, skus in payload.get('zones', {}).items()
    }

    zone_targets = payload.get('zone_targets', catalogue.get('zone_targets', {}))
    for zk, zmap in zone_targets.items():
        if not isinstance(zmap, dict):
            continue
        for prod, zcfg in zmap.items():
            if prod in products and isinstance(zcfg, dict) and products[prod].get('configured'):
                zcfg['depth_per_facing'] = products[prod]['depth_per_facing']

    catalogue = {
        'defaults': payload.get(
            'defaults',
            catalogue.get(
                'defaults',
                {'depth_per_facing': 1, 'capacity': 12, 'minimum': 4, 'unit_price': 40, 'backroom_stock': 24},
            ),
        ),
        'products': products,
        'zones': zone_map,
        'zone_targets': zone_targets,
    }
    CATALOGUE_PATH.write_text(json.dumps(catalogue, indent=2, ensure_ascii=False), encoding='utf-8')
    return {'status': 'saved', 'catalogue': catalogue}


@app.put('/config/business')
def update_business(payload: Dict[str, Any] = Body(...)):
    global business_params
    business_params = _clean_currency({**business_params, **payload})
    BUSINESS_PATH.write_text(json.dumps(business_params, indent=2, ensure_ascii=False), encoding='utf-8')
    return {'status': 'saved', 'business_params': business_params}


@app.post('/config/reference')
def upload_reference(file: UploadFile = File(...)):
    global reference
    raw = file.file.read(20_000_001)
    if len(raw) > 20_000_000:
        raise HTTPException(413, 'Reference image too large')
    image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(400, 'Invalid image')
    cv2.imwrite(str(REFERENCE_PATH), image)
    reference = image
    return {'status': 'saved', 'dimensions': [int(image.shape[1]), int(image.shape[0])]}


@app.delete('/config/reference')
def delete_reference():
    global reference
    REFERENCE_PATH.unlink(missing_ok=True)
    reference = None
    return {'status': 'removed'}


@app.get('/reports/analytics')
def get_analytics(
    category: Optional[str] = Query(None),
    zones: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    return pipeline.compute_analytics(
        business_params=business_params,
        category=category,
        zone_ids=_parse_zones_param(zones),
        start_date=start_date,
        end_date=end_date,
    )


@app.get('/model/metrics')
def get_model_metrics():
    metrics_path = BASE / 'model_metrics.json'
    class_path = BASE / 'class_metrics.csv'
    overall = json.loads(metrics_path.read_text()) if metrics_path.exists() else []
    per_class = []
    if class_path.exists():
        with class_path.open('r', newline='', encoding='utf-8') as fh:
            for row in csv.DictReader(fh):
                per_class.append({
                    'split': row.get('split', 'test'),
                    'product': row.get('product', ''),
                    'support_boxes': int(float(row.get('support_boxes', 0) or 0)),
                    'precision': round(float(row.get('precision', 0) or 0), 4),
                    'recall': round(float(row.get('recall', 0) or 0), 4),
                    'mAP50': round(float(row.get('mAP50', 0) or 0), 4),
                    'mAP50_95': round(float(row.get('mAP50_95', 0) or 0), 4),
                })
    return {
        'overall': overall,
        'per_class': per_class,
        'classes': list(classes.values()),
        'generic_enabled': pipeline.generic is not None,
    }


@app.get('/exports/{name}')
def export(name: str):
    if name not in {
        'audit_history.csv',
        'shelf_history.csv',
        'summary_history.csv',
        'replenishment_log.csv',
    }:
        raise HTTPException(404, 'Unknown export')
    p = pipeline.output / name
    if not p.exists():
        raise HTTPException(404, 'No data recorded for this export yet')
    return FileResponse(p, filename=name)
