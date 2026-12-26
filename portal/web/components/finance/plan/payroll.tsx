import React from "react";
import type { FinanceData } from "../../../lib/finance/data";
import { dateLabel } from "../../../lib/finance/format";
import { Card, DataTable, Disclosure } from "../shared/ui";
import { Money, PrivateText } from "../shared/privacy";
import { Donut } from "../shared/charts";

export function Payroll({ data, expanded = false }: { data: FinanceData; expanded?: boolean }) {
  const payroll = data.payroll, profile = data.profile;
  if (!payroll) return <Card title="Payroll" className="nf-full"><p className="warning">No verified paystub imported. No zero is assumed.</p></Card>;
  const segments = payroll.check_segments;
  const remaining = profile.deferral_limit_cents === null ? null :
    Math.max(0, profile.deferral_limit_cents - payroll.pretax_401k.ytd_cents);
  return <Card className="nf-full"><Disclosure title="Payroll and contribution reference" defaultOpen={expanded}>
    <div className="nf-grid">
      <div className="nf-half"><h2>One paycheck, reconciled</h2><p className="meta">{dateLabel(payroll.period_start)} to {dateLabel(payroll.period_end)} · advice {dateLabel(payroll.advice_date)}</p>
        <Donut rows={segments} label="Gross paycheck" />
        <DataTable headers={["Channel", "Current check"]} rows={segments.map(row => [row.name, <Money key="amount" value={row.value_cents} />])} />
      </div>
      <div className="nf-half"><h2>Current-check equivalents</h2><div className="nf-list">
        <div><span>Annualized base salary</span><Money value={profile.annual_base_cents} /></div>
        <div><span>Net this check</span><Money value={profile.net_check_cents} /></div>
        <div><span>Monthly cash equivalent</span><Money value={profile.monthly_cash_cents} /></div>
        <div><span>Employee investing / check</span><Money value={payroll.employee_payroll_allocations_current_cents} /></div>
        <div><span>Employer match / check</span><Money value={payroll.employer_401k_match.current_cents} /></div>
        <div><span>Pre-tax 401(k) YTD</span><Money value={payroll.pretax_401k.ytd_cents} /></div>
        <div><span>Remaining recorded elective limit</span><Money value={remaining} /></div>
      </div><p className="warning">Caps and bonuses change take-home pay. Employer match is retirement wealth, not checking cash.</p>
        <Disclosure title="Election verification"><p className="nf-context"><PrivateText>{profile.retirement_election_note || "Not verified."}</PrivateText></p></Disclosure>
      </div>
    </div>
    <Disclosure title="Paystub caveats"><ul>{payroll.limits_and_caveats.map(note => <li key={note}><PrivateText>{note}</PrivateText></li>)}</ul></Disclosure>
  </Disclosure></Card>;
}
