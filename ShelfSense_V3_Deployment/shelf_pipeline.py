import base64
import json
import re
import threading
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
import pandas as pd
import torch
from sahi import AutoDetectionModel
from sahi.predict import get_sliced_prediction
from ultralytics import YOLO


THRESHOLDS = {
    'Frooti': 0.48,
    'Maaza': 0.45,
    'Limca': 0.35,
    'Sprite': 0.40,
}

VALID_APPROVAL_STATUSES = {
    'Pending Manager Review',
    'Approved',
    'Restocked',
    'Dismissed',
    'No Action Required',
}

DEFAULT_BUSINESS_PARAMS = {
    'store_name': 'ShelfSense Store #01',
    'default_category': 'Juice',
    'currency': 'INR',
    'currency_symbol': '₹',
    'default_unit_price': 40.0,
    'gross_margin_percent': 22.0,
    'manual_audit_minutes_per_zone': 6.0,
    'ai_audit_seconds': 10.0,
    'staff_hourly_cost': 180.0,
    'stockout_lost_sales_factor': 0.65,
}

SHORT_NAMES = {
    'Coca-Cola': 'COKE',
    'Coke Zero': 'COKE 0',
    'Pepsi': 'PEPSI',
    'Pepsi Zero': 'PEPSI 0',
    'Sprite': 'SPRITE',
    'Sprite Zero': 'SPRITE 0',
    'Fanta': 'FANTA',
    'Thums Up': 'THUMS',
    'Mountain Dew': 'M.DEW',
    '7UP': '7UP',
    'Maaza': 'MAAZA',
    'Frooti': 'FROOTI',
    'Limca': 'LIMCA',
    'Mirinda': 'MIRINDA',
    'Unknown product': 'UNKNOWN',
}

UUID_RE = re.compile(r'^[0-9a-fA-F-]{8,64}$')


def overlap(a, b):
    x = max(0, min(a[2], b[2]) - max(a[0], b[0]))
    y = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = x * y
    aa = max(0, a[2] - a[0]) * max(0, a[3] - a[1])
    bb = max(0, b[2] - b[0]) * max(0, b[3] - b[1])
    return inter / max(1, aa + bb - inter), inter / max(1, min(aa, bb))


def duplicate(a, b):
    iou, ios = overlap(a, b)
    ax = (a[0] + a[2]) / 2
    bx = (b[0] + b[2]) / 2
    ay = (a[1] + a[3]) / 2
    by = (b[1] + b[3]) / 2
    close = (
        abs(ax - bx) < 0.35 * max(a[2] - a[0], b[2] - b[0])
        and abs(ay - by) < 0.35 * max(a[3] - a[1], b[3] - b[1])
    )
    return iou > 0.5 or (ios > 0.85 and close)


def dedup(items):
    """Remove duplicate detections of the same product only."""
    out = []
    for d in sorted(items, key=lambda item: item['confidence'], reverse=True):
        if not any(
            d['product'] == existing['product'] and duplicate(d['bbox'], existing['bbox'])
            for existing in out
        ):
            out.append(d)
    return out


def clipped(box, w, h):
    a, b, c, d = map(int, box)
    return [
        max(0, min(w - 1, a)),
        max(0, min(h - 1, b)),
        max(0, min(w - 1, c)),
        max(0, min(h - 1, d)),
    ]


def _parse_iso_dt(value):
    if not value:
        return None
    s = str(value).strip()
    if not s:
        return None
    if len(s) == 10:
        s = f'{s}T00:00:00+00:00'
    if s.endswith('Z'):
        s = s[:-1] + '+00:00'
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _in_period(ts_str, start_dt, end_dt):
    if not start_dt and not end_dt:
        return True
    try:
        ts = _parse_iso_dt(ts_str)
    except Exception:
        return True
    if start_dt and ts < start_dt:
        return False
    if end_dt and ts > end_dt:
        return False
    return True


