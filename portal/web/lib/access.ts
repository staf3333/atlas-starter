import "server-only";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { authorized, environmentConfig } from "./auth";

export async function requireOwner(): Promise<void> {
  if (!authorized(await headers(), environmentConfig())) notFound();
}
