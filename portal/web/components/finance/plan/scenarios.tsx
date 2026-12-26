"use client";

import React, { useState } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import { scenarioSeries } from "../../../lib/finance/planning";
import { COLORS } from "../../../lib/finance/format";
import { Card, DataTable, Disclosure } from "../shared/ui";
import { Money } from "../shared/privacy";
import { LineChart } from "../shared/charts";

const SCENARIO_LINE_COLORS = ["var(--chart-2)", "var(--signal)", "var(--positive)"];

export function Scenarios({ data, expanded = false }: { data: FinanceData; expanded?: boolean }) {
  const [monthly, setMonthly] = useState(""), [years, setYears] = useState("");
  let result: ReturnType<typeof scenarioSeries>;
  try { result = scenarioSeries(data, monthly, years); } catch (caught) {
    result = { error: caught instanceof Error ? caught.message : "The scenario could not be calculated.", series: [] };
  }
  const lines = result.series.map((series, i) => ({ name: `${series.rate}% assumed return`,
    color: SCENARIO_LINE_COLORS[i] ?? COLORS[i % COLORS.length],
    points: series.points.map(point => {
      const date = new Date(`${data.snapshot.date}T12:00:00Z`);
      date.setUTCFullYear(date.getUTCFullYear() + point.year);
      return { date: date.toISOString().slice(0, 10), value: point.value };
    }) }));
  return <Card className="nf-full"><Disclosure title="Hypothetical wealth scenarios" defaultOpen={expanded}>
    <p className="warning">A growth sandbox—not a calibrated tax, career or savings forecast. Inputs are temporary.</p>
    <div className="nf-input-grid">
      <label>Net new invested additions / month ($)<input inputMode="decimal" value={monthly}
        onChange={event => setMonthly(event.target.value)} /></label>
      <label>Years<input inputMode="numeric" value={years} onChange={event => setYears(event.target.value)} /></label>
      <button type="button" onClick={() => setMonthly("0")}>No new additions</button>
    </div>
    {result.error && <p className="warning" role="status">{result.error}</p>}
    {!!lines.length && <>
      <div className="nf-chart-frame">
        <LineChart points={lines[0].points} lines={lines} label="Hypothetical investment growth" goal={data.profile.goal_cents} />
      </div>
      <div className="nf-legend">{lines.map(line => <span key={line.name}><i style={{ background: line.color }} />{line.name}</span>)}</div>
      <DataTable headers={["Assumed return", "Modeled net worth at horizon", "Recorded-goal gap"]} rows={result.series.map(series => {
        const end = series.points.at(-1)!.value;
        return [`${series.rate}%`, <Money key="end" value={end} />, data.profile.goal_cents === null ? "No goal recorded" :
          <Money key="gap" value={data.profile.goal_cents - end} />];
      })} />
    </>}
    {"assumptions" in data.scenario_model && <Disclosure title="Model assumptions"><ul>
      {data.scenario_model.assumptions.map(note => <li key={note}>{note}</li>)}</ul></Disclosure>}
  </Disclosure></Card>;
}