def _compute_priority(status, count, minimum):
    if status == 'Potential Stockout':
        return 'Critical'
    if status == 'Low Stock':
        return 'High' if count <= max(1, minimum // 2) else 'Medium'
    if status == 'Excess Stock':
        return 'Overstock'
    if status == 'Not Configured':
        return 'Review'
    return 'Normal'


def _recompute_summary(base_summary, inventory, gaps):
    configured_rows = [
        r for r in inventory
        if r.get('configured', True) and int(r.get('capacity') or 0) > 0
    ]
    cap = sum(int(r.get('capacity') or 0) for r in configured_rows)
    filled = sum(
        min(
            int(
                r.get('estimated_shelf_stock')
                if r.get('estimated_shelf_stock') is not None
                else (r.get('visible_count') or 0)
            ),
            int(r.get('capacity') or 0),
        )
        for r in configured_rows
    )
    total_estimated_stock = sum(
        int(
            r.get('estimated_shelf_stock')
            if r.get('estimated_shelf_stock') is not None
            else (r.get('visible_count') or 0)
        )
        for r in configured_rows
    )
    total_backroom_stock = sum(int(r.get('backroom_stock') or 0) for r in inventory)
    total_store_inventory = total_estimated_stock + total_backroom_stock
    unconfigured_products = sum(1 for r in inventory if r.get('configured') is False)
    review_required_products = sum(1 for r in inventory if r.get('review_required'))

    pending_approvals = sum(1 for r in inventory if r.get('approval_status') == 'Pending Manager Review')
    approved_items = sum(1 for r in inventory if r.get('approval_status') == 'Approved')
    restocked_items = sum(1 for r in inventory if r.get('approval_status') == 'Restocked')
    dismissed_items = sum(1 for r in inventory if r.get('approval_status') == 'Dismissed')

    revenue_at_risk = round(
        sum(
            float(r.get('revenue_at_risk', 0) or 0)
            for r in inventory
            if r.get('approval_status') == 'Pending Manager Review'
        ),
        2,
    )
    revenue_protected = round(
        sum(
            float(r.get('replenishment_quantity', 0) or 0)
            * float(r.get('unit_price', 40) or 40)
            * float(r.get('lost_sales_factor', 0.65) or 0.65)
            for r in inventory
            if r.get('approval_status') in {'Approved', 'Restocked'}
        ),
        2,
    )

    updated = dict(base_summary)
    updated.update({
        'total_estimated_stock': total_estimated_stock if configured_rows else None,
        'total_backroom_stock': total_backroom_stock,
        'total_store_inventory': total_store_inventory if configured_rows else total_backroom_stock,
        'unconfigured_products': unconfigured_products,
        'review_required_products': review_required_products,
        'shelf_availability': round(100 * filled / cap, 2) if cap else None,
        'empty_regions': len(gaps),
        'estimated_missing_units': sum(int(g.get('estimated_missing_units', 1) or 1) for g in gaps),
        'low_stock_products': sum(r.get('status') == 'Low Stock' for r in inventory),
        'stockout_products': sum(r.get('status') == 'Potential Stockout' for r in inventory),
        'excess_products': sum(r.get('status') == 'Excess Stock' for r in inventory),
        'excess_units': sum(int(r.get('excess_units', 0) or 0) for r in inventory),
        'replenishment_units': sum(int(r.get('replenishment_quantity', 0) or 0) for r in inventory),
        'proposed_refill_units': sum(int(r.get('proposed_refill', 0) or 0) for r in inventory),
        'pending_approvals': pending_approvals,
        'approved_items': approved_items,
        'restocked_items': restocked_items,
        'dismissed_items': dismissed_items,
        'revenue_at_risk': revenue_at_risk,
        'revenue_protected': revenue_protected,
    })
    return updated


def _detect_dynamic_rows_and_gaps(image, all_dets, zone_id, reference=None):
    h, w = image.shape[:2]
    gaps = []
    row_metrics = []

    if not all_dets:
        gaps.append({
            'shelf_id': f'{zone_id}-R1',
            'zone_id': zone_id,
            'bbox': [0, 0, w, h],
            'status': 'Empty Shelf / No Products',
            'verified': reference is not None,
            'width_percent': 100.0,
            'estimated_missing_units': 6,
        })
        row_metrics.append({
            'shelf_id': f'{zone_id}-R1',
            'recognised_count': 0,
            'detected_area_occupancy': 0.0,
            'empty_gaps': 1,
        })
        return row_metrics, gaps

    widths = [max(8, d['bbox'][2] - d['bbox'][0]) for d in all_dets]
    heights = [max(12, d['bbox'][3] - d['bbox'][1]) for d in all_dets]
    med_w = float(np.median(widths))
    med_h = float(np.median(heights))

    sorted_dets = sorted(all_dets, key=lambda d: (d['bbox'][1] + d['bbox'][3]) / 2.0)
    rows = []
    for d in sorted_dets:
        cy = (d['bbox'][1] + d['bbox'][3]) / 2.0
        if not rows:
            rows.append([d])
            continue
        prev_cy = float(np.mean([(x['bbox'][1] + x['bbox'][3]) / 2.0 for x in rows[-1]]))
        if abs(cy - prev_cy) > 0.58 * med_h:
            rows.append([d])
        else:
            rows[-1].append(d)

    for idx, r_dets in enumerate(rows, start=1):
        row_id = f'{zone_id}-R{idx}'
        ry1 = max(0, min(d['bbox'][1] for d in r_dets))
        ry2 = min(h, max(d['bbox'][3] for d in r_dets))
        rh = max(8, ry2 - ry1)

        mask = np.zeros((rh, w), np.uint8)
        for d in r_dets:
            a, b, c, e = d['bbox']
            b_rel = max(0, b - ry1)
            e_rel = min(rh, e - ry1)
            a_rel = max(0, a)
            c_rel = min(w, c)
            if c_rel > a_rel and e_rel > b_rel:
                mask[b_rel:e_rel, a_rel:c_rel] = 255

        close_w = max(3, int(med_w * 0.25))
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (close_w, max(3, int(rh * 0.12))))
        closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)

        col_occ = np.mean(closed > 0, axis=0)
        free = (col_occ < 0.12).astype(np.uint8) * 255
        contours, _ = cv2.findContours(np.tile(free, (rh, 1)), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

        min_interior_gap = max(16, int(med_w * 0.80))
        min_edge_gap = max(24, int(med_w * 1.15))

        row_gaps = 0
        for contour in contours:
            gx, _, gw, _ = cv2.boundingRect(contour)
            is_edge = gx <= 4 or (gx + gw) >= (w - 4)
            if gw < (min_edge_gap if is_edge else min_interior_gap):
                continue

            bbox = [gx, ry1, gx + gw, ry2]
            est_missing = max(1, int(round(gw / max(15.0, med_w))))
            verified = False
            if reference is not None and reference.shape == image.shape:
                patch = image[ry1:ry2, gx:gx + gw]
                ref_patch = reference[ry1:ry2, gx:gx + gw]
                lab = lambda z: cv2.GaussianBlur(cv2.cvtColor(z, cv2.COLOR_BGR2LAB), (5, 5), 0).astype(np.float32)
                diff = np.abs(lab(patch) - lab(ref_patch)).mean(axis=2)
                verified = float(np.mean(diff < 18)) >= 0.85

            gaps.append({
                'shelf_id': row_id,
                'zone_id': zone_id,
                'bbox': bbox,
                'status': 'Verified Empty Space' if verified else 'Detected Empty Space',
                'verified': verified,
                'width_percent': round(100.0 * gw / w, 1),
                'estimated_missing_units': est_missing,
            })
            row_gaps += 1

        row_metrics.append({
            'shelf_id': row_id,
            'recognised_count': sum(1 for d in r_dets if d.get('status') == 'recognised'),
            'detected_area_occupancy': round(100.0 * float(np.mean(closed > 0)), 1),
            'empty_gaps': row_gaps,
        })

    # Detect completely empty shelf tiers between populated rows
    if len(rows) >= 2:
        row_bounds = [
            (
                max(0, min(d['bbox'][1] for d in r_dets)),
                min(h, max(d['bbox'][3] for d in r_dets)),
            )
            for r_dets in rows
        ]
        tier_missing = max(3, int(round((w * 0.7) / max(20.0, med_w))))
        for idx in range(len(row_bounds) - 1):
            prev_y2 = row_bounds[idx][1]
            next_y1 = row_bounds[idx + 1][0]
            v_gap = next_y1 - prev_y2
            if v_gap > 1.55 * med_h:
                gx1, gx2 = int(w * 0.05), int(w * 0.95)
                gaps.append({
                    'shelf_id': f'{zone_id}-Tier{idx + 1}-{idx + 2}',
                    'zone_id': zone_id,
                    'bbox': [gx1, prev_y2 + 4, gx2, next_y1 - 4],
                    'status': 'Empty Shelf Tier',
                    'verified': reference is not None,
                    'width_percent': 90.0,
                    'estimated_missing_units': tier_missing,
                })

    return row_metrics, gaps


def _annotate_image(image, known, uncertain, unknown, gaps):
    overlay = image.copy()
    for g in gaps:
        x1, y1, x2, y2 = g['bbox']
        cv2.rectangle(overlay, (x1, y1), (x2, y2), (0, 0, 230), 2)
        g_label = f"GAP (~{g['estimated_missing_units']})"
        cv2.rectangle(overlay, (x1, max(0, y1 - 16)), (min(overlay.shape[1], x1 + 64), y1), (0, 0, 230), -1)
        cv2.putText(
            overlay, g_label, (x1 + 3, max(12, y1 - 4)),
            cv2.FONT_HERSHEY_SIMPLEX, 0.36, (255, 255, 255), 1, cv2.LINE_AA
        )

    for d in known + uncertain + unknown:
        x1, y1, x2, y2 = map(int, d['bbox'])
        if d['status'] == 'recognised':
            color = (40, 190, 40)
        elif d['status'] == 'unknown':
            color = (180, 75, 165)
        else:
            color = (0, 165, 255)
        cv2.rectangle(overlay, (x1, y1), (x2, y2), color, 1)
        label = SHORT_NAMES.get(d['product'], d['product'])
        font = cv2.FONT_HERSHEY_SIMPLEX
        (tw, th), baseline = cv2.getTextSize(label, font, 0.34, 1)
        tx = max(2, min(x1, overlay.shape[1] - tw - 4))
        ty = max(th + 5, y1 - 4)
        cv2.rectangle(overlay, (tx - 2, ty - th - 4), (tx + tw + 2, ty + baseline), color, -1)
        cv2.putText(overlay, label, (tx, ty), font, 0.34, (255, 255, 255), 1, cv2.LINE_AA)
    return overlay


class ShelfPipeline:

    def __init__(self, weights, generic_weights=None, output_dir='outputs'):
        self.device = 'cuda:0' if torch.cuda.is_available() else 'cpu'
        self.model = AutoDetectionModel.from_pretrained(
            model_type='ultralytics',
            model_path=str(weights),
            confidence_threshold=0.15,
            device=self.device,
            image_size=960,
        )
        self.generic = YOLO(str(generic_weights)) if generic_weights else None
        self.output = Path(output_dir)
        self.output.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()

    def _upsert_csv(self, filename, rows, audit_id=None, replace_audit=False):
        if not rows:
            return
        path = self.output / filename
        new_df = pd.DataFrame(rows)
        if path.exists():
            try:
                existing_df = pd.read_csv(path)
                if replace_audit and audit_id and 'audit_id' in existing_df.columns:
                    existing_df = existing_df[existing_df['audit_id'] != audit_id]
                combined = pd.concat([existing_df, new_df], ignore_index=True)
                combined.to_csv(path, index=False)
                return
            except Exception:
                pass
        new_df.to_csv(path, index=False)

    def _append_csv(self, filename, rows):
        if not rows:
            return
        path = self.output / filename
        new_df = pd.DataFrame(rows)
        if path.exists():
            try:
                existing_df = pd.read_csv(path)
                combined = pd.concat([existing_df, new_df], ignore_index=True)
                combined.to_csv(path, index=False)
                return
            except Exception:
                pass
        new_df.to_csv(path, index=False)

    def detect(self, image):
        h, w = image.shape[:2]
        rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        prediction = get_sliced_prediction(
            rgb,
            self.model,
            slice_height=512,
            slice_width=512,
            overlap_height_ratio=0.25,
            overlap_width_ratio=0.25,
            perform_standard_pred=True,
            postprocess_type='NMS',
            postprocess_match_metric='IOS',
            postprocess_match_threshold=0.65,
            postprocess_class_agnostic=False,
            verbose=0,
        )

        raw = []
        for obj in prediction.object_prediction_list:
            box = clipped(obj.bbox.to_xyxy(), w, h)
            name = obj.category.name
            score = float(obj.score.value)
            if box[2] <= box[0] or box[3] <= box[1]:
                continue
            threshold = THRESHOLDS.get(name, 0.35)
            raw.append({
                'product': name,
                'bbox': box,
                'confidence': round(score, 4),
                'status': 'recognised' if score >= threshold else 'uncertain',
                'source': 'brand',
            })

        known = dedup([d for d in raw if d['status'] == 'recognised'])
        uncertain = dedup([
            d for d in raw
            if d['status'] == 'uncertain' and not any(duplicate(d['bbox'], k['bbox']) for k in known)
        ])
        unknown = []
        if self.generic is not None:
            gen_results = self.generic.predict(rgb, conf=0.45, imgsz=640, verbose=False)
            img_area = max(1, w * h)
            gen_raw = []
            for res in gen_results:
                if res.boxes is None:
                    continue
                for box_obj in res.boxes:
                    gbox = clipped(box_obj.xyxy[0].tolist(), w, h)
                    gw, gh = gbox[2] - gbox[0], gbox[3] - gbox[1]
                    if gw <= 4 or gh <= 4 or (gw * gh) > 0.25 * img_area:
                        continue
                    gscore = float(box_obj.conf[0])
                    if any(
                        overlap(gbox, ex['bbox'])[0] > 0.30 or overlap(gbox, ex['bbox'])[1] > 0.55
                        for ex in known + uncertain
                    ):
                        continue
                    gen_raw.append({
                        'product': 'Unknown product',
                        'bbox': gbox,
                        'confidence': round(gscore, 4),
                        'status': 'unknown',
                        'source': 'generic',
                    })
            unknown = dedup(gen_raw)
        return known, uncertain, unknown

    def _build_inventory_rows(
        self,
        audit_id,
        timestamp,
        counts,
        uncertain_count,
        gaps,
        catalogue,
        category,
        zone_id,
        zone_name,
        auto_track,
        catalogue_path,
        business_params,
    ):
        params = {**DEFAULT_BUSINESS_PARAMS, **(business_params or {})}
        default_unit_price = float(params.get('default_unit_price', 40.0))
        lost_sales_factor = float(params.get('stockout_lost_sales_factor', 0.65))

        zone_key = f'{category}::{zone_id}'
        products_cfg = catalogue.setdefault('products', {})
        defaults = catalogue.get('defaults', {
            'capacity': 12, 'minimum': 4, 'unit_price': default_unit_price, 'backroom_stock': 24
        })
        zones_map = catalogue.setdefault('zones', {})
        zone_targets = catalogue.setdefault('zone_targets', {})

        expected_skus = list(zones_map.get(zone_key, []))
        detected_skus = [p for p, c in counts.items() if c > 0]

        if auto_track:
            changed = False
            for p in detected_skus:
                if p not in expected_skus:
                    expected_skus.append(p)
                    changed = True
                if p not in products_cfg:
                    products_cfg[p] = {
                        'configured': False,
                        'depth_per_facing': None,
                        'capacity': None,
                        'minimum': None,
                        'unit_price': default_unit_price,
                        'backroom_stock': 0,
                    }
                    changed = True
            if changed:
                zones_map[zone_key] = expected_skus
                if catalogue_path is not None:
                    Path(catalogue_path).write_text(json.dumps(catalogue, indent=2, ensure_ascii=False), encoding='utf-8')

        active_skus = sorted(set(expected_skus) | set(detected_skus))
        base_review = bool(uncertain_count or gaps)
        per_zone_cfg = zone_targets.get(zone_key, {})

        inventory = []
        for product in active_skus:
            cfg = per_zone_cfg.get(product) or products_cfg.get(product)
            count = int(counts.get(product, 0))
            is_configured = bool(
                cfg
                and cfg.get('configured', True)
                and cfg.get('capacity') is not None
                and int(cfg.get('capacity') or 0) > 0
            )

            if not is_configured:
                unit_price = float((cfg or {}).get('unit_price') or default_unit_price)
                backroom_stock = int((cfg or {}).get('backroom_stock') or 0)
                inventory.append({
                    'audit_id': audit_id,
                    'timestamp': timestamp,
                    'category': category,
                    'shelf_id': zone_id,
                    'zone_id': zone_id,
                    'zone_name': zone_name,
                    'product': product,
                    'configured': False,
                    'visible_count': count,
                    'depth_per_facing': None,
                    'estimated_shelf_stock': None,
                    'initial_stock': None,
                    'capacity': None,
                    'delta_from_initial': None,
                    'minimum_stock': None,
                    'excess_units': 0,
                    'unit_price': unit_price,
                    'lost_sales_factor': lost_sales_factor,
                    'backroom_stock': backroom_stock,
                    'total_store_inventory': None,
                    'availability_percent': None,
                    'status': 'Not Configured',
                    'priority': 'Review',
                    'review_required': True,
                    'proposed_refill': 0,
                    'suggested_dispatch': 0,
                    'replenishment_quantity': 0,
                    'revenue_at_risk': 0.0,
                    'approval_status': 'No Action Required',
                    'manager_note': '',
                    'action_timestamp': None,
                })
                continue

            depth = max(1, int(cfg.get('depth_per_facing') or defaults.get('depth_per_facing', 1) or 1))
            cap = max(1, int(cfg.get('capacity') or defaults.get('capacity', 12)))
            raw_min = cfg.get('minimum') if cfg.get('minimum') is not None else defaults.get('minimum', 4)
            minimum = max(0, min(cap - 1, int(raw_min)))
            unit_price = float(cfg.get('unit_price', default_unit_price))
            backroom_stock = int(cfg.get('backroom_stock', defaults.get('backroom_stock', cap * 2)))

            est_stock = count * depth
            total_store_inv = est_stock + backroom_stock
            shortage = max(0, cap - est_stock)
            excess = max(0, est_stock - cap)

            if est_stock == 0:
                status = 'Potential Stockout'
            elif est_stock <= minimum:
                status = 'Low Stock'
            elif est_stock > cap:
                status = 'Excess Stock'
            else:
                status = 'Healthy'

            alert = status in {'Potential Stockout', 'Low Stock'}
            proposed_refill = shortage if alert else 0
            suggested_dispatch = min(proposed_refill, backroom_stock) if proposed_refill > 0 else 0
            priority = _compute_priority(status, est_stock, minimum)
            revenue_at_risk = round(proposed_refill * unit_price * lost_sales_factor, 2)

            inventory.append({
                'audit_id': audit_id,
                'timestamp': timestamp,
                'category': category,
                'shelf_id': zone_id,
                'zone_id': zone_id,
                'zone_name': zone_name,
                'product': product,
                'configured': True,
                'visible_count': count,
                'depth_per_facing': depth,
                'estimated_shelf_stock': est_stock,
                'initial_stock': cap,
                'capacity': cap,
                'delta_from_initial': est_stock - cap,
                'minimum_stock': minimum,
                'excess_units': excess,
                'unit_price': unit_price,
                'lost_sales_factor': lost_sales_factor,
                'backroom_stock': backroom_stock,
                'total_store_inventory': total_store_inv,
                'availability_percent': round(100 * min(est_stock, cap) / cap, 2),
                'status': status,
                'priority': priority,
                'review_required': base_review,
                'proposed_refill': proposed_refill,
                'suggested_dispatch': suggested_dispatch,
                'replenishment_quantity': 0,
                'revenue_at_risk': revenue_at_risk,
                'approval_status': 'Pending Manager Review' if alert else 'No Action Required',
                'manager_note': '',
                'action_timestamp': None,
            })

        return inventory

    def analyse_batch(
        self,
        images,
        catalogue,
        category='Juice',
        zone_id='Z1',
        zone_name='Zone 1',
        scan_mode='replace',
        auto_track=True,
        catalogue_path=None,
        reference=None,
        save=True,
        business_params=None,
        extra_meta=None,
    ):
        """
        Analyse 1 or more shelf images in a single scan.
        Detections are summed across all images in the batch.
        If scan_mode == 'add', also adds onto the previous latest counts of (category, zone_id).
        """
        if not images:
            raise ValueError('At least one image is required')

        with self.lock:
            audit_id = str(uuid.uuid4())
            timestamp = datetime.now(timezone.utc).isoformat()

            all_known = []
            all_uncertain = []
            all_unknown = []
            all_gaps = []
            all_row_metrics = []
            annotated_images = []
            combined_counts = Counter()

            for img_idx, image in enumerate(images, start=1):
                known, uncertain, unknown = self.detect(image)
                row_metrics, gaps = _detect_dynamic_rows_and_gaps(
                    image, known + uncertain + unknown, f'{zone_id}-Img{img_idx}' if len(images) > 1 else zone_id,
                    reference=reference if len(images) == 1 else None,
                )
                overlay = _annotate_image(image, known, uncertain, unknown, gaps)
                ok, encoded = cv2.imencode('.jpg', overlay)
                assert ok
                b64_uri = 'data:image/jpeg;base64,' + base64.b64encode(encoded.tobytes()).decode()
                annotated_images.append({
                    'index': img_idx,
                    'detected_count': len(known),
                    'empty_gaps': len(gaps),
                    'annotated_image': b64_uri,
                })

                if img_idx == 1:
                    primary_overlay = overlay
                    primary_b64 = b64_uri

                for d in known:
                    combined_counts[d['product']] += 1
                    all_known.append({**d, 'image_index': img_idx})
                for d in uncertain:
                    all_uncertain.append({**d, 'image_index': img_idx})
                for d in unknown:
                    all_unknown.append({**d, 'image_index': img_idx})
                all_gaps.extend(gaps)
                all_row_metrics.extend(row_metrics)

            added_from_previous = False
            if scan_mode == 'add':
                prev_audits = self._load_all_audits(category=category, zone_ids=[zone_id])
                if prev_audits:
                    prev_inv = prev_audits[0].get('inventory', [])
                    for row in prev_inv:
                        prev_vis = int(row.get('visible_count', 0) or 0)
                        if prev_vis > 0:
                            combined_counts[row['product']] += prev_vis
                    added_from_previous = True

            inventory = self._build_inventory_rows(
                audit_id=audit_id,
                timestamp=timestamp,
                counts=combined_counts,
                uncertain_count=len(all_uncertain),
                gaps=all_gaps,
                catalogue=catalogue,
                category=category,
                zone_id=zone_id,
                zone_name=zone_name,
                auto_track=auto_track,
                catalogue_path=catalogue_path,
                business_params=business_params,
            )

            replenishment = sorted(
                [r for r in inventory if r['proposed_refill'] > 0],
                key=lambda r: (r['visible_count'] != 0, -r['proposed_refill']),
            )
            excess_items = sorted(
                [r for r in inventory if r['excess_units'] > 0],
                key=lambda r: -r['excess_units'],
            )

            shelf_metrics = [{
                'audit_id': audit_id,
                'timestamp': timestamp,
                'category': category,
                'shelf_id': zone_id,
                'zone_id': zone_id,
                'zone_name': zone_name,
                'images_scanned': len(images),
                'recognised_count': sum(combined_counts.values()),
                'unknown_or_uncertain_count': len(all_uncertain) + len(all_unknown),
                'detected_rows': len(all_row_metrics),
                'detected_area_occupancy': round(
                    float(np.mean([rm['detected_area_occupancy'] for rm in all_row_metrics])), 1
                ) if all_row_metrics else 0.0,
                'potential_empty_regions': len(all_gaps),
            }]

            base_summary = {
                'category': category,
                'zone_id': zone_id,
                'zone_name': zone_name,
                'scan_mode': scan_mode,
                'added_from_previous': added_from_previous,
                'images_scanned': len(images),
                'total_detected': sum(combined_counts.values()),
                'batch_detected': len(all_known),
                'monitored_products': len(all_known),
                'unknown_products': len(all_unknown),
                'uncertain_products': len(all_uncertain),
                'detected_rows': len(all_row_metrics),
                'source_type': (extra_meta or {}).get('source_type', 'image' if len(images) == 1 else 'batch'),
            }
            summary = _recompute_summary(base_summary, inventory, all_gaps)

            report = {
                'audit_id': audit_id,
                'timestamp': timestamp,
                'category': category,
                'zone_id': zone_id,
                'zone_name': zone_name,
                'source_type': base_summary['source_type'],
                'summary': summary,
                'detections': all_known,
                'uncertain_detections': all_uncertain,
                'unknown_detections': all_unknown,
                'empty_regions': all_gaps,
                'row_metrics': all_row_metrics,
                'shelf_metrics': shelf_metrics,
                'inventory': inventory,
                'replenishment': replenishment,
                'excess_items': excess_items,
                'annotated_image': primary_b64,
                'annotated_images': [
                    {k: v for k, v in item.items()} for item in annotated_images
                ],
            }
            if extra_meta and 'video_summary' in extra_meta:
                report['video_summary'] = extra_meta['video_summary']

            if save:
                cv2.imwrite(str(self.output / f'{audit_id}.jpg'), primary_overlay)
                (self.output / f'{audit_id}.json').write_text(
                    json.dumps(
                        {k: v for k, v in report.items() if k not in {'annotated_image', 'annotated_images'}},
                        indent=2,
                        ensure_ascii=False,
                    ),
                    encoding='utf-8',
                )
                self._upsert_csv('audit_history.csv', inventory)
                self._upsert_csv('shelf_history.csv', shelf_metrics)
                self._upsert_csv(
                    'summary_history.csv',
                    [dict(audit_id=audit_id, timestamp=timestamp, **report['summary'])],
                )

            return report

    def analyse_video(
        self,
        video_path,
        catalogue,
        category='Juice',
        zone_id='Z1',
        zone_name='Zone 1',
        scan_mode='replace',
        auto_track=True,
        catalogue_path=None,
        reference=None,
        save=True,
        business_params=None,
        max_frames=6,
        video_mode='best_frame',
    ):
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise ValueError('Unable to decode video file')

        try:
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 0) or 25.0
            duration_sec = round(total_frames / fps, 2) if total_frames > 0 else 0.0
            sampled = []
            if total_frames > 0:
                sample_count = min(max_frames, max(1, total_frames))
                indices = sorted({
                    int(round(i * (total_frames - 1) / max(1, sample_count - 1)))
                    for i in range(sample_count)
                })
                for idx in indices:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
                    ok, frame = cap.read()
                    if ok and frame is not None:
                        sampled.append((idx, round(idx / fps, 2), frame))
            else:
                idx = 0
                while len(sampled) < max_frames:
                    ok, frame = cap.read()
                    if not ok or frame is None:
                        break
                    if idx % max(1, int(fps)) == 0:
                        sampled.append((idx, round(idx / fps, 2), frame))
                    idx += 1
        finally:
            cap.release()

        if not sampled:
            raise ValueError('No readable video frames found')

        with self.lock:
            candidates = []
            timeline = []
            for frame_idx, ts_sec, frame in sampled:
                known, uncertain, _ = self.detect(frame)
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
                score = len(known) + 0.25 * len(uncertain) + min(sharpness, 1000.0) * 1e-4
                timeline.append({
                    'frame_index': frame_idx,
                    'timestamp_sec': ts_sec,
                    'recognised_count': len(known),
                    'uncertain_count': len(uncertain),
                    'top_brands': dict(Counter(d['product'] for d in known)),
                })
                candidates.append((score, frame, frame_idx, ts_sec))

            _, best_frame, best_idx, best_ts = max(candidates, key=lambda item: item[0])

            if video_mode == 'pan_keyframes' and len(candidates) > 1:
                step = max(1, len(candidates) // 3)
                selected_candidates = candidates[::step][:3]
                selected_frames = [c[1] for c in selected_candidates]
            else:
                selected_frames = [best_frame]

            video_meta = {
                'source_type': 'video',
                'video_summary': {
                    'video_mode': video_mode,
                    'duration_sec': duration_sec,
                    'fps': round(fps, 2),
                    'total_frames': total_frames,
                    'frames_analysed': len(sampled),
                    'frames_used_for_count': len(selected_frames),
                    'selected_frame_index': best_idx,
                    'selected_timestamp_sec': best_ts,
                    'avg_detected_across_frames': round(
                        sum(t['recognised_count'] for t in timeline) / len(timeline), 2
                    ),
                    'peak_detected_across_frames': max(t['recognised_count'] for t in timeline),
                    'frame_timeline': timeline,
                },
            }

            return self.analyse_batch(
                selected_frames,
                catalogue,
                category=category,
                zone_id=zone_id,
                zone_name=zone_name,
                scan_mode=scan_mode,
                auto_track=auto_track,
                catalogue_path=catalogue_path,
                reference=reference,
                save=save,
                business_params=business_params,
                extra_meta=video_meta,
            )

    def _validate_audit_id(self, audit_id):
        if not audit_id or not UUID_RE.match(audit_id):
            raise ValueError('Invalid audit_id')

    def _load_all_audits(self, category=None, zone_ids=None, start_date=None, end_date=None):
        start_dt = _parse_iso_dt(start_date)
        end_dt = _parse_iso_dt(end_date)
        if end_date and len(str(end_date).strip()) == 10 and end_dt is not None:
            end_dt = end_dt.replace(hour=23, minute=59, second=59, microsecond=999999)

        zone_set = {z.strip() for z in zone_ids if z.strip()} if zone_ids else None
        cat_filter = category.strip() if category and category.strip().lower() != 'all' else None

        audits = []
        for path in self.output.glob('*.json'):
            try:
                data = json.loads(path.read_text(encoding='utf-8'))
                if 'audit_id' not in data or 'timestamp' not in data:
                    continue
                if not _in_period(data['timestamp'], start_dt, end_dt):
                    continue
                d_cat = data.get('category') or data.get('summary', {}).get('category') or 'Juice'
                d_zone = data.get('zone_id') or data.get('summary', {}).get('zone_id') or 'Z1'
                if cat_filter and d_cat != cat_filter:
                    continue
                if zone_set and d_zone not in zone_set:
                    continue
                audits.append(data)
            except Exception:
                continue
        audits.sort(key=lambda a: a.get('timestamp', ''), reverse=True)
        return audits

    def get_audit(self, audit_id, include_image=False):
        self._validate_audit_id(audit_id)
        json_path = self.output / f'{audit_id}.json'
        if not json_path.exists():
            raise FileNotFoundError('Audit not found')
        data = json.loads(json_path.read_text(encoding='utf-8'))
        if include_image:
            img_path = self.output / f'{audit_id}.jpg'
            if img_path.exists():
                b64 = base64.b64encode(img_path.read_bytes()).decode()
                data['annotated_image'] = f'data:image/jpeg;base64,{b64}'
        return data

    def list_audits(self, limit=50, category=None, zone_ids=None, start_date=None, end_date=None):
        raw = self._load_all_audits(
            category=category, zone_ids=zone_ids, start_date=start_date, end_date=end_date
        )[:limit]
        return [
            {
                'audit_id': d['audit_id'],
                'timestamp': d['timestamp'],
                'category': d.get('category', 'Juice'),
                'zone_id': d.get('zone_id', 'Z1'),
                'zone_name': d.get('zone_name', 'Zone 1'),
                'source_type': d.get('source_type', 'image'),
                'summary': d.get('summary', {}),
                'shelf_metrics': d.get('shelf_metrics', []),
                'has_image': (self.output / f"{d['audit_id']}.jpg").exists(),
            }
            for d in raw
        ]

    def set_audit_as_baseline(self, audit_id, catalogue, catalogue_path=None):
        """
        Save the detected counts in this audit as the Initial Stock Baseline (capacity)
        for its (category, zone_id), so future scans measure % remaining vs initial.
        """
        with self.lock:
            report = self.get_audit(audit_id, include_image=False)
            category = report.get('category', 'Juice')
            zone_id = report.get('zone_id', 'Z1')
            zone_key = f'{category}::{zone_id}'

            zone_targets = catalogue.setdefault('zone_targets', {})
            targets = zone_targets.setdefault(zone_key, {})
            products_cfg = catalogue.get('products', {})
            defaults = catalogue.get('defaults', {'capacity': 12, 'minimum': 4, 'unit_price': 40, 'backroom_stock': 24})

            inventory = report.get('inventory', [])
            for row in inventory:
                prod = row['product']
                vis = int(row.get('visible_count', 0) or 0)
                if vis <= 0:
                    continue
                base_cfg = targets.get(prod) or products_cfg.get(prod) or defaults
                depth = max(1, int(base_cfg.get('depth_per_facing') or row.get('depth_per_facing') or 1))
                new_cap = vis * depth
                new_min = max(1, min(new_cap - 1, (new_cap + 1) // 2)) if new_cap > 1 else 0
                backroom_val = int(base_cfg.get('backroom_stock', new_cap * 2))
                targets[prod] = {
                    'configured': True,
                    'depth_per_facing': depth,
                    'capacity': new_cap,
                    'minimum': new_min,
                    'unit_price': float(base_cfg.get('unit_price', 40)),
                    'backroom_stock': backroom_val,
                }
                row['configured'] = True
                row['depth_per_facing'] = depth
                row['estimated_shelf_stock'] = new_cap
                row['total_store_inventory'] = new_cap + backroom_val
                row['initial_stock'] = new_cap
                row['capacity'] = new_cap
                row['delta_from_initial'] = 0
                row['minimum_stock'] = new_min
                row['excess_units'] = 0
                row['availability_percent'] = 100.0
                row['status'] = 'Healthy'
                row['priority'] = 'Normal'
                row['proposed_refill'] = 0
                row['suggested_dispatch'] = 0
                row['replenishment_quantity'] = 0
                row['revenue_at_risk'] = 0.0
                row['approval_status'] = 'No Action Required'

            if catalogue_path is not None:
                Path(catalogue_path).write_text(json.dumps(catalogue, indent=2, ensure_ascii=False), encoding='utf-8')

            report['replenishment'] = []
            report['excess_items'] = []
            report['summary'] = _recompute_summary(
                report.get('summary', {}), inventory, report.get('empty_regions', [])
            )
            (self.output / f'{audit_id}.json').write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding='utf-8')
            self._upsert_csv('audit_history.csv', inventory, audit_id=audit_id, replace_audit=True)
            self._upsert_csv(
                'summary_history.csv',
                [dict(audit_id=audit_id, timestamp=report['timestamp'], **report['summary'])],
                audit_id=audit_id,
                replace_audit=True,
            )
            return report

    def get_store_inventory(
        self,
        catalogue,
        categories_config=None,
        category=None,
        zone_ids=None,
        start_date=None,
        end_date=None,
    ):
        """
        Sum stock across the LATEST scan of every matching (category, zone_id)
        within the optional [start_date, end_date] period.
        """
        audits = self._load_all_audits(
            category=category, zone_ids=zone_ids, start_date=start_date, end_date=end_date
        )

        latest_by_zone = {}
        for a in audits:
            cat = a.get('category') or a.get('summary', {}).get('category') or 'Juice'
            zid = a.get('zone_id') or a.get('summary', {}).get('zone_id') or 'Z1'
            key = (cat, zid)
            if key not in latest_by_zone:
                latest_by_zone[key] = a

        zone_name_map = {}
        for c in (categories_config or []):
            for z in c.get('zones', []):
                zone_name_map[(c['id'], z['id'])] = z['name']

        products_cfg = catalogue.get('products', {})
        defaults = catalogue.get('defaults', {'capacity': 12, 'minimum': 4, 'unit_price': 40, 'backroom_stock': 24})

        zones_summary = []
        by_zone_item = []
        all_gaps = []
        prod_acc = {}

        for (cat, zid), audit in sorted(latest_by_zone.items(), key=lambda x: x[0]):
            s = audit.get('summary', {})
            zname = audit.get('zone_name') or zone_name_map.get((cat, zid), zid)
            zones_summary.append({
                'category': cat,
                'zone_id': zid,
                'zone_name': zname,
                'audit_id': audit['audit_id'],
                'timestamp': audit['timestamp'],
                'source_type': audit.get('source_type', 'image'),
                'total_detected': int(s.get('total_detected', 0) or 0),
                'total_estimated_stock': s.get('total_estimated_stock') if s.get('total_estimated_stock') is not None else int(s.get('total_detected', 0) or 0),
                'shelf_availability': s.get('shelf_availability'),
                'empty_regions': int(s.get('empty_regions', 0) or 0),
                'stockout_products': int(s.get('stockout_products', 0) or 0),
                'low_stock_products': int(s.get('low_stock_products', 0) or 0),
                'excess_products': int(s.get('excess_products', 0) or 0),
                'pending_approvals': int(s.get('pending_approvals', 0) or 0),
            })

            all_gaps.extend(audit.get('empty_regions', []))
            for row in audit.get('inventory', []):
                row_cfg = row.get('configured', True) and int(row.get('capacity') or 0) > 0
                row_depth = int(row.get('depth_per_facing') or 1) if row_cfg else None
                row_est = (
                    row.get('estimated_shelf_stock')
                    if row.get('estimated_shelf_stock') is not None
                    else (int(row.get('visible_count', 0) or 0) if row_cfg else None)
                )
                row_backroom = int(row.get('backroom_stock') or 0)
                enriched_row = {
                    **row,
                    'configured': row_cfg,
                    'depth_per_facing': row_depth,
                    'estimated_shelf_stock': row_est,
                    'total_store_inventory': (int(row_est) + row_backroom) if row_est is not None else None,
                    'category': cat,
                    'zone_id': zid,
                    'zone_name': zname,
                    'audit_id': audit['audit_id'],
                }
                by_zone_item.append(enriched_row)

                prod = row['product']
                if prod not in prod_acc:
                    p_cfg = products_cfg.get(prod, defaults)
                    prod_acc[prod] = {
                        'product': prod,
                        'categories': [],
                        'zones': [],
                        'configured': False,
                        'depth_per_facing': row_depth,
                        'visible_count': 0,
                        'estimated_shelf_stock': 0,
                        'has_estimated': False,
                        'initial_stock': 0,
                        'capacity': 0,
                        'minimum_stock': 0,
                        'excess_units': 0,
                        'proposed_refill': 0,
                        'replenishment_quantity': 0,
                        'backroom_stock': int(p_cfg.get('backroom_stock', defaults.get('backroom_stock', 24)) or 0),
                        'unit_price': float(p_cfg.get('unit_price', defaults.get('unit_price', 40)) or 40),
                    }
                acc = prod_acc[prod]
                if cat not in acc['categories']:
                    acc['categories'].append(cat)
                if zid not in acc['zones']:
                    acc['zones'].append(zid)
                acc['visible_count'] += int(row.get('visible_count', 0) or 0)
                if row_cfg:
                    acc['configured'] = True
                    acc['has_estimated'] = True
                    if acc['depth_per_facing'] is None:
                        acc['depth_per_facing'] = row_depth
                    acc['estimated_shelf_stock'] += int(row_est or 0)
                    cap_val = int(row.get('capacity', 0) or 0)
                    acc['initial_stock'] += int(row.get('initial_stock', cap_val) or cap_val)
                    acc['capacity'] += cap_val
                    acc['minimum_stock'] += int(row.get('minimum_stock', 0) or 0)
                acc['excess_units'] += int(row.get('excess_units', 0) or 0)
                acc['proposed_refill'] += int(row.get('proposed_refill', 0) or 0)
                acc['replenishment_quantity'] += int(row.get('replenishment_quantity', 0) or 0)

        by_product = []
        for acc in sorted(prod_acc.values(), key=lambda x: x['product']):
            has_est = acc.pop('has_estimated')
            if not acc['configured'] or acc['capacity'] <= 0:
                by_product.append({
                    **acc,
                    'estimated_shelf_stock': None,
                    'initial_stock': None,
                    'capacity': None,
                    'minimum_stock': None,
                    'total_store_inventory': None,
                    'delta_from_initial': None,
                    'availability_percent': None,
                    'status': 'Not Configured',
                })
                continue

            cap = max(1, acc['capacity'])
            est = acc['estimated_shelf_stock'] if has_est else acc['visible_count']
            mn = acc['minimum_stock']
            if est == 0:
                status = 'Potential Stockout'
            elif est <= mn:
                status = 'Low Stock'
            elif est > cap:
                status = 'Excess Stock'
            else:
                status = 'Healthy'

            by_product.append({
                **acc,
                'estimated_shelf_stock': est,
                'total_store_inventory': est + acc['backroom_stock'],
                'delta_from_initial': est - acc['initial_stock'],
                'availability_percent': round(100.0 * min(est, cap) / cap, 2),
                'status': status,
            })

        total_detected = sum(z['total_detected'] for z in zones_summary)
        total_initial = sum(int(p['initial_stock'] or 0) for p in by_product if p.get('configured'))
        store_summary = _recompute_summary(
            {
                'zones_scanned': len(zones_summary),
                'total_audits_in_period': len(audits),
                'total_detected': total_detected,
                'total_initial_stock': total_initial,
            },
            by_zone_item,
            all_gaps,
        )

        return {
            'summary': store_summary,
            'zones': zones_summary,
            'by_product': by_product,
            'by_zone_item': by_zone_item,
        }

    def apply_replenishment_actions(self, audit_id, actions, catalogue, catalogue_path=None):
        with self.lock:
            report = self.get_audit(audit_id, include_image=False)
            now = datetime.now(timezone.utc).isoformat()
            inventory = report.get('inventory', [])
            action_map = {
                (a.get('zone_id') or a.get('shelf_id'), a['product']): a for a in actions
            }

            log_rows = []
            catalogue_changed = False
            products_cfg = catalogue.get('products', {})

            for row in inventory:
                zid = row.get('zone_id') or row.get('shelf_id')
                key = (zid, row.get('product'))
                if key not in action_map:
                    continue
                act = action_map[key]
                new_status = act.get('approval_status', row.get('approval_status'))
                if new_status not in VALID_APPROVAL_STATUSES:
                    raise ValueError(f'Invalid approval status: {new_status}')

                prev_status = row.get('approval_status')
                qty = act.get('replenishment_quantity')
                if qty is None:
                    qty = row.get('proposed_refill', 0) if new_status in {'Approved', 'Restocked'} else 0
                qty = max(0, int(qty))
                if new_status == 'Dismissed':
                    qty = 0

                note = str(act.get('manager_note', row.get('manager_note', '')) or '').strip()

                if new_status == 'Restocked' and prev_status != 'Restocked' and qty > 0:
                    prod_name = row['product']
                    if prod_name in products_cfg:
                        curr_back = int(products_cfg[prod_name].get('backroom_stock', 0))
                        upd_back = max(0, curr_back - qty)
                        products_cfg[prod_name]['backroom_stock'] = upd_back
                        row['backroom_stock'] = upd_back
                        catalogue_changed = True

                row['approval_status'] = new_status
                row['replenishment_quantity'] = qty
                row['manager_note'] = note
                row['action_timestamp'] = now

                log_rows.append({
                    'action_timestamp': now,
                    'audit_id': audit_id,
                    'category': row.get('category', 'Juice'),
                    'zone_id': zid,
                    'product': row['product'],
                    'visible_count': row.get('visible_count', 0),
                    'capacity': row.get('capacity', 0),
                    'proposed_refill': row.get('proposed_refill', 0),
                    'replenishment_quantity': qty,
                    'approval_status': new_status,
                    'manager_note': note,
                })

            if catalogue_changed and catalogue_path is not None:
                Path(catalogue_path).write_text(json.dumps(catalogue, indent=2, ensure_ascii=False), encoding='utf-8')

            report['replenishment'] = sorted(
                [r for r in inventory if r.get('proposed_refill', 0) > 0],
                key=lambda r: (r.get('visible_count', 0) != 0, -r.get('proposed_refill', 0)),
            )
            report['excess_items'] = sorted(
                [r for r in inventory if r.get('excess_units', 0) > 0],
                key=lambda r: -r.get('excess_units', 0),
            )
            report['summary'] = _recompute_summary(
                report.get('summary', {}),
                inventory,
                report.get('empty_regions', []),
            )

            (self.output / f'{audit_id}.json').write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding='utf-8')
            self._upsert_csv('audit_history.csv', inventory, audit_id=audit_id, replace_audit=True)
            self._upsert_csv(
                'summary_history.csv',
                [dict(audit_id=audit_id, timestamp=report['timestamp'], **report['summary'])],
                audit_id=audit_id,
                replace_audit=True,
            )
            self._append_csv('replenishment_log.csv', log_rows)
            return report

    def compute_analytics(
        self,
        business_params=None,
        category=None,
        zone_ids=None,
        start_date=None,
        end_date=None,
    ):
        params = {**DEFAULT_BUSINESS_PARAMS, **(business_params or {})}
        default_price = float(params.get('default_unit_price', 40.0))
        margin_pct = float(params.get('gross_margin_percent', 22.0)) / 100.0
        manual_mins_per_zone = float(params.get('manual_audit_minutes_per_zone', 6.0))
        ai_secs = float(params.get('ai_audit_seconds', 10.0))
        hourly_cost = float(params.get('staff_hourly_cost', 180.0))
        lost_sales_factor = float(params.get('stockout_lost_sales_factor', 0.65))

        raw_audits = list(reversed(self._load_all_audits(
            category=category, zone_ids=zone_ids, start_date=start_date, end_date=end_date
        )))

        sku_acc = defaultdict(lambda: {
            'product': '',
            'records': 0,
            'visible_sum': 0,
            'initial_sum': 0,
            'avail_sum': 0.0,
            'stockout_count': 0,
            'low_stock_count': 0,
            'excess_count': 0,
            'proposed_units': 0,
            'confirmed_units': 0,
            'restocked_units': 0,
            'latest_status': '',
            'latest_approval_status': '',
        })
        zone_acc = defaultdict(lambda: {
            'zone_id': '',
            'zone_name': '',
            'scans': 0,
            'recognised_sum': 0,
            'avail_sum': 0.0,
            'avail_cnt': 0,
            'empty_regions_sum': 0,
        })

        trend = []
        avail_values = []
        total_detections = 0
        total_stockout_incidents = 0
        total_low_stock_incidents = 0
        total_excess_incidents = 0
        total_proposed_refills = 0
        total_confirmed_refills = 0
        total_restocked_units = 0
        revenue_protected_total = 0.0
        latest_zone_risk = {}

        for idx, audit in enumerate(raw_audits):
            summary = audit.get('summary', {})
            inv = audit.get('inventory', [])
            zid = audit.get('zone_id', 'Z1')
            zname = audit.get('zone_name', zid)

            total_detections += int(summary.get('total_detected', 0) or 0)
            avail = summary.get('shelf_availability')
            if avail is not None:
                avail_values.append(float(avail))

            za = zone_acc[zid]
            za['zone_id'] = zid
            za['zone_name'] = zname
            za['scans'] += 1
            za['recognised_sum'] += int(summary.get('total_detected', 0) or 0)
            za['empty_regions_sum'] += int(summary.get('empty_regions', 0) or 0)
            if avail is not None:
                za['avail_sum'] += float(avail)
                za['avail_cnt'] += 1

            zone_risk = 0.0
            for row in inv:
                prod = row.get('product', 'Unknown')
                s = sku_acc[prod]
                s['product'] = prod
                s['records'] += 1
                s['visible_sum'] += int(row.get('visible_count', 0) or 0)
                s['initial_sum'] += int(row.get('capacity') or 0)
                s['avail_sum'] += float(row.get('availability_percent') or 0)
                st = row.get('status', '')
                if st == 'Potential Stockout':
                    s['stockout_count'] += 1
                    total_stockout_incidents += 1
                elif st == 'Low Stock':
                    s['low_stock_count'] += 1
                    total_low_stock_incidents += 1
                elif st in {'Excess Stock', 'Review Capacity'}:
                    s['excess_count'] += 1
                    total_excess_incidents += 1

                prop = int(row.get('proposed_refill', 0) or 0)
                conf = int(row.get('replenishment_quantity', 0) or 0)
                app_st = row.get('approval_status', 'Pending Manager Review')
                price = float(row.get('unit_price', default_price) or default_price)
                s['latest_status'] = st
                s['latest_approval_status'] = app_st

                s['proposed_units'] += prop
                total_proposed_refills += prop
                if app_st in {'Approved', 'Restocked'}:
                    s['confirmed_units'] += conf
                    total_confirmed_refills += conf
                    revenue_protected_total += conf * price * lost_sales_factor
                if app_st == 'Restocked':
                    s['restocked_units'] += conf
                    total_restocked_units += conf
                if app_st == 'Pending Manager Review':
                    zone_risk += prop * price * lost_sales_factor

            latest_zone_risk[zid] = zone_risk

            trend.append({
                'audit_id': audit['audit_id'],
                'label': f"#{idx + 1} ({zid})",
                'zone_id': zid,
                'timestamp': audit['timestamp'],
                'source_type': audit.get('source_type', 'image'),
                'total_detected': int(summary.get('total_detected', 0) or 0),
                'shelf_availability': avail,
                'stockout_products': int(summary.get('stockout_products', 0) or 0),
                'low_stock_products': int(summary.get('low_stock_products', 0) or 0),
                'excess_products': int(summary.get('excess_products', 0) or 0),
                'proposed_refill_units': int(summary.get('proposed_refill_units', 0) or 0),
                'replenishment_units': int(summary.get('replenishment_units', 0) or 0),
            })

        sku_performance = sorted(
            [
                {
                    'product': v['product'],
                    'audits_count': v['records'],
                    'avg_visible': round(v['visible_sum'] / v['records'], 1),
                    'avg_initial': round(v['initial_sum'] / v['records'], 1),
                    'avg_availability': round(v['avail_sum'] / v['records'], 1),
                    'stockout_count': v['stockout_count'],
                    'low_stock_count': v['low_stock_count'],
                    'excess_count': v['excess_count'],
                    'proposed_units': v['proposed_units'],
                    'confirmed_units': v['confirmed_units'],
                    'restocked_units': v['restocked_units'],
                    'latest_status': v['latest_status'],
                    'latest_approval_status': v['latest_approval_status'],
                }
                for v in sku_acc.values() if v['records'] > 0
            ],
            key=lambda x: (-(x['stockout_count'] + x['low_stock_count']), x['avg_availability']),
        )

        zone_performance = sorted(
            [
                {
                    'zone_id': v['zone_id'],
                    'zone_name': v['zone_name'],
                    'scans': v['scans'],
                    'avg_recognised': round(v['recognised_sum'] / v['scans'], 1),
                    'avg_availability': round(v['avail_sum'] / v['avail_cnt'], 1) if v['avail_cnt'] else 0.0,
                    'total_empty_regions': v['empty_regions_sum'],
                }
                for v in zone_acc.values() if v['scans'] > 0
            ],
            key=lambda x: x['zone_id'],
        )

        n_audits = len(raw_audits)
        manual_hours = (n_audits * manual_mins_per_zone) / 60.0
        ai_hours = (n_audits * ai_secs) / 3600.0
        hours_saved = max(0.0, manual_hours - ai_hours)
        labor_cost_saved = hours_saved * hourly_cost
        fulfillment_rate = (
            round(100.0 * total_confirmed_refills / total_proposed_refills, 1)
            if total_proposed_refills > 0 else (100.0 if n_audits else 0.0)
        )

        return {
            'overview': {
                'total_audits': n_audits,
                'avg_availability': round(sum(avail_values) / len(avail_values), 1) if avail_values else None,
                'total_detections': total_detections,
                'total_stockout_incidents': total_stockout_incidents,
                'total_low_stock_incidents': total_low_stock_incidents,
                'total_excess_incidents': total_excess_incidents,
                'total_proposed_refills': total_proposed_refills,
                'total_confirmed_refills': total_confirmed_refills,
                'total_restocked_units': total_restocked_units,
                'fulfillment_rate': fulfillment_rate,
            },
            'sku_performance': sku_performance,
            'zone_performance': zone_performance,
            'trend': trend[-20:],
            'business_impact': {
                'currency_symbol': '₹' if 'â' in str(params.get('currency_symbol', '₹')) else (params.get('currency_symbol') or '₹'),
                'manual_hours_saved': round(hours_saved, 2),
                'labor_cost_saved': round(labor_cost_saved, 2),
                'revenue_protected': round(revenue_protected_total, 2),
                'margin_protected': round(revenue_protected_total * margin_pct, 2),
                'revenue_at_risk': round(sum(latest_zone_risk.values()), 2),
                'avg_scan_time_sec': ai_secs,
                'manual_time_per_audit_min': manual_mins_per_zone,
            },
        }

    def reset_outputs(self):
        with self.lock:
            deleted = 0
            for p in list(self.output.iterdir()):
                if p.is_file() and p.suffix.lower() in {'.json', '.jpg', '.csv'}:
                    p.unlink(missing_ok=True)
                    deleted += 1
            return deleted
