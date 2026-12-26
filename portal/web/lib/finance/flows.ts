import type { CategoryGroup } from "../review";
import type { FinanceData, HistoricalPeriod } from "./data";
import { categoryGroup } from "./spending";
import { COLORS } from "./format";

export type FlowNode = { id: string; label: string; column: number; color: string; external?: boolean; categories?: string[] };
export type FlowLink = { source: string; target: string; value: number };
export type FlowModel = { nodes: FlowNode[]; links: FlowLink[]; gross: number; months: number; fromSavings: number; sold: number; basis?: string };
export type MobileFlowItem = {
  id: string;
  label: string;
  value: number;
  percentOfBasis: number;
  share: number;
  color: string;
  external?: boolean;
  categories?: string[];
  children?: MobileFlowItem[];
};
export type MobileFlowStage = {
  id: string;
  step: number;
  title: string;
  total: number;
  percentOfBasis: number;
  items: MobileFlowItem[];
  additions?: MobileFlowItem[];
};
export type MobileFlowModel = {
  kind: "budget" | "bank";
  basis: string;
  basisTotal: number;
  stages: MobileFlowStage[];
};

export function budgetFlows(period: HistoricalPeriod, catalog: CategoryGroup[]): FlowModel | null {
  const verified = period.payroll_investments;
  if (!verified) return null;
  const pay = verified.budget, totals = period.totals_cents;
  const postPayrollNet = period.live?.post_cutoff_payroll_cash_cents ?? 0;
  if (!Number.isSafeInteger(postPayrollNet) || postPayrollNet < 0) {
    throw new Error("Post-paystub payroll cash must be a nonnegative integer.");
  }
  if (period.categories.reduce((n, row) => n + row.value_cents, 0) !== totals.spending ||
      period.purchases.reduce((n, row) => n + row.amount_cents, 0) !== totals.spending) {
    throw new Error("Historical categories and purchases do not reconcile to spending.");
  }
  const channels = new Map(verified.rows.map(row => [row.name, row.value_cents]));
  const channel = (name: string) => {
    const value = channels.get(name);
    if (value === undefined) throw new Error(`Verified payroll channel is missing: ${name}`);
    return value;
  };
  const retirement = channel("Employee 401(k)"), hsa = channel("Employee HSA");
  const espp = channel("ESPP contributions before share purchase/sales");
  const match = channel("Employer 401(k) match"), employerHsa = channel("Employer HSA");
  const keptRsu = pay.rsu_gross - pay.rsu_withholding, shares = espp + keptRsu;
  const otherPay = pay.gross - pay.salary - pay.bonus - pay.rsu_gross;
  const otherDeductions = pay.gross - pay.taxes - retirement - hsa - shares - pay.net;
  if (otherPay < 0 || keptRsu < 0 || pay.tax_lines.reduce((n, row) => n + row.value_cents, 0) !== pay.taxes) {
    throw new Error("Verified payroll earnings, withholding or tax lines do not reconcile.");
  }
  const credits = -period.categories.filter(row => row.value_cents < 0).reduce((n, row) => n + row.value_cents, 0);
  const groups = [...new Set(period.categories.filter(row => row.value_cents > 0)
    .map(row => categoryGroup(row.name, catalog)))].map(name => {
    const categories = period.categories.filter(row => row.value_cents > 0 && categoryGroup(row.name, catalog) === name);
    return { name, color: COLORS[Math.max(0, catalog.findIndex(group => group.name === name)) % COLORS.length], categories,
      total: categories.reduce((n, row) => n + row.value_cents, 0) };
  }).sort((a, b) => b.total - a.total);
  const living = groups.reduce((n, group) => n + group.total, 0);
  const payCredits = Math.max(0, -otherDeductions), benefits = Math.max(0, otherDeductions);
  // Net pay already includes payroll credits; their separate source must not count them twice.
  const verifiedNetIncome = pay.net + shares;
  const netIncome = verifiedNetIncome + postPayrollNet;
  const rewardUsed = Math.min(credits, living), rewardExcess = credits - rewardUsed;
  const needs = living - rewardUsed + totals.debt_service + totals.extra_taxes;
  const fromSavings = Math.max(0, needs - netIncome), incomeSaved = Math.max(0, netIncome - needs);
  const sold = Math.min(Math.max(0, needs - (pay.net + postPayrollNet)), shares), held = Math.min(incomeSaved, shares - sold);
  const saved = incomeSaved + rewardExcess;
  const loanFromIncome = Math.min(totals.debt_service, netIncome);
  const taxFromIncome = Math.min(totals.extra_taxes, netIncome - loanFromIncome);
  const livingFromIncome = netIncome - loanFromIncome - taxFromIncome - incomeSaved;
  const nodes: FlowNode[] = [], links: FlowLink[] = [];
  const node = (id: string, label: string, column: number, color: string, external = false, categories?: string[]) =>
    nodes.push({ id, label, column, color, external, categories });
  const link = (source: string, target: string, value: number) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("Budget contains a negative or invalid allocation.");
    if (value > 0) links.push({ source, target, value });
  };
  node("salary", "Salary", 0, "#3fb950"); node("bonus", "Bonus", 0, "#56d364");
  node("rsu", "RSU vests", 0, "#2ea043"); node("otherpay", "Other pay", 0, "#7ee787");
  node("gross", period.live ? "Verified gross pay" : "Gross pay", 1, "#58a6ff");
  node("postpay", "Post-paystub net pay (Plaid)", 1, "#3ecf8e", true);
  node("credits", "Pay credits", 2, "#7ee787", true);
  node("match", "Employer 401(k) match", 2, "#7ee787", true); node("erhsa", "Employer HSA", 2, "#7ee787", true);
  node("pretax", "Pre-tax benefits", 2, "#d29922"); node("netinc", "Net income", 2, "#39c5cf");
  node("taxes", "Taxes", 2, "#f85149"); node("rewards", "Card rewards & credits", 2, "#7ee787", true);
  node("fromsav", "From savings", 2, "#e3b341", true);
  node("k401", "401(k)", 3, "#3fb950"); node("hsa", "HSA", 3, "#56d364");
  node("benefits", "Benefits & insurance", 3, "#8b949e"); node("savings", "Savings", 3, "#a371f7");
  node("living", "Living expenses", 3, "#db61a2"); node("loan", "Student loan", 3, "#db6d28");
  node("taxbill", "Extra tax payments", 3, "#ff7b72"); node("retire", "Retirement", 4, "#3fb950");
  node("held", "ESPP + RSU shares kept", 4, "#bc8cff"); node("cash", "Left in cash", 4, "#a5d6ff");
  link("salary", "gross", pay.salary); link("bonus", "gross", pay.bonus);
  link("rsu", "gross", pay.rsu_gross); link("otherpay", "gross", otherPay);
  link("gross", "pretax", retirement + hsa + benefits); link("gross", "taxes", pay.taxes);
  link("gross", "netinc", verifiedNetIncome - payCredits); link("credits", "netinc", payCredits);
  link("postpay", "netinc", postPayrollNet);
  link("pretax", "k401", retirement); link("pretax", "hsa", hsa); link("pretax", "benefits", benefits);
  link("match", "k401", match); link("erhsa", "hsa", employerHsa);
  link("k401", "retire", retirement + match); link("hsa", "retire", hsa + employerHsa);
  for (const [i, row] of pay.tax_lines.entries()) {
    node(`tax-${i}`, row.name, 3, COLORS[(i + 3) % COLORS.length]); link("taxes", `tax-${i}`, row.value_cents);
  }
  link("netinc", "savings", incomeSaved); link("rewards", "savings", rewardExcess);
  link("netinc", "living", livingFromIncome); link("netinc", "loan", loanFromIncome);
  link("netinc", "taxbill", taxFromIncome); link("rewards", "living", rewardUsed);
  link("fromsav", "loan", totals.debt_service - loanFromIncome);
  link("fromsav", "taxbill", totals.extra_taxes - taxFromIncome);
  link("fromsav", "living", living - rewardUsed - livingFromIncome);
  link("savings", "held", held); link("savings", "cash", saved - held);
  for (const [i, group] of groups.entries()) {
    node(`group-${i}`, group.name, 4, group.color, false, group.categories.map(row => row.name));
    link("living", `group-${i}`, group.total);
    if (group.categories.length === 1 && group.categories[0].name === group.name) continue;
    for (const [j, row] of group.categories.entries()) {
      node(`category-${i}-${j}`, row.name, 5, group.color, false, [row.name]);
      link(`group-${i}`, `category-${i}-${j}`, row.value_cents);
    }
  }
  assertFlowBalance({ nodes, links });
  return {
    nodes, links, gross: pay.gross + postPayrollNet, months: period.months.length, fromSavings, sold,
    basis: postPayrollNet > 0 ? "captured pay" : "gross pay"
  };
}

