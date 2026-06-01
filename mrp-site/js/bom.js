import { computeExcelCostSummary } from "./mrp-methods.js";

/** Sabit ana ürünler (Art No). */
export const MAIN_ART_NOS = ["10572287", "40572281"];

/** Excel Lead Time (week) → planlama ayı (ör. 3 hafta → 1 ay, 23 hafta → 6 ay). */
export function weeksToLeadTimeMonths(weeks) {
  if (!Number.isFinite(weeks) || weeks <= 0) return 0;
  return Math.max(1, Math.ceil(weeks / 4));
}

/** Çalışma dosyası Lead Time (gün): 15→1 ay, 155→6 ay. */
export function leadTimeDaysToPlanningMonths(days) {
  if (!Number.isFinite(days) || days <= 0) return 0;
  if (days <= 24) return Math.max(1, Math.ceil(days / 30));
  return Math.max(1, Math.ceil(days / 30));
}

/**
 * Güncel Datas.xlsx: çoğu satırda Lead Time (gün) sütunu aslında ay (1 veya 6).
 * Varsa Lead Time (month) / (week) önceliklidir.
 */
export function parseLeadTimeMonths({ leadTimeMonth, leadTimeWeeks, leadTimeDays }) {
  if (Number.isFinite(leadTimeMonth) && leadTimeMonth > 0) {
    return Math.max(1, Math.round(leadTimeMonth));
  }
  if (Number.isFinite(leadTimeWeeks) && leadTimeWeeks > 0) {
    return weeksToLeadTimeMonths(leadTimeWeeks);
  }
  if (Number.isFinite(leadTimeDays) && leadTimeDays > 0) {
    if (leadTimeDays <= 24) return Math.max(1, Math.round(leadTimeDays));
    return leadTimeDaysToPlanningMonths(leadTimeDays);
  }
  return 0;
}

/**
 * Lot sizing çıktısını lead time kadar geriye kaydırır.
 * needIdx ayındaki ihtiyaç → sipariş/giriş (needIdx - LT) ayına yazılır.
 */
export function shiftReceiptsByLeadTime(plannedReceipt, leadTimeMonths) {
  const T = plannedReceipt.length;
  const lt = Math.max(0, Math.floor(leadTimeMonths) || 0);
  if (lt === 0) {
    return { scheduledReceipt: plannedReceipt.slice(), priorPeriodReceipt: 0 };
  }

  const scheduledReceipt = Array(T).fill(0);
  let priorPeriodReceipt = 0;

  for (let needIdx = 0; needIdx < T; needIdx++) {
    const q = plannedReceipt[needIdx] || 0;
    if (q <= 1e-9) continue;
    const orderIdx = needIdx - lt;
    if (orderIdx < 0) priorPeriodReceipt += q;
    else scheduledReceipt[orderIdx] += q;
  }

  return { scheduledReceipt, priorPeriodReceipt };
}

/**
 * Lead time uygulanmış stok hareketi: önce plan öncesi giriş, sonra ay ay.
 */
export function inventoryWaterfallWithLeadTime(inv0, monthlyDemand, scheduledReceipt, priorPeriodReceipt = 0) {
  let inv = inv0 + (priorPeriodReceipt || 0);
  const rows = [];
  for (let t = 0; t < monthlyDemand.length; t++) {
    const begin = roundQty(inv);
    const receipt = scheduledReceipt[t] || 0;
    inv += receipt;
    const dem = monthlyDemand[t];
    inv -= dem;
    rows.push({
      period: t,
      beginInv: begin,
      receipt: roundQty(receipt, 0),
      grossReq: roundQty(dem, 2),
      endInv: roundQty(inv, 2),
    });
  }
  return rows;
}

function roundQty(x, decimals = 2) {
  const p = Math.pow(10, decimals);
  return Math.round(x * p) / p;
}

/**
 * Lot’un kapsadığı ihtiyaç aylarını etiketler (ör. "ocak + şubat ihtiyacı").
 */
