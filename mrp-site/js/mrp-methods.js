/** @typedef {{ monthlyDemand: number[], targetStock?: number }} ProductInput */

/**
 * Period-by-period simulator: receipts land at period start before demand.
 */

function roundQty(x, decimals = 2) {
  const p = Math.pow(10, decimals);
  return Math.round(x * p) / p;
}

/** Sipariş/üretim miktarı tam sayı olmalı (Excel: 171112,5 → 171113). */
export function ceilReleaseQty(q) {
  if (!Number.isFinite(q) || q <= 1e-9) return 0;
  return Math.ceil(q);
}

export function ceilPlannedReceipts(plannedReceipt) {
  return plannedReceipt.map(ceilReleaseQty);
}

/**
 * Holding cost for a batch placed at period start covering demands[start..start+span-1].
 */
function holdingFromBatch(totalQty, demands, start, span, H) {
  let carry = totalQty;
  let cost = 0;
  for (let i = 0; i < span && start + i < demands.length; i++) {
    carry -= demands[start + i];
    if (carry < -1e-9) return Number.POSITIVE_INFINITY;
    cost += carry * H;
  }
  return cost;
}

function buildTail(demand, t, inv) {
  const net = demand[t] - inv;
  if (net <= 1e-9) return null;
  const tail = [net];
  for (let k = t + 1; k < demand.length; k++) tail.push(demand[k]);
  return tail;
}

function placeLot(plannedReceipt, lotSpan, t, bestJ, tail) {
  let lot = 0;
  for (let i = 0; i < bestJ; i++) lot += tail[i];
  plannedReceipt[t] += lot;
  lotSpan[t] = bestJ;
  return lot;
}

export function simulateL4L(product, opts) {
  const demand = product.monthlyDemand.slice();
  const inv0 = opts.initialInventory ?? product.targetStock ?? 0;
  let inv = inv0;
  const plannedReceipt = Array(demand.length).fill(0);
  const lotSpanAtNeed = Array(demand.length).fill(0);

  for (let t = 0; t < demand.length; t++) {
    const net = demand[t] - inv;
    if (net > 1e-9) {
      plannedReceipt[t] += net;
      lotSpanAtNeed[t] = 1;
      inv += net;
    }
    inv -= demand[t];
  }

  return {
    method: "L4L",
    plannedReceipt,
    lotSpanAtNeed,
    summary: summarize(product, plannedReceipt, demand, inv0, opts),
  };
}

/**
 * Silver–Meal: replenishment horizon j grows while ortalama dönem maliyeti düşüyor.
 * AMC(j) = (S + elde tutma(j)) / j; j artırılırken AMC(j) ≥ AMC(j−1) olunca dur ve j−1 seçilir.
 */
export function simulateSilverMeal(product, opts) {
  const S = Math.max(opts.orderingCost ?? 250, 0.0001);
  const H = Math.max(opts.holdingCostPerUnitPerPeriod ?? 2, 0.0001);
  const demand = product.monthlyDemand.slice();
  const inv0 = opts.initialInventory ?? product.targetStock ?? 0;
  let inv = inv0;
  const plannedReceipt = Array(demand.length).fill(0);
  const lotSpanAtNeed = Array(demand.length).fill(0);

  for (let t = 0; t < demand.length; t++) {
    const tail = buildTail(demand, t, inv);
    if (!tail) {
      inv -= demand[t];
      continue;
    }

    let bestJ = 1;
    let prevAmc = Number.POSITIVE_INFINITY;

    for (let j = 1; j <= tail.length; j++) {
      let lot = 0;
      for (let i = 0; i < j; i++) lot += tail[i];
      const hc = holdingFromBatch(lot, tail, 0, j, H);
      if (!Number.isFinite(hc)) break;
      const TC = S + hc;
      const amc = TC / j;
      if (j > 1 && amc >= prevAmc) {
        bestJ = j - 1;
        break;
      }
      bestJ = j;
      prevAmc = amc;
    }

    inv += placeLot(plannedReceipt, lotSpanAtNeed, t, bestJ, tail);
    inv -= demand[t];
  }

  return {
    method: "SM",
    plannedReceipt,
    lotSpanAtNeed,
    summary: summarize(product, plannedReceipt, demand, inv0, { ...opts, orderingCost: S, holdingCostPerUnitPerPeriod: H }),
  };
}