export function slicePeriodMonths(period: HistoricalPeriod, monthCount: number): HistoricalPeriod {
  if (monthCount >= period.months.length || monthCount <= 0) return period;
  const months = period.months.slice(0, monthCount);
  const lastMonth = months.at(-1)!.month;
  const purchases = period.purchases.filter(row => row.date.slice(0, 7) <= lastMonth);
  const byCategory = new Map<string, number>();
  for (const row of purchases) byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + row.amount_cents);
  const categories = [...byCategory.entries()]
    .map(([name, value_cents]) => ({ name, value_cents }))
    .sort((a, b) => b.value_cents - a.value_cents);
  const sumMonth = (field: "spending" | "payroll_cash" | "asset_receipts" | "debt_service") =>
    months.reduce((n, row) => n + (row[field] ?? 0), 0);
  const [y, m] = lastMonth.split("-").map(Number);
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const live = period.live?.verified_through && end <= period.live.verified_through ? null : period.live;
  return {
    ...period, end, months, categories, purchases, live,
    totals_cents: {
      ...period.totals_cents,
      spending: sumMonth("spending"),
      payroll_cash: sumMonth("payroll_cash"),
      asset_receipts: sumMonth("asset_receipts"),
      debt_service: sumMonth("debt_service")
    }
  };
}

