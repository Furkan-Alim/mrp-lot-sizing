import { METHODS, METHOD_HELP, runMethodForComponent } from "./mrp-methods.js";
import {
  MAIN_ART_NOS,
  buildComponentProduct,
  getParent,
  getComponents,
  getComponent,
  applyLeadTimeToResult,
  inventoryWaterfallExtended,
} from "./bom.js";
import { workbookToDataset, readFileAsArrayBuffer } from "./parser.js";
import { mergeCatalogIntoDataset, getWorkbookMethodCosts } from "./bom-catalog.js";

const el = (id) => document.getElementById(id);

const METHOD_ORDER = ["L4L", "SM", "LUC", "PPB"];

let dataset = null;
let chart = null;

function capFirst(s) {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function buildMethodSelect() {
  const sel = el("methodSelect");
  sel.innerHTML = "";
  METHOD_ORDER.forEach((id) => {
    const m = METHODS[id];
    const o = document.createElement("option");
    o.value = m.id;
    o.textContent = `${m.shortLabel} — ${METHOD_HELP[m.helpKey].title}`;
    sel.appendChild(o);
  });
}

function applyWorkbookMethodCosts(mainArt, methodId) {
  const costs = getWorkbookMethodCosts(dataset?.bomCatalog, mainArt, methodId);
  if (!costs) return;
  el("orderingCost").value = costs.orderingCost;
  el("holdingCost").value = costs.holdingCostPerUnitPerPeriod;
}

function collectOpts() {
  const orderingCost = parseFloat(el("orderingCost").value);
  const holdingCostPerUnitPerPeriod = parseFloat(el("holdingCost").value);
  const opts = {
    orderingCost: Number.isFinite(orderingCost) ? orderingCost : 8000,
    holdingCostPerUnitPerPeriod: Number.isFinite(holdingCostPerUnitPerPeriod) ? holdingCostPerUnitPerPeriod : 30,
    initialInventory: parseFloat(el("initialInv").value),
  };
  if (!Number.isFinite(opts.initialInventory)) delete opts.initialInventory;
  return opts;
}

function updateCostHint(methodId) {
  const hint = el("costHint");
  if (methodId === "L4L") {
    hint.textContent =
      "L4L her ay mamul adedi kadar (× birim sarf) planlar; S ve H lot boyutunu değiştirmez.";
  } else if (methodId === "PPB") {
    hint.textContent =
      "PPB (Excel): HC(j) birikmiş elde tutma; |HC−S| en küçük lot seçilir. S=8000 H=30 → Ocak’ta 351 mamul (117×3) ≈ 171.113 bileşen.";
  } else {
    hint.textContent =
      "Silver–Meal ve Least Unit Cost sipariş miktarını S ve H ile adım adım belirler.";
  }
}

function renderMethodGuide() {
  const root = el("methodGuide");
  root.innerHTML = "";
  METHOD_ORDER.forEach((id) => {
    const m = METHODS[id];
    const h = METHOD_HELP[m.helpKey];
    const card = document.createElement("button");
    card.type = "button";
    card.className = "method-card";
    card.dataset.methodId = id;
    card.innerHTML = `
      <span class="method-card-id">${m.shortLabel}</span>
      <span class="method-card-title">${h.title}</span>
      <span class="method-card-tag">${h.tagline}</span>
    `;
    card.addEventListener("click", () => {
      el("methodSelect").value = id;
      el("methodSelect").dispatchEvent(new Event("change"));
    });
    root.appendChild(card);
  });
}

function highlightMethodCard(methodId) {
  document.querySelectorAll(".method-card").forEach((c) => {
    c.classList.toggle("is-active", c.dataset.methodId === methodId);
  });
}

function renderMethodDetail(methodId) {
  const m = METHODS[methodId];
  if (!m) return;
  const h = METHOD_HELP[m.helpKey];
  const panel = el("methodDetailPanel");
  panel.hidden = false;
  const S = parseFloat(el("orderingCost").value);
  const H = parseFloat(el("holdingCost").value);
  const eppExtra =
    methodId === "PPB" && Number.isFinite(S) && Number.isFinite(H) && H > 0
      ? `<p class="muted small">Excel PPB: S=<strong>${formatNum(S)}</strong>, H=<strong>${formatNum(H)}</strong> — lot seçimi <strong>min |HC(j)−S|</strong></p>`
      : "";
  panel.innerHTML = `
    <h3>${h.title}</h3>
    <p class="formula mono">${h.formula}</p>
    ${eppExtra}
    <p class="muted small">${h.tagline}</p>
    <ul class="bullet-list">${h.bullets.map((b) => `<li>${b}</li>`).join("")}</ul>
  `;
}

function renderDatasetSummary() {
  const box = el("datasetSummary");
  if (!dataset?.parentProducts) {
    box.textContent = "";
    return;
  }
  const parts = MAIN_ART_NOS.reduce((n, a) => n + (dataset.bom?.[a]?.length || 0), 0);
  box.innerHTML = `<strong>2</strong> ana ürün • <strong>${parts}</strong> BOM parçası (çalışma dosyası) • bom_tree: dahili + kumaş zinciri`;
}

function renderMainProductOptions() {
  const sel = el("mainProductSelect");
  sel.innerHTML = "";
  const arts = dataset.mainProductArtNos || MAIN_ART_NOS;
  arts.forEach((artNo) => {
    const p = getParent(dataset, artNo);
    if (!p) return;
    const o = document.createElement("option");
    o.value = artNo;
    o.textContent = `${artNo} — ${capFirst(p.description || p.family || "Ana ürün")}`;
    sel.appendChild(o);
  });
}

function renderComponentOptions() {
  const mainArt = el("mainProductSelect").value;
  const sel = el("componentSelect");
  sel.innerHTML = "";
  const parts = getComponents(dataset, mainArt);
  if (!parts.length) {
    const o = document.createElement("option");
    o.value = "";
    o.textContent = "Parça bulunamadı";
    sel.appendChild(o);
    return;
  }
  parts.forEach((c) => {
    const o = document.createElement("option");
    o.value = c.id;
    const label = c.description || c.componentCode;
    const chainHint = c.isNestedFabric
      ? " [bom_tree alt]"
      : c.isDirectHemmesta
        ? " [direkt sarf]"
        : c.supplyType === "internal"
          ? " [dahili]"
          : "";
    o.textContent = `${label}${chainHint} (${formatNum(c.unitConsumption)} ${c.unit || "br"}/mamul, LT ${c.leadTimeMonths ?? 0} ay)`;
    sel.appendChild(o);
  });
}

function getSelectedPlanningItem() {
  const mainArt = el("mainProductSelect").value;
  const compId = el("componentSelect").value;
  const parent = getParent(dataset, mainArt);
  const component = getComponent(dataset, mainArt, compId);
  if (!parent || !component) return null;
  return buildComponentProduct(parent, component);
}

function runMethodWithLeadTime(methodId, planningItem, opts, parent = null) {
  const raw = runMethodForComponent(methodId, planningItem, parent, opts);
  return applyLeadTimeToResult(
    raw,
    planningItem,
    opts,
    planningItem.leadTimeMonths ?? 0,
    parent
  );
}

function formatNum(n) {
  return new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 }).format(n);
}

