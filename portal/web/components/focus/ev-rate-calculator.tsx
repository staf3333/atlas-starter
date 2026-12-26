"use client";

import React, { useState } from "react";
import { careerEvRate, MAX_EV_RATE, parseEvInput } from "../../lib/focus/career-ev";
import { MASKED_AMOUNT } from "../../lib/hide-values";
import { usePrivacy } from "../finance/shared/privacy";

export function EvRateCalculator({ currentRate, defaultPrepHours, onApply }: {
  currentRate: number;
  defaultPrepHours: number;
  onApply: (rate: number) => void;
}) {
  const [annual, setAnnual] = useState("");
  const [years, setYears] = useState("");
  const [odds, setOdds] = useState("");
  const [hours, setHours] = useState(String(defaultPrepHours));
  const hidden = Boolean(usePrivacy()?.hidden);

  const rate = careerEvRate({
    annualLift: parseEvInput(annual),
    years: parseEvInput(years),
    passOddsLiftPct: parseEvInput(odds),
    prepHours: parseEvInput(hours)
  });
  const inRange = rate !== null && rate >= 1 && rate <= MAX_EV_RATE;
  const isCurrent = rate === currentRate;

  // Text inputs keep an unfinished calculation from blocking the surrounding Settings form.
  const field = (label: string, value: string, onChange: (next: string) => void, placeholder: string, money = false) => (
    <label className="fc-field">
      {label}
      <input type="text" inputMode="decimal" autoComplete="off" placeholder={placeholder}
        value={money && hidden && value ? MASKED_AMOUNT : value} readOnly={money && hidden}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
    </label>
  );

  return <details className="fc-ev-how">
    <summary>EV Rate Calculator</summary>
    <div className="fc-form-grid">
      {field("Annual after-tax comp lift ($)", annual, setAnnual, "Dollars per year", true)}
      {field("Years horizon", years, setYears, "Years")}
      {field("Expected pass-odds lift (%)", odds, setOdds, "Points, 0–100")}
      {field("Total prep hours", hours, setHours, "Hours")}
    </div>
    <p className="fc-ev-formula">Annual lift × years × pass-odds lift ÷ prep hours</p>
    <div className="fc-ev-calc-result">
      <span role="status">Derived rate <strong>{rate === null ? "—" : hidden ? `${MASKED_AMOUNT}/hr` : `$${rate.toLocaleString("en-US")}/hr`}</strong></span>
      <button type="button" className="fc-header-btn primary" disabled={hidden || !inRange || isCurrent}
        onClick={() => { if (inRange) onApply(rate); }}>{isCurrent ? "Current rate" : "Apply rate"}</button>
    </div>
    <p className="fc-ev-disclaimer">
      {hidden ? "Turn off Hide values to edit or apply dollar amounts." :
        rate !== null && !inRange ? `The rate must be between $1 and $${MAX_EV_RATE.toLocaleString("en-US")} per hour.` :
          "Applying saves the rate immediately. These inputs are not stored."}
    </p>
  </details>;
}
