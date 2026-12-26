"use client";
import { useEffect } from "react";

const IDLE_MS = 5 * 60 * 1000;

/** iOS resumes a home-screen app without reloading; reload after idle so the server can ask for Face ID. */
export default function Relock() {
  useEffect(() => {
    if (!/iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent)) return;
    let hiddenAt = 0;
    const onChange = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt >= IDLE_MS) window.location.reload();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return null;
}
