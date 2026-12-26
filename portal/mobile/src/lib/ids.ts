import { randomUUID } from "expo-crypto";

export const newId = (prefix: string) => `${prefix}-${randomUUID()}`;
