import { useSession } from "@/lib/session";
import { useDrills } from "@/lib/use-drills";
import { createStore } from "./create-store";

export const { Provider: DrillsProvider, useStore: useDrillsStore } = createStore("drills", () => useDrills(useSession().signedOut));