/** Least Unit Cost: UC artışa geçince bir önceki j; aksi halde minimum UC'li j. */
export function simulateLeastUnitCost(product, opts) {
  const S = Math.max(opts.orderingCost ?? 250, 0.0001);
  const H = Math.max(opts.holdingCostPerUnitPerPeriod ?? 2, 0.0001);
  const demand = product.monthlyDemand.slice();
  const inv0 = opts.initialInventory ?? product.targetStock ?? 0;
  let inv = inv0;
  const plannedReceipt = Array(demand.length).fill(0);
  const lotSpanAtNeed = Array(demand.length).fill(0);

  for (let t = 0; t < demand.length; t++) {
    const tail = buildTail(demand, t, inv);
    if (!tail) {
      inv -= demand[t];
      continue;
    }

    let bestJ = 1;
    let bestUC = Number.POSITIVE_INFINITY;

    for (let j = 1; j <= tail.length; j++) {
      let lot = 0;
      for (let i = 0; i < j; i++) lot += tail[i];
      const hc = holdingFromBatch(lot, tail, 0, j, H);
      if (!Number.isFinite(hc)) break;
      const UC = (S + hc) / Math.max(lot, 1e-9);
      if (UC <= bestUC + 1e-9) {
        bestUC = UC;
        bestJ = j;
      }
      if (j > 1) {
        let prevLot = 0;
        for (let i = 0; i < j - 1; i++) prevLot += tail[i];
        const prevHc = holdingFromBatch(prevLot, tail, 0, j - 1, H);
        const prevUC = (S + prevHc) / Math.max(prevLot, 1e-9);
        if (UC > prevUC + 1e-9) break;
      }
    }

    inv += placeLot(plannedReceipt, lotSpanAtNeed, t, bestJ, tail);
    inv -= demand[t];
  }

  return {
    method: "LUC",
    plannedReceipt,
    lotSpanAtNeed,
    summary: summarize(product, plannedReceipt, demand, inv0, { ...opts, orderingCost: S, holdingCostPerUnitPerPeriod: H }),
  };
}

/**
 * Part Period Balancing (Excel PPB sayfası):
 * Her aday lot için birikmiş elde tutma maliyeti HC(j) hesaplanır;
 * |HC(j) − S| en küçük olan j seçilir (ör. S=8000, H=30, D=117 → j=3 → 351 mamul).
 */
export function simulatePPB(product, opts) {
  const S = Math.max(opts.orderingCost ?? 250, 0.0001);
  const H = Math.max(opts.holdingCostPerUnitPerPeriod ?? 2, 0.0001);
  const demand = product.monthlyDemand.slice();
  const inv0 = opts.initialInventory ?? product.targetStock ?? 0;
  let inv = inv0;
  const plannedReceipt = Array(demand.length).fill(0);
  const lotSpanAtNeed = Array(demand.length).fill(0);

  for (let t = 0; t < demand.length; t++) {
    const tail = buildTail(demand, t, inv);
    if (!tail) {
      inv -= demand[t];
      continue;
    }

    let bestJ = 1;
    let bestDiff = Math.abs(0 - S);

    for (let j = 1; j <= tail.length; j++) {
      let lot = 0;
      for (let i = 0; i < j; i++) lot += tail[i];
      const hc = holdingFromBatch(lot, tail, 0, j, H);
      const diff = Math.abs(hc - S);
      if (diff < bestDiff - 1e-9) {
        bestDiff = diff;
        bestJ = j;
      }
    }

    inv += placeLot(plannedReceipt, lotSpanAtNeed, t, bestJ, tail);
    inv -= demand[t];
  }

  return {
    method: "PPB",
    plannedReceipt,
    lotSpanAtNeed,
    meta: { setupCost: S, holdingRate: H, balanceRule: "min|HC-S|" },
    summary: summarize(product, plannedReceipt, demand, inv0, { ...opts, orderingCost: S, holdingCostPerUnitPerPeriod: H }),
  };
}

function summarize(_product, plannedReceipt, demand, inv0, opts) {
  return computeExcelCostSummary(demand, plannedReceipt, {
    orderingCost: opts.orderingCost ?? 0,
    holdingCostPerUnitPerPeriod: opts.holdingCostPerUnitPerPeriod ?? 0,
    initialInventory: opts.initialInventory ?? 0,
  });
}

/**
 * Excel TOTAL COST: (S × kurulum sayısı) + (TOPLA(dönem sonu stok) × H)
 * Mamul adedi üzerinde, ihtiyaç ayındaki lotlar (LT kaydırması yok), 12 planlama ayı.
 */
export function computeExcelCostSummary(monthlyDemand, plannedReceiptAtNeed, opts = {}) {
  const S = opts.orderingCost ?? 0;
  const H = opts.holdingCostPerUnitPerPeriod ?? 0;
  const inv0 = opts.initialInventory ?? 0;
  let inv = inv0;
  let orders = 0;
  let setupCost = 0;
  let holdCost = 0;

  for (let t = 0; t < monthlyDemand.length; t++) {
    const rec = plannedReceiptAtNeed[t] || 0;
    if (rec > 1e-9) {
      orders += 1;
      if (S) setupCost += S;
    }
    inv += rec;
    inv -= monthlyDemand[t];
    if (H) holdCost += Math.max(inv, 0) * H;
  }

  return {
    orderCount: orders,
    setupCostTotal: roundQty(setupCost, 2),
    holdingCostApprox: roundQty(holdCost, 2),
    totalCostApprox: roundQty(setupCost + holdCost, 2),
    closingInventory: roundQty(inv, 2),
  };
}

