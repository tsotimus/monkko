import type { SchemaDefinition } from "../schemas/defineSchema";

const schemaRegistry = new Map<string, SchemaDefinition>();

export function registerSchema(schema: SchemaDefinition) {
  schemaRegistry.set(schema.name, schema);
}

export function getSchema(name: string): SchemaDefinition | undefined {
  return schemaRegistry.get(name);
}
