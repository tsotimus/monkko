import { parseIndexField } from "./indexKey";
import { MonkkoField, SchemaIndex } from "./types";

/**
 * Defines the structure for a Monkko schema configuration.
 * This is the input type for the `defineSchema` function.
 */
export interface SchemaDefinition {
  /** The name of the model/schema (e.g., 'User'). */
  name: string;
  /** The name of the database this schema belongs to. */
  db: string;
  /** The name of the collection in the database. */
  collection: string;
  /** An object defining the fields of the schema. Keys are field names. */
  fields: Record<string, MonkkoField>;
  /**
   * Compound indexes. Single-field indexes come from `unique` and `index` on each field.
   * `create` and `update` create any missing index once per process.
   */
  indexes?: readonly SchemaIndex[];
  /** Optional settings for schema. */
  // options?: {
  //   /** Automatically add and manage createdAt and updatedAt timestamps */
  //   timestamps?: boolean;
  // };
  

  // TODO: Add more properties here
}


/**
 * Defines a Monkko schema.
 * This function will take a schema definition, validate it,
 * and return a processed schema object that can be used by the ODM.
 *
 * @param definition The schema definition object.
 * @returns A processed Monkko schema.
 */
export function defineSchema<const T extends SchemaDefinition>(schema: T): T {
  for (const index of schema.indexes ?? []) {
    if (index.keys.length === 0) {
      throw new Error(`Schema "${schema.name}" has an index with no fields`);
    }
    const seen = new Set<string>();
    for (const key of index.keys) {
      const field = readIndexField(schema.name, key);
      if (seen.has(field)) {
        throw new Error(
          `Schema "${schema.name}" lists "${field}" more than once in one index. Each field can appear only once, and earlier fields are the prefix.`,
        );
      }
      seen.add(field);
    }
  }
  return schema;
}

function readIndexField(schemaName: string, key: string): string {
  try {
    return parseIndexField(key).field;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid index field";
    throw new Error(`Schema "${schemaName}": ${message}`);
  }
}