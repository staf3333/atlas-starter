import { createContext, createElement, useContext, type ReactNode } from "react";

/**
 * Turns a data hook into an app-level store: the hook runs once, in a provider near the root, and every screen reads the
 * same instance. Screens that show the same data (Home and its workspace, say) then share one cache, one pending-write
 * queue and one set of optimistic updates, instead of each running their own copy of the hook.
 */
export function createStore<T>(name: string, useValue: () => T) {
  const Context = createContext<{ value: T } | null>(null);
  function Provider({ children }: { children: ReactNode }) {
    const value = useValue();
    return createElement(Context.Provider, { value: { value } }, children);
  }
  function useStore(): T {
    const store = useContext(Context);
    if (!store) throw new Error(`The ${name} store is only available inside the app's data providers`);
    return store.value;
  }
  return { Provider, useStore };
}
