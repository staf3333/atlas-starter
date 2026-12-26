"use client";
import { useEffect } from "react";

/** Sends the browser straight into the Plaid session that was just started. */
export function GoToPlaid({ url }: { url: string }) {
  useEffect(() => { window.location.replace(url); }, [url]);
  return null;
}