export function comparisonPeriods(history: NonNullable<FinanceData["history_flows"]>, selectedKey: string): {
  before: HistoricalPeriod; after: HistoricalPeriod; isYtd: boolean; hasChannelTotals: boolean;
} | null {
  const periods = history.periods, selected = periods[selectedKey];
  const ytdKey = Object.keys(periods).find(name => periods[name]?.live != null)
    ?? Object.keys(periods).find(name => name.endsWith("_ytd"));
  const ytd = ytdKey ? periods[ytdKey] : undefined;
  const compareYtd = (target: HistoricalPeriod) => {
    const priorFull = periods[`${target.year - 1}_full`];
    const priorYtd = periods[`${target.year - 1}_ytd`];
    const priorMatched = periods[`${target.year - 1}_matched`];
    const prior = priorFull && priorFull.months.length >= target.months.length ? priorFull :
      priorYtd && priorYtd.months.length >= target.months.length ? priorYtd :
      priorMatched && priorMatched.months.length >= target.months.length ? priorMatched : null;
    if (!prior) return null;
    const before = slicePeriodMonths(prior, target.months.length);
    const hasChannelTotals = before.months.length === prior.months.length ||
      before.months.every(row => row.payroll_cash !== undefined && row.asset_receipts !== undefined && row.debt_service !== undefined);
    return { before, after: target, isYtd: true, hasChannelTotals };
  };
  if (selected?.live || (ytdKey && selectedKey === ytdKey)) {
    const match = selected ? compareYtd(selected) : null;
    if (match) return match;
  }
  if (selected && ytd && selectedKey === `${selected.year}_full` && ytd.year === selected.year + 1) {
    const match = compareYtd(ytd);
    if (match) return match;
  }
  const before = periods["2025_matched"], after = periods["2026_matched"];
  if (before && after) return { before, after, isYtd: false, hasChannelTotals: true };
  return null;
}

export function assertFlowBalance(model: Pick<FlowModel, "nodes" | "links">) {
  for (const node of model.nodes) {
    const incoming = model.links.filter(link => link.target === node.id).reduce((n, link) => n + link.value, 0);
    const outgoing = model.links.filter(link => link.source === node.id).reduce((n, link) => n + link.value, 0);
    if (incoming && outgoing && incoming !== outgoing) throw new Error(`Cash-flow node does not balance: ${node.label}`);
  }
}

export function bankFlows(period: HistoricalPeriod): FlowModel {
  const sources = period.bank_sources.reduce((n, row) => n + row.value_cents, 0);
  if (sources !== period.bank_uses.reduce((n, row) => n + row.value_cents, 0)) throw new Error("Bank receipts and uses do not balance.");
  const nodes: FlowNode[] = [{ id: "bank", label: "Observed bank cash", column: 1, color: "#58a6ff" }];
  const links: FlowLink[] = [];
  period.bank_sources.forEach((row, i) => {
    nodes.push({ id: `source-${i}`, label: row.name, column: 0, color: COLORS[i % COLORS.length] });
    if (row.value_cents > 0) links.push({ source: `source-${i}`, target: "bank", value: row.value_cents });
  });
  period.bank_uses.forEach((row, i) => {
    nodes.push({ id: `use-${i}`, label: row.name, column: 2, color: COLORS[i % COLORS.length] });
    if (row.value_cents > 0) links.push({ source: "bank", target: `use-${i}`, value: row.value_cents });
  });
  return { nodes, links, gross: sources, months: period.months.length, fromSavings: 0, sold: 0 };
}

