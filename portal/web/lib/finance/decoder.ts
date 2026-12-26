export type Decoder<T> = (value: unknown, path: string) => T;
export type Decoded<D> = D extends Decoder<infer T> ? T : never;

function invalid(path: string): never {
  throw new Error(`Invalid finance data at ${path}`);
}

export const text: Decoder<string> = (value, path) => typeof value === "string" ? value : invalid(path);
export const flag: Decoder<boolean> = (value, path) => typeof value === "boolean" ? value : invalid(path);
export const number: Decoder<number> = (value, path) =>
  typeof value === "number" && Number.isFinite(value) ? value : invalid(path);
export const cents: Decoder<number> = (value, path) =>
  typeof value === "number" && Number.isSafeInteger(value) ? value : invalid(path);
export const date: Decoder<string> = (value, path) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return invalid(path);
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : invalid(path);
};

export function nullable<T>(decode: Decoder<T>): Decoder<T | null> {
  return (value, path) => value === null ? null : decode(value, path);
}

export function optional<T>(decode: Decoder<T>): Decoder<T | undefined> {
  return (value, path) => value === undefined ? undefined : decode(value, path);
}

export function array<T>(decode: Decoder<T>): Decoder<T[]> {
  return (value, path) => Array.isArray(value) ? value.map((item, i) => decode(item, `${path}[${i}]`)) : invalid(path);
}

type Shape = Record<string, Decoder<unknown>>;
type OptionalKeys<S extends Shape> = { [K in keyof S]: undefined extends Decoded<S[K]> ? K : never }[keyof S];
type Shaped<S extends Shape> = { [K in Exclude<keyof S, OptionalKeys<S>>]: Decoded<S[K]> } &
  { [K in OptionalKeys<S>]?: Decoded<S[K]> };

export function object<S extends Shape>(shape: S): Decoder<Shaped<S>> {
  return (value, path) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return invalid(path);
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.entries(shape).map(([key, decode]) =>
      [key, decode(record[key], `${path}.${key}`)])) as Shaped<S>;
  };
}

export function record<T>(decode: Decoder<T>): Decoder<Record<string, T>> {
  return (value, path) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return invalid(path);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item, `${path}.${key}`)]));
  };
}

export function tuple<A, B>(a: Decoder<A>, b: Decoder<B>): Decoder<[A, B]> {
  return (value, path) => Array.isArray(value) && value.length === 2 ?
    [a(value[0], `${path}[0]`), b(value[1], `${path}[1]`)] : invalid(path);
}
