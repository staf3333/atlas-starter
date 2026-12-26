import { FinanceScreen } from "@/components/finance/finance-screen";
import { SpendingView } from "@/components/finance/spending-view";

export default function Spending() {
  return <FinanceScreen title="Spending" back={{ label: "Finance", fallback: "/finance" }}>{data => <SpendingView data={data} />}</FinanceScreen>;
}