export function formatNeedCoverageLabel(monthLabels, startIdx, span) {
  if (!monthLabels?.length || startIdx < 0 || startIdx >= monthLabels.length) return "";
  const cover = Math.max(1, Math.floor(span) || 1);
  if (cover <= 1) return `${monthLabels[startIdx]} ihtiyacı`;
  const names = [];
  for (let i = startIdx; i < Math.min(startIdx + cover, monthLabels.length); i++) {
    names.push(monthLabels[i]);
  }
  return `${names.join(" + ")} ihtiyacı`;
}

/**
 * Lead time kadar geriye uzatılmış takvim: LT=6 ise tablo Temmuz'dan başlar (Ocak ihtiyacı için).
 * @param {string[]} planningMonths - Ocak..Aralık
 * @param {number[]} monthlyDemand - 12 ay ihtiyaç
 * @param {number[]} plannedReceiptAtNeed - ihtiyaç ayındaki lot sizing girişi
 * @param {number[]} lotSpanAtNeed - her siparişin kaç ay ihtiyaç kapsadığı
 */
export function buildExtendedTimeline(
  planningMonths,
  monthlyDemand,
  plannedReceiptAtNeed,
  leadTimeMonths,
  parentMonthlyDemand = null,
  lotSpanAtNeed = null
) {
  const T = monthlyDemand.length;
  const LT = Math.max(0, Math.floor(leadTimeMonths) || 0);
  const len = T + LT;
  const startMonthIdx = (T - LT) % T;

  const months = [];
  const demand = [];
  const receipt = [];
  const parentDemand = [];
  const needMonthForReceipt = [];

  for (let d = 0; d < len; d++) {
    const monthIdx = (startMonthIdx + d) % T;
    const baseLabel = planningMonths[monthIdx] ?? `Ay ${monthIdx + 1}`;
    const cycle = Math.floor((startMonthIdx + d) / T);
    months.push(cycle > 0 ? `${baseLabel} ′${cycle + 1}` : baseLabel);

    const planIdx = d - LT;
    const hasPlan = planIdx >= 0 && planIdx < T;
    demand.push(hasPlan ? monthlyDemand[planIdx] : 0);
    parentDemand.push(hasPlan && parentMonthlyDemand ? parentMonthlyDemand[planIdx] : 0);

    // Üretim/sipariş ayı d, planlama indeksi d'deki ihtiyacı karşılar (d=0 → Ocak ihtiyacı, LT=6 ise Temmuz'da üretim).
    const q = d < T ? plannedReceiptAtNeed[d] || 0 : 0;
    receipt.push(q);
    if (d < T && q > 1e-9) {
      const span = lotSpanAtNeed?.[d] ?? 1;
      needMonthForReceipt.push(formatNeedCoverageLabel(planningMonths, d, span));
    } else {
      needMonthForReceipt.push(null);
    }
  }

  return {
    months,
    demand,
    receipt,
    parentDemand,
    needMonthForReceipt,
    planningStartIdx: LT,
    leadTimeMonths: LT,
    length: len,
  };
}

export function inventoryWaterfallExtended(inv0, demand, receipt) {
  let inv = inv0;
  const rows = [];
  for (let t = 0; t < demand.length; t++) {
    const begin = roundQty(inv);
    const rec = receipt[t] || 0;
    inv += rec;
    const dem = demand[t] || 0;
    inv -= dem;
    rows.push({
      period: t,
      beginInv: begin,
      receipt: roundQty(rec, 2),
      grossReq: roundQty(dem, 2),
      endInv: roundQty(inv, 2),
    });
  }
  return rows;
}

/**
 * Lot sizing sonucuna lead time offset uygular; tablo LT ay öncesinden başlar.
 */