export function layoutFlow(model: FlowModel, categories: boolean, divisor: number) {
  if (!Number.isFinite(divisor) || divisor <= 0) throw new Error("Invalid cash-flow period length.");
  const nodes = model.nodes.filter(node => categories || node.column < 5).map(node => ({
    ...node, value: 0, x: 0, y: 0, height: 0, incomingOffset: 0, outgoingOffset: 0
  }));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const links = model.links.filter(link => byId.has(link.source) && byId.has(link.target)).map(link =>
    ({ ...link, value: link.value / divisor, height: 0, y0: 0, y1: 0 }));
  for (const node of nodes) node.value = Math.max(
    links.filter(link => link.source === node.id).reduce((n, link) => n + link.value, 0),
    links.filter(link => link.target === node.id).reduce((n, link) => n + link.value, 0)
  );
  const used = nodes.filter(node => node.value > 0);
  const columns = Math.max(1, ...used.map(node => node.column)) + 1, width = columns > 3 ? 1320 : 1000;
  const scale = Math.min(...Array.from({ length: columns }, (_, i) => {
    const column = used.filter(node => node.column === i), total = column.reduce((n, node) => n + node.value, 0);
    return total ? Math.max(100, 620 - column.length * 16) / total : Infinity;
  }));
  let height = 0;
  for (let i = 0; i < columns; i++) {
    let y = 24;
    for (const node of used.filter(node => node.column === i)) {
      node.height = Math.max(2, node.value * scale); node.y = y + Math.max(0, (30 - node.height) / 2);
      node.x = 180 + i * (width - 380) / Math.max(1, columns - 1);
      y += Math.max(30, node.height) + 16;
    }
    height = Math.max(height, y);
  }
  for (const link of [...links].sort((a, b) => byId.get(a.target)!.y - byId.get(b.target)!.y)) {
    const source = byId.get(link.source)!;
    link.height = link.value * scale; link.y0 = source.y + source.outgoingOffset; source.outgoingOffset += link.height;
  }
  for (const link of [...links].sort((a, b) => byId.get(a.source)!.y - byId.get(b.source)!.y)) {
    const target = byId.get(link.target)!;
    link.y1 = target.y + target.incomingOffset; target.incomingOffset += link.height;
  }
  return { nodes: used, links, byId, width, height: height + 24 };
}

