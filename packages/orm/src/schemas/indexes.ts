import type { SchemaDefinition } from "./defineSchema";
import { formatIndexField, parseIndexField } from "./indexKey";
import type { IndexQuery, MonkkoField, SchemaIndex } from "./types";

/**
 * Build a compound index from the query it should serve.
 * Equality fields lead, then the sort, then range fields.
 * MongoDB can use a field only when the query also uses every field before it.
 */
export function defineIndex(query: IndexQuery): SchemaIndex {
  const keys: string[] = [];
  const seen = new Set<string>();

  const add = (key: string, allowDescending: boolean) => {
    if (!allowDescending && key.startsWith("-")) {
      throw new Error(
        `"${key}" is descending. Put it in sort. Equality and range fields are plain names.`,
      );
    }
    const parsed = parseIndexField(key);
    if (seen.has(parsed.field)) {
      throw new Error(
        `Index field "${parsed.field}" is listed more than once. Each field can appear only once, and earlier fields are the prefix.`,
      );
    }
    seen.add(parsed.field);
    keys.push(formatIndexField(parsed.field, parsed.direction));
  };

  for (const field of query.equality ?? []) {
    add(field, false);
  }
  for (const field of query.sort ?? []) {
    add(field, true);
  }
  for (const field of query.range ?? []) {
    add(field, false);
  }

  if (keys.length === 0) {
    throw new Error("An index needs at least one field");
  }

  return {
    keys,
    ...(query.unique ? { unique: true } : {}),
    ...(query.sparse ? { sparse: true } : {}),
    ...(query.name ? { name: query.name } : {}),
  };
}

/**
 * Indexes implied by field flags and `schema.indexes`.
 * Field-level `unique` wins over `index` on the same path.
 * Optional unique fields are sparse so omitted values do not collide,
 * and equality lookups still use the index.
 * A non-unique index that is a prefix of a longer one is rejected.
 */
export function schemaIndexes(schema: SchemaDefinition): SchemaIndex[] {
  const indexes: SchemaIndex[] = [];
  collectFieldIndexes(schema.fields, "", false, indexes);

  for (const index of schema.indexes ?? []) {
    indexes.push({
      keys: normalizeKeys(schema.name, index.keys),
      ...(index.unique ? { unique: true } : {}),
      ...(index.sparse ? { sparse: true } : {}),
      ...(index.name ? { name: index.name } : {}),
    });
  }

  return rejectRedundantPrefixes(schema.name, dedupeIndexes(schema.name, indexes));
}

function collectFieldIndexes(
  fields: Record<string, MonkkoField>,
  prefix: string,
  parentAllowsMissing: boolean,
  into: SchemaIndex[],
): void {
  for (const [name, field] of Object.entries(fields)) {
    const path = prefix.length > 0 ? `${prefix}.${name}` : name;
    const allowsMissing = parentAllowsMissing || fieldAllowsMissing(field);

    if (field.unique === true) {
      into.push({
        keys: [path],
        unique: true,
        ...(allowsMissing ? { sparse: true } : {}),
      });
    } else if (field.index === true) {
      into.push({ keys: [path] });
    }

    if (field.type === "object") {
      collectFieldIndexes(field.schema, path, allowsMissing, into);
    }
  }
}

function fieldAllowsMissing(field: MonkkoField): boolean {
  if (field.optional === true) {
    return true;
  }
  if (field.required === true) {
    return false;
  }
  return true;
}

function dedupeIndexes(schemaName: string, indexes: SchemaIndex[]): SchemaIndex[] {
  const byKey = new Map<string, SchemaIndex>();

  for (const index of indexes) {
    const key = indexKey(index);
    const previous = byKey.get(key);
    if (!previous) {
      byKey.set(key, index);
      continue;
    }

    const uniqueChanged = (previous.unique === true) !== (index.unique === true);
    const sparseChanged = (previous.sparse === true) !== (index.sparse === true);
    if (uniqueChanged || sparseChanged) {
      throw new Error(
        `Schema "${schemaName}" has conflicting indexes on ${formatKeys(index)}`,
      );
    }

    if (index.name && index.name !== previous.name) {
      byKey.set(key, { ...previous, name: index.name });
    }
  }

  return [...byKey.values()];
}

function normalizeKeys(schemaName: string, keys: readonly string[]): string[] {
  if (keys.length === 0) {
    throw new Error(`Schema "${schemaName}" has an index with no fields`);
  }

  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const parsed = parseIndexField(key);
    if (seen.has(parsed.field)) {
      throw new Error(
        `Schema "${schemaName}" lists "${parsed.field}" more than once in one index. Each field can appear only once, and earlier fields are the prefix.`,
      );
    }
    seen.add(parsed.field);
    normalized.push(formatIndexField(parsed.field, parsed.direction));
  }
  return normalized;
}

function rejectRedundantPrefixes(schemaName: string, indexes: SchemaIndex[]): SchemaIndex[] {
  for (const shorter of indexes) {
    if (shorter.unique === true) {
      continue;
    }
    for (const longer of indexes) {
      if (shorter === longer || !isRedundantPrefix(shorter, longer)) {
        continue;
      }
      throw new Error(
        `Schema "${schemaName}" index ${formatKeys(shorter)} is redundant. Leading fields of ${formatKeys(longer)} already serve those queries. Remove the shorter index.`,
      );
    }
  }
  return indexes;
}

function isRedundantPrefix(shorter: SchemaIndex, longer: SchemaIndex): boolean {
  if (longer.sparse === true && shorter.sparse !== true) {
    return false;
  }
  if (shorter.keys.length === 0 || shorter.keys.length >= longer.keys.length) {
    return false;
  }
  for (let i = 0; i < shorter.keys.length; i++) {
    const left = shorter.keys[i];
    const right = longer.keys[i];
    if (!left || !right || parseIndexField(left).field !== parseIndexField(right).field) {
      return false;
    }
  }
  return true;
}

function indexKey(index: SchemaIndex): string {
  return index.keys
    .map((key) => {
      const parsed = parseIndexField(key);
      return `${parsed.field}:${parsed.direction}`;
    })
    .join(",");
}

function formatKeys(index: SchemaIndex): string {
  return `(${index.keys.join(", ")})`;
}
