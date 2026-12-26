import { AccountsView } from "@/components/finance/accounts-view";
import { FinanceScreen } from "@/components/finance/finance-screen";

export default function Accounts() {
  return <FinanceScreen title="Accounts" back={{ label: "Finance", fallback: "/finance" }}>{data => <AccountsView data={data} />}</FinanceScreen>;
}
