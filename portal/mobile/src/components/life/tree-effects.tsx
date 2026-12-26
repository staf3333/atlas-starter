import { useEffect, type ReactNode } from "react";
import Animated, { Easing, interpolate, useAnimatedProps, useSharedValue, withTiming } from "react-native-reanimated";
import { G, Path } from "react-native-svg";
import { PULSE_EASING, PULSE_KEYFRAMES, PULSE_MS, SPROUT_EASING, SPROUT_MS, pulseDash } from "@/lib/tree-motion";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedG = Animated.createAnimatedComponent(G);

/** A bright dash that travels along `d` once (the web's `lf-pulse`): a short dash, faded in and out, eased along the path. */
export function PulsePath({ d, length, color, width = 3.4 }: { d: string; length: number; color: string; width?: number }) {
  const time = useSharedValue(0);
  const travel = useSharedValue(0);
  useEffect(() => {
    time.value = withTiming(1, { duration: PULSE_MS, easing: Easing.linear });
    travel.value = withTiming(1, { duration: PULSE_MS, easing: Easing.bezier(...PULSE_EASING) });
  }, [time, travel]);
  const { dash, gap, from, to } = pulseDash(length);
  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: from + (to - from) * travel.value,
    opacity: interpolate(time.value, [...PULSE_KEYFRAMES.input], [...PULSE_KEYFRAMES.output])
  }));
  return <AnimatedPath d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeDasharray={[dash, gap]} animatedProps={animatedProps} pointerEvents="none" />;
}

/** Grows its children from nothing to full size (the web's `lf-sprout`). With `animate` false it just renders them. */
export function Sprout({ animate, children }: { animate: boolean; children: ReactNode }) {
  const scale = useSharedValue(animate ? 0 : 1);
  useEffect(() => {
    if (animate) scale.value = withTiming(1, { duration: SPROUT_MS, easing: Easing.bezier(...SPROUT_EASING) });
  }, [animate, scale]);
  const animatedProps = useAnimatedProps(() => ({ transform: [{ scale: scale.value }] }));
  if (!animate) return <G>{children}</G>;
  return <AnimatedG animatedProps={animatedProps}>{children}</AnimatedG>;
}
