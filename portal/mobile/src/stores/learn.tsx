import { useSession } from "@/lib/session";
import { useLearn } from "@/lib/use-learn";
import { createStore } from "./create-store";

export const { Provider: LearnProvider, useStore: useLearnStore } = createStore("learn", () => useLearn(useSession().signedOut));
