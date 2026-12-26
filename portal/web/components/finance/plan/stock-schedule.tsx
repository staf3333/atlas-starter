"use client";

import React, { useState } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import { dateLabel, dollars, monthLabel, observationLabel } from "../../../lib/finance/format";
import { rsuEstimates } from "../../../lib/finance/planning";
import { Card, DataTable, Disclosure } from "../shared/ui";
import { Money, usePrivacy } from "../shared/privacy";
import { BarChart } from "../shared/charts";

export function StockSchedule({ data, expanded = false }: { data: FinanceData; expanded?: boolean }) {
  const [input, setInput] = useState("");
  const stock = data.stock, outlook = data.investment_flows.rsu_outlook, privacy = usePrivacy();
  const rsu = rsuEstimates(data);
  let price: number | null = null, error = "";
  try {
    price = dollars(input);
    if (price !== null && (price <= 0 || !Number.isSafeInteger(Math.round(Number(outlook?.all_remaining_shares ?? 0) * price)))) {
      throw new Error("Use a positive, safely representable share price.");
    }
  } catch (caught) { error = caught instanceof Error ? caught.message : "Could not calculate the illustrative value."; }
  const shares = (value: string) => privacy?.hidden ? "•••" : value;
  const effectivePrice = error ? null : (price ?? rsu?.priceCents ?? null);
  const next12 = outlook && rsu && effectivePrice !== null ? rsu.estimate(outlook.next_12_month_shares, effectivePrice) : null;
  if (!stock || !outlook || !rsu) return <Card title="Stock schedule" className="nf-full"><p className="meta">A verified RSU schedule has not been imported.</p></Card>;
  return <Card className="nf-full"><Disclosure title="RSU schedule and vesting reference" defaultOpen={expanded}>
    <h2>{stock.symbol} · {shares(outlook.next_12_month_shares)} gross shares scheduled</h2>
    <p className="meta">Next 12 months · observed {dateLabel(stock.as_of)}. Scheduled shares are unvested, not cash.</p>
    <label>Illustrative share price override ($)<input inputMode="decimal" value={input}
      placeholder={(rsu.priceCents / 100).toFixed(2)}
      onChange={event => setInput(event.target.value)} /></label>
    {error && <p className="warning" role="alert">{error}</p>}
    <p>Est. next 12m: <Money value={next12?.grossValueCents ?? null} /> gross
      {next12?.netValueCents !== null && next12?.netValueCents !== undefined && rsu.withholdingRate !== null && <> · <Money value={next12.netValueCents} /> est. net ({shares(next12.netSharesText ?? "")} shares at {(rsu.withholdingRate * 100).toFixed(1)}% historical withholding)</>}.
      {" "}Default price: <Money value={rsu.priceCents} /> ({rsu.priceSource}, {observationLabel(rsu.priceDate)}).</p>
    <BarChart shares label="Scheduled gross RSU shares" labels={outlook.months.map(row => monthLabel(row.month, true))}
      series={[{ label: "Gross scheduled shares", color: "#bc8cff", sensitive: true,
        values: outlook.months.map(row => Number(row.shares) * 100) }]} />
    <DataTable headers={["Scheduled date", "Award(s)", "Gross shares", "Est. net shares", "Est. net value"]} rows={outlook.vests.map(row => {
      const est = effectivePrice !== null ? rsu.estimate(row.shares, effectivePrice) : null;
      return [dateLabel(row.date), row.grants.join(" / "), shares(row.shares),
        est?.netSharesText ? shares(est.netSharesText) : "Unknown",
        <Money key="value" value={est?.netValueCents ?? null} />];
    })} />
    <Disclosure title="Actual vesting history"><DataTable headers={["Date", "Gross compensation", "Withholding", "Net delivery"]} rows={stock.transactions.map(row =>
      [dateLabel(row.date), <Money key="gross" value={row.gross_cents} />, <Money key="tax" value={row.withholding_cents} />,
        <Money key="net" value={row.net_delivery_value_cents} />])} /></Disclosure>
    <p className="warning">Eligibility, withholding, sales and settlement still matter. A later stock sale is not additional compensation.</p>
  </Disclosure></Card>;
}
