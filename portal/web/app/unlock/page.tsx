import { requireOwner } from "../../lib/access";
import { passkeys, safeNext, unlockSecret } from "../../lib/unlock";
import UnlockPanel from "../../components/unlock-panel";
import { AtlasBrandMark } from "../../components/app-icon";

export const dynamic = "force-dynamic";

export default async function Unlock({ searchParams }: { searchParams: Promise<{ next?: string; setup?: string }> }) {
  await requireOwner();
  const params = await searchParams;
  const configured = Boolean(unlockSecret());
  const mode = !configured ? "off" : params.setup === "1" || !passkeys().length ? "setup" : "unlock";
  return <main className="unlock">
    <div className="unlock-card">
      <div className="unlock-mark" aria-hidden="true"><AtlasBrandMark size={56} /></div>
      <h1>Atlas</h1>
      <UnlockPanel mode={mode} next={safeNext(params.next)} />
    </div>
  </main>;
}