/** Türkçe kısa açıklama + madde işaretleri (arayüzde kullanılır). */
export const METHOD_HELP = {
  L4L: {
    title: "Lot-for-Lot (L4L)",
    tagline: "Her dönemin net ihtiyacı kadar sipariş / üretim.",
    bullets: [
      "Ek stoğu minimize eder; kurulum/sipariş sıklığı en yüksektir.",
      "Maliyet parametreleri (S, H) lot boyutunu değiştirmez; özet kartlarında karşılaştırma için kullanılabilir.",
    ],
    formula: "Qₜ = Net ihtiyaçₜ",
  },
  SM: {
    title: "Silver–Meal sezgiseli",
    tagline: "Partiyi uzatırken dönem başına düşen ortalama maliyeti düşürür.",
    bullets: [
      "AMC(j) = (S + elde tutma(j)) / j; AMC yükselmeye başlayınca önceki j seçilir.",
      "Dalgalı aylık talepte sabit parti kurallarına göre daha esnek davranır.",
    ],
    formula: "AMC(j) = (S + HC(j)) / j",
  },
  LUC: {
    title: "Least Unit Cost",
    tagline: "Partiyi, birim başına toplam maliyeti (kurulum + elde tutma) / adet küçük olacak şekilde seçer.",
    bullets: [
      "Ufku tek tek uzatır; UC artışına göre durdurma da kullanılabilir (bu uygulama klasik durdurmayı içerir).",
      "İyi bilinen MRP lot sizing sezgisellerinden biridir.",
    ],
    formula: "UC = (S + HC) / lot",
  },
  PPB: {
    title: "Part Period Balancing (PPB)",
    tagline: "Kurulum maliyeti ile elde tutma maliyetini (TL) dengeler.",
    bullets: [
      "Excel PPB: her lot için HC(j) = birikmiş elde tutma; |HC(j) − S| en küçük olan j seçilir.",
      "S=8000, H=30, D=117: HC(2)=3510, HC(3)=10530 → |10530−8000| daha yakın → 3 ay (351 mamul).",
      "Bileşen sipariş = mamul lot × birim sarf (ör. 351×487,5 ≈ 171.113).",
    ],
    formula: "min |HC(j) − S|",
  },
};

export const METHODS = {
  L4L: { id: "L4L", label: "Lot-for-Lot (L4L)", shortLabel: "L4L", run: simulateL4L, params: [], helpKey: "L4L" },
  SM: {
    id: "SM",
    label: "Silver–Meal sezgiseli",
    shortLabel: "Silver–Meal",
    run: simulateSilverMeal,
    params: [],
    helpKey: "SM",
  },
  LUC: {
    id: "LUC",
    label: "Least Unit Cost",
    shortLabel: "LUC",
    run: simulateLeastUnitCost,
    params: [],
    helpKey: "LUC",
  },
  PPB: {
    id: "PPB",
    label: "Part Period Balancing (PPB)",
    shortLabel: "PPB",
    run: simulatePPB,
    params: [],
    helpKey: "PPB",
  },
};

export function runMethod(methodId, product, opts) {
  const m = METHODS[methodId];
  if (!m) throw new Error("Bilinmeyen yöntem");
  return m.run(product, opts);
}

/**
 * Excel ile aynı mantık: lot sizing mamul adedi üzerinde (117/141), S ve H bu ölçekte.
 * Planlanan girişler bileşen birimine (× birim sarf) çevrilir.
 */
export function runMethodForComponent(methodId, planningItem, parent, opts) {
  const u = planningItem.unitConsumption || 1;
  if (!Number.isFinite(u) || u <= 0) {
    const raw = runMethod(methodId, planningItem, opts);
    return { ...raw, plannedReceipt: ceilPlannedReceipts(raw.plannedReceipt) };
  }

  const parentDemand = parent?.monthlyDemand;
  if (!parentDemand?.length) {
    const raw = runMethod(methodId, planningItem, opts);
    return { ...raw, plannedReceipt: ceilPlannedReceipts(raw.plannedReceipt) };
  }

  const componentInv = opts.initialInventory ?? planningItem.targetStock ?? 0;
  const parentProduct = {
    monthlyDemand: parentDemand.slice(),
    targetStock: parent?.targetStock ?? 0,
  };
  const lotOpts = {
    ...opts,
    initialInventory: componentInv / u,
  };

  const raw = runMethod(methodId, parentProduct, lotOpts);
  return {
    ...raw,
    parentPlannedReceiptAtNeed: raw.plannedReceipt.slice(),
    plannedReceipt: ceilPlannedReceipts(raw.plannedReceipt.map((q) => q * u)),
    lotSpanAtNeed: raw.lotSpanAtNeed,
  };
}

export function inventoryWaterfall(inv0, demand, plannedReceipt) {
  let inv = inv0;
  const rows = [];
  for (let t = 0; t < demand.length; t++) {
    const begin = roundQty(inv, 2);
    const receipt = plannedReceipt[t] || 0;
    inv += receipt;
    const afterReceipt = roundQty(inv, 2);
    const dem = demand[t];
    inv -= dem;
    const end = roundQty(inv, 2);
    rows.push({
      period: t,
      beginInv: begin,
      receipt: roundQty(receipt, 0),
      afterReceipt,
      grossReq: roundQty(dem, 2),
      endInv: end,
    });
  }
  return rows;
}
