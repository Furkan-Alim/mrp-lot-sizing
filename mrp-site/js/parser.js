/* global XLSX */
import { MAIN_ART_NOS, parseLeadTimeMonths } from "./bom.js";

function num(v) {
  if (v === undefined || v === null || v === "") return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function str(v) {
  if (v === undefined || v === null) return "";
  return String(v).trim();
}

function validComponentDescription(v) {
  const s = str(v);
  if (!s) return false;
  const low = s.toLowerCase();
  return low !== "nan" && low !== "none" && low !== "n/a" && low !== "-";
}

function findSheetName(names) {
  const lower = names.map((n) => n.toLowerCase());
  const idx = lower.findIndex((n) => n.includes("demand") || n.includes("mont") || n.includes("ay"));
  if (idx >= 0) return names[idx];
  return names[0];
}

function findMetaSheet(names) {
  const lower = names.map((n) => n.toLowerCase());
  const idx = lower.findIndex((n) => n.includes("talep") || n.includes("nihai") || n.includes("stok"));
  if (idx >= 0) return names[idx];
  return null;
}

function readMatrix(ws) {
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
}

function normalizeHeader(cell) {
  return str(cell).toLowerCase().replace(/\s+/g, " ");
}

/** @returns {{ months:string[], products: object[] }} */
export function workbookToDataset(workbook) {
  const wsName = findSheetName(workbook.SheetNames);
  const matrix = readMatrix(workbook.Sheets[wsName]);
  if (!matrix.length) throw new Error("Aylık talep sayfası boş.");

  const headerIdx = matrix.findIndex((row) =>
    Array.isArray(row) && row.some((c) => normalizeHeader(c) === "art no")
  );
  if (headerIdx < 0) throw new Error("Art No başlığı bulunamadı");
  const headerRow = matrix[headerIdx];

  const artIdx = headerRow.findIndex((c) => normalizeHeader(c) === "art no");

  const familyCol = headerRow.findIndex((c) => {
    const t = normalizeHeader(c);
    return t.includes("ailes") || t.includes("aile");
  });

  const monthIdx = [];
  const monthLabels = [];
  for (let c = 0; c < headerRow.length; c++) {
    if (c === artIdx || c === familyCol) continue;
    const h = normalizeHeader(headerRow[c]);
    if (!h || h.startsWith("unnamed")) continue;
    if (h.includes("forecast") || h.includes("yıll") || h.includes("yill")) continue;
    if (h.length <= 12 && /[a-zğüşıöçâîû]/i.test(h)) {
      monthIdx.push(c);
      monthLabels.push(str(headerRow[c]));
    }
  }

  if (monthIdx.length < 3) {
    const alt = [];
    const altLabels = [];
    for (let c = 0; c < headerRow.length; c++) {
      if (c === artIdx || c === familyCol) continue;
      const raw = headerRow[c];
      if (num(raw) === raw && raw !== "") continue;
      alt.push(c);
      altLabels.push(str(headerRow[c]));
    }
    if (alt.length >= 12) {
      monthIdx.splice(0, monthIdx.length, ...alt.slice(0, 12));
      monthLabels.splice(0, monthLabels.length, ...altLabels.slice(0, 12));
    }
  }

  if (!monthIdx.length) throw new Error("Ay kolonları okunamadı");

  const metaByArt = {};
  const metaWs = findMetaSheet(workbook.SheetNames);
  if (metaWs) {
    const m = readMatrix(workbook.Sheets[metaWs]);
    const mh = m.find((row) => Array.isArray(row) && row.some((c) => normalizeHeader(c) === "art no"));
    if (mh) {
      const mi = m.indexOf(mh);
      const head = mh;
      const artI = head.findIndex((c) => normalizeHeader(c) === "art no");
      let descI = head.findIndex((c) => {
        const t = normalizeHeader(c);
        return t.includes("aç") || t.includes("ac") || t.includes("klama");
      });
      if (descI < 0) descI = 3;
      const yfI = head.findIndex((c) => normalizeHeader(c).includes("forecast"));
      const tsI = head.findIndex((c) => normalizeHeader(c).includes("hedef"));
      for (let r = mi + 1; r < m.length; r++) {
        const row = m[r];
        if (!Array.isArray(row)) continue;
        const av = row[artI];
        const artParsed = Number(av);
        if (!Number.isFinite(artParsed)) continue;
        const key = String(Math.trunc(artParsed));
        metaByArt[key] = {
          yearlyForecast: yfI >= 0 ? num(row[yfI]) : NaN,
          targetStock: tsI >= 0 ? num(row[tsI]) : NaN,
          description: descI >= 0 ? str(row[descI]) : "",
        };
      }
    }
  }

  const parentProducts = {};
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    const av = row[artIdx];
    const artParsed = Number(av);
    if (!Number.isFinite(artParsed)) continue;

    const artKey = String(Math.trunc(artParsed));
    if (!MAIN_ART_NOS.includes(artKey)) continue;

    const monthlyDemand = [];
    for (let k = 0; k < monthIdx.length; k++) {
      const v = row[monthIdx[k]];
      monthlyDemand.push(Number.isFinite(num(v)) ? num(v) : 0);
    }

    const meta = metaByArt[artKey] || {};
    const ys = meta.yearlyForecast;
    parentProducts[artKey] = {
      artNo: artKey,
      family: familyCol >= 0 ? str(row[familyCol]) : "",
      monthlyDemand,
      monthLabels: monthLabels.slice(),
      yearlyForecast: Number.isFinite(ys) ? ys : monthlyDemand.reduce((a, b) => a + b, 0),
      targetStock: Number.isFinite(meta.targetStock) ? meta.targetStock : 0,
      description: meta.description || "",
    };
  }

  if (!Object.keys(parentProducts).length) {
    throw new Error(`Ana ürün bulunamadı (${MAIN_ART_NOS.join(", ")}).`);
  }

  const monthsCanonical = monthLabels.map(normalizeTurkishMonth);
  const bom = parseBomSheet(workbook, MAIN_ART_NOS);

  return {
    months: monthsCanonical,
    mainProductArtNos: MAIN_ART_NOS,
    parentProducts,
    bom,
  };
}

