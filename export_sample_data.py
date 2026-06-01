"""Export Datas.xlsx to mrp-site/data/sample.json (parents + BOM + monthly demand)."""
import json
import math
import re
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
XLSX = ROOT / "Datas.xlsx"
OUT = ROOT / "mrp-site" / "data" / "sample.json"

MAIN_ART_NOS = ["10572287", "40572281"]


def norm_month_col(name: str) -> str:
    if not isinstance(name, str):
        return ""
    return name.strip().lower()


def art_from_system_code(code: str, allowed: list[str]) -> str | None:
    if not code:
        return None
    s = str(code).strip()
    for art in allowed:
        if art in s:
            return art
    return None


def _float_or_none(v) -> float | None:
    if pd.isna(v):
        return None
    try:
        f = float(v)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def valid_component_description(desc) -> bool:
    if desc is None or (isinstance(desc, float) and pd.isna(desc)):
        return False
    s = str(desc).strip()
    if not s:
        return False
    if s.lower() in ("nan", "none", "-", "—", "n/a"):
        return False
    return True


def lead_time_months_from_row(row) -> int:
    """Güncel Datas.xlsx: Lead Time (gün) sütunu çoğunlukla ay (1 veya 6)."""
    for col in row.index:
        c = str(col).lower()
        if "lead" in c and "month" in c:
            m = _float_or_none(row.get(col))
            if m is not None and m > 0:
                return max(1, int(round(m)))
    lt_weeks = _float_or_none(row.get("Lead Time (week)"))
    if lt_weeks is not None and lt_weeks > 0:
        return max(1, math.ceil(lt_weeks / 4))
    lt_days = _float_or_none(row.get("Lead Time (gün)"))
    if lt_days is None:
        for col in row.index:
            c = str(col).lower()
            if "lead" in c and ("gün" in c or "gun" in c):
                lt_days = _float_or_none(row.get(col))
                break
    if lt_days is not None and lt_days > 0:
        if lt_days <= 24:
            return max(1, int(round(lt_days)))
        return max(1, math.ceil(lt_days / 30))
    return 0


def main() -> None:
    raw = pd.read_excel(XLSX, sheet_name="montly demand")
    month_cols = [
        c
        for c in raw.columns
        if c != "Art No"
        and not str(c).startswith("Unnamed")
        and norm_month_col(str(c))
        and str(c) != "ÜRÜN AİLESİ"
        and "RÜN" not in str(c)
    ]
    month_cols = [c for c in month_cols if not re.match(r"^\d", str(c).strip())]

    talep = pd.read_excel(XLSX, sheet_name="Talep- Nihai Stok", header=0)
    art_key = "Art No"
    desc_col = None
    for col in talep.columns:
        if "Aç" in str(col) or "klama" in str(col) or "Açıklama" in str(col):
            desc_col = col
            break
    if desc_col is None:
        desc_col = talep.columns[3]

    meta: dict[str, dict] = {}
    for _, row in talep.iterrows():
        try:
            art = str(int(float(row[art_key])))
        except (TypeError, ValueError):
            continue
        if art not in MAIN_ART_NOS:
            continue
        meta[art] = {
            "yearlyForecast": float(row.get("Yearly Forecast (pcs)", 0) or 0),
            "targetStock": float(row.get("Hedef Stok Miktarı", 0) or row.get("Hedef Stok Miktar\u0131", 0) or 0),
            "description": str(row.get(desc_col, "") or ""),
        }

    parent_products: dict[str, dict] = {}
    for _, row in raw.iterrows():
        v = row.get("Art No")
        if pd.isna(v):
            continue
        try:
            art = str(int(float(v)))
        except (TypeError, ValueError):
            continue
        if art not in MAIN_ART_NOS:
            continue
        demands = []
        for c in month_cols:
            x = row.get(c)
            demands.append(0.0 if pd.isna(x) else float(x))
        m = meta.get(art, {})
        parent_products[art] = {
            "artNo": art,
            "family": str(row.get("ÜRÜN AİLESİ", "") or row.get("RÜN AILESİ", "") or ""),
            "monthlyDemand": demands,
            "monthLabels": [str(c) for c in month_cols],
            "yearlyForecast": m.get("yearlyForecast", sum(demands)),
            "targetStock": m.get("targetStock", 0),
            "description": m.get("description", ""),
            "parentLabel": str(row.get("Ana Malzeme Açıklamsı", "") or m.get("description", "")),
        }

    bom_df = pd.read_excel(XLSX, sheet_name="Birim Sarf")
    bom_by_parent: dict[str, list] = {a: [] for a in MAIN_ART_NOS}

    for idx, row in bom_df.iterrows():
        ana_code = str(row.get("Ana Malzeme", "") or "")
        art = art_from_system_code(ana_code, MAIN_ART_NOS)
        if not art:
            continue
        comp_code = row.get("Bileşen Malzeme")
        if pd.isna(comp_code):
            continue
        comp_code = str(comp_code).strip()
        if not comp_code or comp_code.lower() == "nan":
            continue
        try:
            usage = float(row.get("Birim Sarf", 0) or 0)
        except (TypeError, ValueError):
            continue
        if not usage or usage <= 0:
            continue
        desc_raw = row.get("Açıklama")
        if not valid_component_description(desc_raw):
            continue
        desc = str(desc_raw).strip()
        unit = str(row.get("BİRİM", "") or row.get("BIRIM", "") or "").strip()
        lt_days = _float_or_none(row.get("Lead Time (gün)"))
        lt_weeks = _float_or_none(row.get("Lead Time (week)"))
        lt_months = lead_time_months_from_row(row)

        part_id = f"{comp_code}-{idx}"
        bom_by_parent[art].append(
            {
                "id": part_id,
                "componentCode": comp_code,
                "description": desc,
                "unitConsumption": usage,
                "unit": unit,
                "leadTimeDays": lt_days,
                "leadTimeWeeks": lt_weeks,
                "leadTimeMonths": lt_months,
                "parentDescription": str(row.get("Ana Malzeme Açıklamsı", "") or "").strip(),
            }
        )

    OUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "months": [str(c) for c in month_cols],
        "mainProductArtNos": MAIN_ART_NOS,
        "parentProducts": parent_products,
        "bom": bom_by_parent,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    for a in MAIN_ART_NOS:
        print(f"  {a}: {len(bom_by_parent[a])} parça")
    extra_bom = len(bom_df) - sum(len(bom_by_parent[a]) for a in MAIN_ART_NOS)
    if extra_bom > 0:
        print(f"  Uyarı: Birim Sarf'ta {extra_bom} satır diğer ürünlere ait (site yine de sadece 2 ana ürünü kullanır).")
        print("  Temiz dosya için: python slim_datas.py veya Excel'i elle sadeleştir.")
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    main()
