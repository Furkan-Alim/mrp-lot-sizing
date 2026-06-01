/** Çalışma dosyası + bom_tree yapısından türetilmiş katalog. */
import { leadTimeDaysToPlanningMonths } from "./bom.js";

function nodeFromRow(row, parentArtNo, parentDescription) {
  const ltMonths = leadTimeDaysToPlanningMonths(row.leadTimeDays);
  const base = {
    id: `${row.componentCode}-${row.level}-${parentArtNo}`,
    level: row.level,
    componentCode: row.componentCode,
    description: row.description,
    unit: row.unit || "",
    supplyType: row.supplyType || "external",
    leadTimeDays: row.leadTimeDays,
    leadTimeMonths: ltMonths,
    parentDescription,
    parentArtNo,
  };

  if (row.parentLevel) {
    return {
      ...base,
      parentLevel: row.parentLevel,
      unitConsumption: row.unitConsumption,
      bomChain: null,
    };
  }

  return {
    ...base,
    unitConsumption: row.unitConsumption,
    isDirectHemmesta: row.level === "018",
    bomChain: [{ usage: row.unitConsumption, leadTimeMonths: ltMonths, label: row.description }],
  };
}

/**
 * Seviye 020 / 021 dahili üretim + alt kumaş zincirini birleştirir.
 * Talep: mamul × dahili sarf × alt sarf. LT: dahili ay + tedarik ay (6+1=7).
 */
export function resolveBomChains(rows, parentArtNo, parentDescription) {
  const byLevel = new Map(rows.map((r) => [r.level, r]));
  const nodes = [];

  for (const row of rows) {
    if (row.parentLevel) continue;

    const ltParent = leadTimeDaysToPlanningMonths(row.leadTimeDays);
    const child = rows.find((r) => r.parentLevel === row.level);

    if (child && row.supplyType === "internal") {
      const ltChild = leadTimeDaysToPlanningMonths(child.leadTimeDays);
      nodes.push({
        id: `${child.componentCode}-${child.level}-${parentArtNo}`,
        level: child.level,
        componentCode: child.componentCode,
        description: child.description,
        unit: child.unit || "",
        supplyType: "external",
        leadTimeDays: child.leadTimeDays,
        leadTimeMonths: ltParent + ltChild,
        parentDescription,
        parentArtNo,
        parentLevel: row.level,
        internalParentCode: row.componentCode,
        internalParentDescription: row.description,
        isNestedFabric: true,
        unitConsumption: row.unitConsumption * child.unitConsumption,
        bomChain: [
          {
            usage: row.unitConsumption,
            leadTimeMonths: ltParent,
            label: row.description,
            internal: true,
          },
          {
            usage: child.unitConsumption,
            leadTimeMonths: ltChild,
            label: child.description,
            internal: false,
          },
        ],
      });
      nodes.push({
        ...nodeFromRow(row, parentArtNo, parentDescription),
        id: `${row.componentCode}-${row.level}-int-${parentArtNo}`,
        supplyType: "internal",
        bomChain: [{ usage: row.unitConsumption, leadTimeMonths: ltParent, label: row.description, internal: true }],
      });
      continue;
    }

    if (child) continue;
    nodes.push(nodeFromRow(row, parentArtNo, parentDescription));
  }

  return nodes.sort((a, b) => String(a.level).localeCompare(String(b.level), undefined, { numeric: true }));
}

export function catalogToDatasetBom(catalog, parentProducts) {
  const bom = {};
  for (const artNo of Object.keys(catalog.products)) {
    const block = catalog.products[artNo];
    const parentDesc = parentProducts[artNo]?.parentLabel || parentProducts[artNo]?.description || "";
    bom[artNo] = resolveBomChains(block.rows, artNo, parentDesc);
  }
  return bom;
}

export function mergeCatalogIntoDataset(dataset, catalog) {
  if (!catalog?.products) return dataset;
  return {
    ...dataset,
    bomCatalog: catalog,
    bomCatalogVersion: catalog.version,
    bom: catalogToDatasetBom(catalog, dataset.parentProducts || {}),
  };
}

/** Excel çalışma kitabındaki yöntem bazlı S ve H (mamul adedi ölçeğinde). */
export function getWorkbookMethodCosts(catalog, artNo, methodId) {
  const block = catalog?.products?.[artNo];
  return block?.lotSizing?.methodCosts?.[methodId] ?? null;
}