function findBomSheet(names) {
  const lower = names.map((n) => n.toLowerCase());
  const idx = lower.findIndex((n) => n.includes("birim") || n.includes("sarf") || n.includes("bom"));
  if (idx >= 0) return names[idx];
  return null;
}

function artFromSystemCode(code, allowed) {
  const s = str(code);
  for (const art of allowed) {
    if (s.includes(art)) return art;
  }
  return null;
}

function parseBomSheet(workbook, artNos) {
  const wsName = findBomSheet(workbook.SheetNames);
  const bomByParent = Object.fromEntries(artNos.map((a) => [a, []]));
  if (!wsName) return bomByParent;

  const matrix = readMatrix(workbook.Sheets[wsName]);
  const headerIdx = matrix.findIndex(
    (row) =>
      Array.isArray(row) &&
      row.some((c) => {
        const h = normalizeHeader(c);
        return h.includes("ana malzeme") || h === "bileşen malzeme" || h.includes("bilesen");
      })
  );
  if (headerIdx < 0) return bomByParent;

  const head = matrix[headerIdx];
  const col = (pred) => head.findIndex((c) => pred(normalizeHeader(c)));

  const anaI = col((h) => h.includes("ana malzeme") && !h.includes("aç") && !h.includes("ac") && !h.includes("klama"));
  const anaDescI = col((h) => h.includes("ana") && (h.includes("aç") || h.includes("ac") || h.includes("klama")));
  const compI = col((h) => h.includes("bileşen") || h.includes("bilesen"));
  const descI = col((h) => h === "açıklama" || h === "aciklama" || (h.includes("aç") && !h.includes("ana")));
  const usageI = col((h) => h.includes("birim sarf") || h.includes("sarf"));
  const unitI = col((h) => h.includes("birim") && !h.includes("sarf"));
  const ltI = col((h) => h.includes("lead") && (h.includes("gün") || h.includes("gun")));
  const ltWeekI = col((h) => h.includes("lead") && h.includes("week"));
  const ltMonthI = col((h) => h.includes("lead") && h.includes("month"));

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    const art = artFromSystemCode(row[anaI >= 0 ? anaI : 0], artNos);
    if (!art) continue;

    const compCode = str(row[compI >= 0 ? compI : -1]);
    if (!compCode) continue;
    const usage = num(row[usageI >= 0 ? usageI : -1]);
    if (!Number.isFinite(usage) || usage <= 0) continue;

    const description = descI >= 0 ? str(row[descI]) : "";
    if (!validComponentDescription(description)) continue;

    const ltDays = ltI >= 0 && Number.isFinite(num(row[ltI])) ? num(row[ltI]) : null;
    const ltWeeks = ltWeekI >= 0 && Number.isFinite(num(row[ltWeekI])) ? num(row[ltWeekI]) : null;
    const ltMonth =
      ltMonthI >= 0 && Number.isFinite(num(row[ltMonthI])) ? num(row[ltMonthI]) : null;
    const ltMonths = parseLeadTimeMonths({
      leadTimeMonth: ltMonth,
      leadTimeWeeks: ltWeeks,
      leadTimeDays: ltDays,
    });

    const partId = `${compCode}-${r}`;
    bomByParent[art].push({
      id: partId,
      componentCode: compCode,
      description,
      unitConsumption: usage,
      unit: unitI >= 0 ? str(row[unitI]) : "",
      leadTimeDays: ltDays,
      leadTimeWeeks: ltWeeks,
      leadTimeMonth: ltMonth,
      leadTimeMonths: ltMonths,
      parentDescription: anaDescI >= 0 ? str(row[anaDescI]) : "",
    });
  }

  return bomByParent;
}

function normalizeTurkishMonth(label) {
  const s = str(label).toLowerCase().replace(/\s/g, "").replace(/\./g, "");
  const aliases = [
    ["ocak", "Ocak"],
    ["şubat", "Şubat"],
    ["subat", "Şubat"],
    ["mart", "Mart"],
    ["nisan", "Nisan"],
    ["mayıs", "Mayıs"],
    ["mayis", "Mayıs"],
    ["may", "Mayıs"],
    ["haziran", "Haziran"],
    ["temmuz", "Temmuz"],
    ["ağustos", "Ağustos"],
    ["agustos", "Ağustos"],
    ["eylül", "Eylül"],
    ["eylul", "Eylül"],
    ["ekim", "Ekim"],
    ["kasım", "Kasım"],
    ["kasim", "Kasım"],
    ["aralık", "Aralık"],
    ["aralik", "Aralık"],
  ];
  for (const [k, canon] of aliases) {
    if (s.includes(k.replace(/\s/g, ""))) return canon;
  }
  return str(label);
}

export async function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(file);
  });
}
