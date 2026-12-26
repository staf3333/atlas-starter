import { FinanceScreen } from "@/components/finance/finance-screen";
import { TransactionsView } from "@/components/finance/transactions-view";

export default function Transactions() {
  return <FinanceScreen title="Transactions" back={{ label: "Finance", fallback: "/finance" }}>{() => <TransactionsView />}</FinanceScreen>;
}
