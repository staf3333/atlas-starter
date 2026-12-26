import { redirect } from "next/navigation";
import { requireOwner } from "../../../lib/access";
import { financeHref } from "../../../lib/finance/navigation";

export default async function Transactions({ searchParams }: {
  searchParams: Promise<{ filter?: string; q?: string; id?: string; section?: string }>;
}) {
  await requireOwner();
  redirect(financeHref({ view: "transactions", ...await searchParams }));
}