function receiptNeedHint(display, d) {
  const target = display.needMonthForReceipt[d];
  if (!target || !(display.receipt[d] > 1e-9)) return "";
  return `<span class="need-arrow">→ ${target}</span>`;
}

function renderWaterfall(planningItem, opts, result, methodId) {
  const wrap = el("waterfallTableWrap");
  const display = result.display;
  const inv0 = opts.initialInventory ?? planningItem.targetStock ?? 0;
  const rows = inventoryWaterfallExtended(inv0, display.demand, display.receipt);
  const methodLabel = METHODS[methodId]?.shortLabel ?? methodId;

  const body = display.months
    .map((monthName, i) => {
      const r = rows[i];
      const flag = r.receipt > 1e-9 ? '<span class="pill-inline">release</span>' : "";
      const rowClass = i < display.planningStartIdx ? "row-prep" : i >= display.planningStartIdx ? "row-plan" : "";
      const planTag =
        i === display.planningStartIdx
          ? ' <span class="pill-inline pill-plan">plan başlangıcı</span>'
          : "";
      return `<tr class="${rowClass}"><td>${monthName}${planTag}</td><td>${formatNum(r.grossReq)}</td><td>${formatNum(
        r.receipt
      )} ${flag} ${receiptNeedHint(display, i)}</td><td>${formatNum(r.beginInv)}</td><td>${formatNum(r.endInv)}</td></tr>`;
    })
    .join("");

  wrap.innerHTML = `
    <div class="table-scroll">
      <table class="grid zebra tight">
        <thead><tr><th>Ay</th><th>Gross requirement</th><th>Planned order release (${methodLabel})</th><th>Dönem başı stok</th><th>Ending inventory</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function renderMetaStrip(planningItem, parent, result) {
  const strip = el("metaStrip");
  const lt = planningItem.leadTimeMonths ?? 0;
  const startMonth = result?.display?.months?.[0] ?? "—";
  const chainText =
    planningItem.bomChain?.length > 1
      ? ` • <strong>BOM zinciri:</strong> ${planningItem.bomChain
          .map((s) => `${s.label || "—"} (${formatNum(s.usage)} × LT ${s.leadTimeMonths} ay)`)
          .join(" → ")}`
      : "";
  const nestedText = planningItem.internalParentDescription
    ? ` • <strong>Dahili üst:</strong> ${planningItem.internalParentDescription}`
    : "";
  strip.innerHTML = `
    <strong>Ana ürün ${parent.artNo}</strong> (${parent.description || "—"}) •
    <strong>Parça:</strong> ${planningItem.description || planningItem.artNo} •
    <strong>Efektif sarf:</strong> ${formatNum(planningItem.unitConsumption)} ${planningItem.unit || ""}/mamul •
    <strong>Lead time:</strong> ${lt} ay (Ocak ihtiyacı → ${startMonth} ayında üretim/sipariş)${nestedText}${chainText}
  `;
}

function runPlan() {
  const methodId = el("methodSelect").value;
  highlightMethodCard(methodId);
  renderMethodDetail(methodId);
  updateCostHint(methodId);

  const planningItem = getSelectedPlanningItem();
  const showTable = el("planTable");
  const showSum = el("summaryBox");
  showTable.innerHTML = "";
  showSum.innerHTML = "";

  if (!planningItem) {
    el("metaStrip").textContent = "Ana ürün ve parça seçin.";
    destroyChart();
    return;
  }

  const parent = getParent(dataset, planningItem.parentArtNo);
  const opts = collectOpts();
  const result = runMethodWithLeadTime(methodId, planningItem, opts, parent);

  renderMetaStrip(planningItem, parent, result);

  const display = result.display;
  const head = `<tr><th>Ay</th><th>Mamul talep</th><th>Gross requirement (bileşen)</th><th>Planned order release</th></tr>`;
  const body = display.months
    .map((m, i) => {
      const planTag =
        i === display.planningStartIdx ? ' <span class="pill-inline pill-plan">plan</span>' : "";
      const rowClass = i < display.planningStartIdx ? "row-prep" : "";
      return `<tr class="${rowClass}"><td>${m}${planTag}</td><td>${formatNum(display.parentDemand[i])}</td><td>${formatNum(
        display.demand[i]
      )}</td><td><strong>${formatNum(display.receipt[i])}</strong>${receiptNeedHint(display, i)}</td></tr>`;
    })
    .join("");
  showTable.innerHTML = `<div class="table-scroll"><table class="grid zebra tight"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;

  const s = result.summary;
  const invLabel = opts.initialInventory ?? planningItem.targetStock ?? 0;
  showSum.innerHTML = `
    <div class="summary-cards">
      <div class="card"><div class="muted">Başlangıç stoğu (bileşen)</div><div class="big">${formatNum(invLabel)}</div></div>
      <div class="card"><div class="muted">Sipariş / kurulum sayısı</div><div class="big">${s.orderCount}</div></div>
      <div class="card"><div class="muted">Kurulum maliyeti</div><div class="big">${formatNum(s.setupCostTotal)}</div></div>
      <div class="card"><div class="muted">Elde tutma</div><div class="big">${formatNum(s.holdingCostApprox)}</div></div>
      <div class="card card-accent"><div class="muted">Toplam maliyet</div><div class="big">${formatNum(s.totalCostApprox)}</div></div>
      <div class="card"><div class="muted">Yıl sonu stok</div><div class="big">${formatNum(s.closingInventory)}</div></div>
    </div>`;

  renderWaterfall(planningItem, opts, result, methodId);
  updateChartSingle(planningItem, result);
}