export function buildMobileFlowStages(model: FlowModel, categories = false, divisor = 1): MobileFlowModel {
  if (!Number.isFinite(divisor) || divisor <= 0) throw new Error("Invalid cash-flow period length.");
  const byId = new Map(model.nodes.map(node => [node.id, node]));
  const incomingLinks = (id: string) => model.links.filter(link => link.target === id && link.value > 0);
  const outgoingLinks = (id: string) => model.links.filter(link => link.source === id && link.value > 0);
  const sumIncoming = (id: string) => incomingLinks(id).reduce((n, link) => n + link.value, 0);
  const sumOutgoing = (id: string) => outgoingLinks(id).reduce((n, link) => n + link.value, 0);
  const pctOfBasis = (raw: number) => model.gross > 0 ? (raw / model.gross) * 100 : 0;
  const makeItem = (node: FlowNode, raw: number, stageRaw: number, children?: MobileFlowItem[]): MobileFlowItem => ({
    id: node.id,
    label: node.label,
    value: raw / divisor,
    percentOfBasis: pctOfBasis(raw),
    share: stageRaw > 0 ? (raw / stageRaw) * 100 : 0,
    color: node.color,
    ...(node.external ? { external: true } : {}),
    ...(node.categories ? { categories: node.categories } : {}),
    ...(children && children.length > 0 ? { children } : {})
  });
  const childItems = (parentId: string, sortDesc = false) => {
    const links = outgoingLinks(parentId);
    const ordered = sortDesc ? [...links].sort((a, b) => b.value - a.value) : links;
    const total = ordered.reduce((n, link) => n + link.value, 0);
    return ordered.flatMap(link => {
      const node = byId.get(link.target);
      return node ? [makeItem(node, link.value, total)] : [];
    });
  };
  const externalItems = (ids: string[]) => ids.flatMap(id => {
    const node = byId.get(id), raw = sumOutgoing(id);
    return node && raw > 0 ? [makeItem(node, raw, raw)] : [];
  });

  const isBudget = byId.has("gross");
  const basis = model.basis ?? (isBudget ? "gross pay" : "routed bank cash");
  const rawStages: Omit<MobileFlowStage, "step">[] = [];

  if (isBudget) {
    const incomeLinks = [...incomingLinks("gross"), ...outgoingLinks("postpay")];
    const incomeTotal = incomeLinks.reduce((n, link) => n + link.value, 0);
    const hasPostPay = sumOutgoing("postpay") > 0;
    const incomeItems = incomeLinks.flatMap(link => {
      const node = byId.get(link.source);
      return node ? [makeItem(node, link.value, incomeTotal)] : [];
    });
    if (incomeItems.length > 0) {
      rawStages.push({
        id: "income",
        title: hasPostPay ? "Captured income" : "Income sources",
        total: incomeTotal / divisor,
        percentOfBasis: pctOfBasis(incomeTotal),
        items: incomeItems
      });
    }

    const allocationEntries = (["netinc", "taxes", "pretax"] as const).flatMap(id => {
      const node = byId.get(id), raw = sumIncoming(id);
      return node && raw > 0 ? [{ node, raw }] : [];
    });
    const allocationTotal = allocationEntries.reduce((n, entry) => n + entry.raw, 0);
    const allocationAdditions = externalItems(["credits", "match", "erhsa"]);
    if (allocationEntries.length > 0) {
      rawStages.push({
        id: "allocation",
        title: "Primary allocation",
        total: allocationTotal / divisor,
        percentOfBasis: pctOfBasis(allocationTotal),
        items: allocationEntries.map(({ node, raw }) => {
          const children = node.id === "taxes" ? childItems("taxes", true) :
            node.id === "pretax" ? childItems("pretax", false) : undefined;
          return makeItem(node, raw, allocationTotal, children);
        }),
        ...(allocationAdditions.length > 0 ? { additions: allocationAdditions } : {})
      });
    }

    const routingEntries = (["living", "savings", "loan", "taxbill"] as const).flatMap(id => {
      const node = byId.get(id), raw = sumIncoming(id);
      return node && raw > 0 ? [{ node, raw }] : [];
    });
    const routingTotal = routingEntries.reduce((n, entry) => n + entry.raw, 0);
    const routingAdditions = externalItems(["fromsav", "rewards"]);
    if (routingEntries.length > 0) {
      rawStages.push({
        id: "routing",
        title: "Net income routing",
        total: routingTotal / divisor,
        percentOfBasis: pctOfBasis(routingTotal),
        items: routingEntries.map(({ node, raw }) => {
          const children = node.id === "savings" ? childItems("savings", false) : undefined;
          return makeItem(node, raw, routingTotal, children);
        }),
        ...(routingAdditions.length > 0 ? { additions: routingAdditions } : {})
      });
    }

    const groupLinks = outgoingLinks("living");
    const livingTotal = groupLinks.reduce((n, link) => n + link.value, 0);
    const livingItems = groupLinks.flatMap(link => {
      const node = byId.get(link.target);
      if (!node) return [];
      const children = categories ? childItems(node.id, true) : undefined;
      return [makeItem(node, link.value, livingTotal, children)];
    });
    if (livingItems.length > 0) {
      rawStages.push({
        id: "living",
        title: "Living expenses by category",
        total: livingTotal / divisor,
        percentOfBasis: pctOfBasis(livingTotal),
        items: livingItems
      });
    }
  } else {
    const sourceLinks = incomingLinks("bank");
    const sourceTotal = sourceLinks.reduce((n, link) => n + link.value, 0);
    const sourceItems = sourceLinks.flatMap(link => {
      const node = byId.get(link.source);
      return node ? [makeItem(node, link.value, sourceTotal)] : [];
    });
    if (sourceItems.length > 0) {
      rawStages.push({
        id: "bank-sources",
        title: "Receipts & net draws",
        total: sourceTotal / divisor,
        percentOfBasis: pctOfBasis(sourceTotal),
        items: sourceItems
      });
    }

    const useLinks = outgoingLinks("bank");
    const useTotal = useLinks.reduce((n, link) => n + link.value, 0);
    const useItems = useLinks.flatMap(link => {
      const node = byId.get(link.target);
      return node ? [makeItem(node, link.value, useTotal)] : [];
    });
    if (useItems.length > 0) {
      rawStages.push({
        id: "bank-uses",
        title: "Uses & net increases",
        total: useTotal / divisor,
        percentOfBasis: pctOfBasis(useTotal),
        items: useItems
      });
    }
  }

  return {
    kind: isBudget ? "budget" : "bank",
    basis,
    basisTotal: model.gross / divisor,
    stages: rawStages.map((stage, index) => ({ ...stage, step: index + 1 }))
  };
}
