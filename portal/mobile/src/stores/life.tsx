import { useSession } from "@/lib/session";
import { useLife } from "@/lib/use-life";
import { createStore } from "./create-store";

export const { Provider: LifeProvider, useStore: useLifeStore } = createStore("life", () => useLife(useSession().signedOut));