function destroyChart() {
  if (chart) {
    chart.destroy();
    chart = null;
  }
}

function chartDefaults() {
  return {
    responsive: true,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { position: "bottom", labels: { boxWidth: 12, font: { family: "'DM Sans', sans-serif" } } },
    },
  };
}

function updateChartSingle(planningItem, result) {
  destroyChart();
  const display = result.display;
  const ctx = el("planChart").getContext("2d");
  chart = new Chart(ctx, {
    type: "bar",
    data: {
      labels: display.months,
      datasets: [
        {
          label: "Bileşen talebi (ihtiyaç ayı)",
          data: display.demand,
          borderWidth: 1,
          borderColor: "#2563eb",
          backgroundColor: "rgba(37,99,235,0.25)",
        },
        {
          label: "Planlanan sipariş/giriş (üretim ayı)",
          data: display.receipt,
          borderWidth: 1,
          borderColor: "#059669",
          backgroundColor: "rgba(5,150,105,0.35)",
        },
      ],
    },
    options: {
      ...chartDefaults(),
      scales: {
        y: { beginAtZero: true, title: { display: true, text: "Adet (bileşen)" } },
        x: { ticks: { maxRotation: 45 }, grid: { display: false } },
      },
    },
  });
}

async function loadSample() {
  const [sampleRes, catalogRes] = await Promise.all([
    fetch("./data/sample.json"),
    fetch("./data/bom-catalog.json"),
  ]);
  if (!sampleRes.ok) throw new Error("Örnek veri bulunamadı");
  const sample = await sampleRes.json();
  const catalog = catalogRes.ok ? await catalogRes.json() : null;
  dataset = mergeCatalogIntoDataset(sample, catalog);
  dataset.months = dataset.months.map(normalizeMonthLabelUi);
  el("dataBadge").textContent = catalog ? "Çalışma dosyası + talep yüklü" : "Örnek veri yüklü";
  renderDatasetSummary();
  renderMainProductOptions();
  renderComponentOptions();
  applyWorkbookMethodCosts(el("mainProductSelect").value, el("methodSelect").value);
  runPlan();
}

