import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/** iOS "Reduce Motion", live. The web app switches every animation off for it, and so does the tree. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReduce(value); }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => { alive = false; subscription.remove(); };
  }, []);
  return reduce;
}
