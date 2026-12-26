import { useLocalSearchParams } from "expo-router";
import { FinanceScreen } from "@/components/finance/finance-screen";
import { FlowsView } from "@/components/finance/flows-view";
import { useSession } from "@/lib/session";

export default function Flows() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  const { signedOut } = useSession();
  return <FinanceScreen title="Flows" back={{ label: "Finance", fallback: "/finance" }}>{data => <FlowsView data={data} enabled onSignedOut={signedOut} openBank={open === "bank"} />}</FinanceScreen>;
}
