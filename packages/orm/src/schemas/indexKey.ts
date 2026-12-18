export type IndexDirection = 1 | -1;

export interface ParsedIndexField {
  field: string;
  direction: IndexDirection;
}

/**
 * `createdAt` is ascending. `-createdAt` is descending.
 * The leading `-` is the direction, not part of the field name.
 */
export function parseIndexField(key: string): ParsedIndexField {
  if (key.length === 0 || key !== key.trim() || key === "-" || key.startsWith("--")) {
    throw new Error(`Invalid index field "${key}". Write "createdAt" or "-createdAt".`);
  }
  if (key.startsWith("-")) {
    return { field: key.slice(1), direction: -1 };
  }
  return { field: key, direction: 1 };
}

export function formatIndexField(field: string, direction: IndexDirection): string {
  return direction === -1 ? `-${field}` : field;
}
