import { redirect } from "next/navigation";
import { requireOwner } from "../../../lib/access";

export default async function Connections({ searchParams }: {
  searchParams: Promise<{ error?: string; cancelled?: string; go?: string }>;
}) {
  await requireOwner();
  const params = new URLSearchParams({ tab: "settings", ...await searchParams });
  redirect(`/finance?${params}`);
}
