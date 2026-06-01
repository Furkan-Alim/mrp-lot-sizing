"""
Datas.xlsx dosyasını yalnızca iki ana ürün (10572287, 40572281) için sadeleştirir.
Kullanım: python slim_datas.py
Yedek: Datas_backup.xlsx oluşturulur, ardından Datas.xlsx güncellenir.
"""
import shutil
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
XLSX = ROOT / "Datas.xlsx"
BACKUP = ROOT / "Datas_backup.xlsx"
MAIN = ["10572287", "40572281"]


def valid_description(desc) -> bool:
    if pd.isna(desc):
        return False
    s = str(desc).strip()
    if not s:
        return False
    if s.lower() in ("nan", "none", "-", "—", "n/a"):
        return False
    return True


def art_from_code(code) -> str | None:
    if pd.isna(code):
        return None
    s = str(code)
    for a in MAIN:
        if a in s:
            return a
    return None


def slim_demand(df: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for _, row in df.iterrows():
        v = row.get("Art No")
        if pd.isna(v):
            continue
        try:
            art = str(int(float(v)))
        except (TypeError, ValueError):
            continue
        if art in MAIN:
            rows.append(row)
    return pd.DataFrame(rows) if rows else df.iloc[0:0]


def slim_talep(df: pd.DataFrame) -> pd.DataFrame:
    key = "Art No"
    if key not in df.columns:
        return df
    out = []
    for _, row in df.iterrows():
        v = row.get(key)
        if pd.isna(v):
            continue
        try:
            art = str(int(float(v)))
        except (TypeError, ValueError):
            continue
        if art in MAIN:
            out.append(row)
    return pd.DataFrame(out) if out else df.iloc[0:0]


def slim_bom(df: pd.DataFrame) -> pd.DataFrame:
    out = []
    for _, row in df.iterrows():
        art = art_from_code(row.get("Ana Malzeme"))
        if art not in MAIN:
            continue
        comp = row.get("Bileşen Malzeme")
        if pd.isna(comp) or not str(comp).strip() or str(comp).lower() == "nan":
            continue
        try:
            usage = float(row.get("Birim Sarf", 0) or 0)
        except (TypeError, ValueError):
            continue
        if usage <= 0:
            continue
        if not valid_description(row.get("Açıklama")):
            continue
        out.append(row)
    return pd.DataFrame(out)


def main() -> None:
    if not XLSX.exists():
        raise SystemExit(f"Bulunamadı: {XLSX}")

    if not BACKUP.exists():
        shutil.copy2(XLSX, BACKUP)
        print(f"Yedek: {BACKUP}")

    xl = pd.ExcelFile(XLSX)
    demand = slim_demand(pd.read_excel(xl, "montly demand"))
    talep = slim_talep(pd.read_excel(xl, "Talep- Nihai Stok"))
    bom = slim_bom(pd.read_excel(xl, "Birim Sarf"))

    with pd.ExcelWriter(XLSX, engine="openpyxl") as w:
        demand.to_excel(w, sheet_name="montly demand", index=False)
        talep.to_excel(w, sheet_name="Talep- Nihai Stok", index=False)
        bom.to_excel(w, sheet_name="Birim Sarf", index=False)

    print(f"montly demand: {len(demand)} mamul satırı")
    print(f"Talep- Nihai Stok: {len(talep)} satır")
    print(f"Birim Sarf: {len(bom)} parça satırı")
    for a in MAIN:
        n = sum(1 for _, r in bom.iterrows() if art_from_code(r.get("Ana Malzeme")) == a)
        print(f"  {a}: {n} parça")
    print(f"Güncellendi: {XLSX}")


if __name__ == "__main__":
    main()
