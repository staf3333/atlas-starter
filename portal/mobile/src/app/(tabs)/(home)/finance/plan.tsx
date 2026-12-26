import { FinanceScreen } from "@/components/finance/finance-screen";
import { PlanView } from "@/components/finance/plan-view";

export default function Plan() {
  return <FinanceScreen title="Plan" back={{ label: "Finance", fallback: "/finance" }}>{data => <PlanView data={data} />}</FinanceScreen>;
}
