import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const app = new URL("../src/app/", import.meta.url).pathname;
const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
});

/** The URL a route file answers to: group folders such as (tabs) and (home) are not part of it. */
export function urlOf(file: string): string | null {
  const parts = relative(app, file).replace(/\.tsx?$/, "").split(sep).filter(part => !/^\(.*\)$/.test(part));
  if (parts.at(-1)?.startsWith("_")) return null;
  if (parts.at(-1) === "index") parts.pop();
  return `/${parts.join("/")}`;
}

export const routeFiles = () => walk(app);
export const routes = () => routeFiles().map(urlOf).filter((url): url is string => url !== null).sort();