function normalizeMonthLabelUi(m) {
  const lower = String(m).toLowerCase();
  const map = {
    ocak: "Ocak",
    şubat: "Şubat",
    mart: "Mart",
    nisan: "Nisan",
    may: "Mayıs",
    haziran: "Haziran",
    temmuz: "Temmuz",
    ağustos: "Ağustos",
    eylül: "Eylül",
    ekim: "Ekim",
    kasım: "Kasım",
    aralık: "Aralık",
  };
  for (const k of Object.keys(map)) {
    if (lower.includes(k)) return map[k];
  }
  return capFirst(String(m));
}

async function onFile(ev) {
  const f = ev.target.files?.[0];
  if (!f) return;
  try {
    const buf = await readFileAsArrayBuffer(f);
    const wb = XLSX.read(buf, { type: "array", cellDates: false });
    dataset = workbookToDataset(wb);
    try {
      const catalogRes = await fetch("./data/bom-catalog.json");
      if (catalogRes.ok) {
        dataset = mergeCatalogIntoDataset(dataset, await catalogRes.json());
      }
    } catch {
      /* katalog yoksa Excel BOM kullanılır */
    }
    dataset.months = dataset.months.map(normalizeMonthLabelUi);
    el("dataBadge").textContent = f.name;
    renderDatasetSummary();
    renderMainProductOptions();
    renderComponentOptions();
    runPlan();
    el("errBox").textContent = "";
  } catch (e) {
    console.error(e);
    el("errBox").textContent = e.message || String(e);
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  buildMethodSelect();
  renderMethodGuide();
  el("methodSelect").addEventListener("change", () => {
    const art = el("mainProductSelect").value;
    applyWorkbookMethodCosts(art, el("methodSelect").value);
    if (dataset) runPlan();
  });
  el("mainProductSelect").addEventListener("change", () => {
    applyWorkbookMethodCosts(el("mainProductSelect").value, el("methodSelect").value);
    renderComponentOptions();
    if (dataset) runPlan();
  });
  el("componentSelect").addEventListener("change", () => runPlan());
  el("initialInv").addEventListener("input", () => {
    if (dataset) runPlan();
  });
  ["orderingCost", "holdingCost"].forEach((id) => {
    el(id).addEventListener("input", () => {
      if (dataset) runPlan();
    });
  });
  el("fileInput").addEventListener("change", onFile);
  el("btnRecalc").addEventListener("click", () => runPlan());

  try {
    await loadSample();
    el("errBox").textContent = "";
  } catch {
    el("errBox").textContent =
      "Örnek veri yüklenemedi — klasörü yerel sunucudan aç (örn. python -m http.server 8090).";
  }
});