export function applyLeadTimeToResult(result, planningItem, opts, leadTimeMonths, parent = null) {
  const plannedReceiptAtNeed = result.plannedReceipt.slice();
  const LT = leadTimeMonths ?? 0;
  const planningMonths = planningItem.monthLabels?.length
    ? planningItem.monthLabels
    : Array.from({ length: 12 }, (_, i) => `Ay ${i + 1}`);

  const display = buildExtendedTimeline(
    planningMonths,
    planningItem.monthlyDemand,
    plannedReceiptAtNeed,
    LT,
    parent?.monthlyDemand ?? null,
    result.lotSpanAtNeed
  );

  const inv0 = opts?.initialInventory ?? planningItem.targetStock ?? 0;
  const rows = inventoryWaterfallExtended(inv0, display.demand, display.receipt);

  const costDemand = parent?.monthlyDemand ?? planningItem.monthlyDemand;
  const parentReceipts =
    result.parentPlannedReceiptAtNeed ??
    (parent && planningItem.unitConsumption
      ? plannedReceiptAtNeed.map((q) => q / planningItem.unitConsumption)
      : plannedReceiptAtNeed);

  const summary = computeExcelCostSummary(costDemand, parentReceipts, {
    orderingCost: opts?.orderingCost ?? 0,
    holdingCostPerUnitPerPeriod: opts?.holdingCostPerUnitPerPeriod ?? 0,
    initialInventory: 0,
  });

  const closingInventory = rows.length ? rows[rows.length - 1].endInv : inv0;

  const { scheduledReceipt } = shiftReceiptsByLeadTime(plannedReceiptAtNeed, LT);

  return {
    ...result,
    plannedReceiptAtNeed,
    plannedReceipt: scheduledReceipt,
    priorPeriodReceipt: 0,
    leadTimeMonths: LT,
    display,
    summary: {
      ...summary,
      closingInventory: roundQty(closingInventory, 2),
    },
  };
}

/**
 * Bileşen için lot-sizing girdisi.
 * Doğrudan: mamul talep × birim sarf.
 * bom_tree (020→020.001): mamul × dahili × alt sarf; LT = toplam zincir (6+1=7 ay).
 */
export function buildComponentProduct(parent, component) {
  const chain = component.bomChain?.length
    ? component.bomChain
    : [
        {
          usage: component.unitConsumption,
          leadTimeMonths:
            component.leadTimeMonths ??
            parseLeadTimeMonths({
              leadTimeMonth: component.leadTimeMonth,
              leadTimeWeeks: component.leadTimeWeeks,
              leadTimeDays: component.leadTimeDays,
            }),
        },
      ];

  const effectiveUsage = chain.reduce((acc, step) => acc * (step.usage || 1), 1);
  const effectiveLT = chain.reduce((acc, step) => acc + (step.leadTimeMonths || 0), 0);
  const monthlyDemand = parent.monthlyDemand.map((d) => d * effectiveUsage);
  const targetStock = (parent.targetStock ?? 0) * effectiveUsage;

  return {
    artNo: component.componentCode,
    parentArtNo: parent.artNo,
    componentId: component.id,
    description: component.description,
    parentDescription: parent.description || component.parentDescription,
    internalParentDescription: component.internalParentDescription || null,
    unitConsumption: effectiveUsage,
    rawUnitConsumption: component.unitConsumption,
    unit: component.unit || "",
    leadTimeDays: component.leadTimeDays,
    leadTimeWeeks: component.leadTimeWeeks,
    leadTimeMonths: effectiveLT,
    bomChain: chain,
    monthlyDemand,
    monthLabels: parent.monthLabels || [],
    yearlyForecast: monthlyDemand.reduce((a, b) => a + b, 0),
    targetStock,
    isComponent: true,
    isNestedFabric: Boolean(component.parentLevel && component.internalParentCode),
  };
}

export function getParent(dataset, artNo) {
  return dataset.parentProducts?.[artNo] ?? null;
}

export function getComponents(dataset, artNo) {
  return dataset.bom?.[artNo] ?? [];
}

export function getComponent(dataset, artNo, componentId) {
  return getComponents(dataset, artNo).find((c) => c.id === componentId) ?? null;
}
