import { Binary, Decimal128, Int32, Long, ObjectId } from "mongodb";
import type { JSONSerialized } from "../models/types";

function bsonTag(value: object): string | undefined {
  if ("_bsontype" in value && typeof value._bsontype === "string") {
    return value._bsontype;
  }
  return undefined;
}

function plainNumber(value: { toString: () => string }): number | string {
  const text = value.toString();
  const asNumber = Number(text);
  if (Number.isSafeInteger(asNumber) && String(asNumber) === text) {
    return asNumber;
  }
  return text;
}

function walk(value: unknown, seen: WeakSet<object>, path: string): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (typeof value !== "object") {
    return value;
  }

  if (value instanceof Date || bsonTag(value) === "Date") {
    return (value as Date).toISOString();
  }

  if (value instanceof ObjectId || bsonTag(value) === "ObjectId") {
    return (value as ObjectId).toHexString();
  }

  if (
    value instanceof Long ||
    value instanceof Int32 ||
    value instanceof Decimal128 ||
    bsonTag(value) === "Long" ||
    bsonTag(value) === "Int32" ||
    bsonTag(value) === "Decimal128"
  ) {
    return plainNumber(value as Long | Int32 | Decimal128);
  }

  if (value instanceof Binary || bsonTag(value) === "Binary") {
    return (value as Binary).toString("base64");
  }

  if (seen.has(value)) {
    throw new Error(`Cannot serialize circular structure at ${path}`);
  }

  seen.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item, index) =>
        walk(item, seen, `${path}[${index}]`),
      );
    }

    const output: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const nextPath = path.length === 0 ? key : `${path}.${key}`;
      output[key] = walk((value as Record<string, unknown>)[key], seen, nextPath);
    }
    return output;
  } finally {
    seen.delete(value);
  }
}

export function toPlainJSON<T>(value: T): JSONSerialized<T> {
  return walk(value, new WeakSet(), "") as JSONSerialized<T>;
}
