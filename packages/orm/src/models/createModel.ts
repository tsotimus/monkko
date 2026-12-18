import type { SchemaDefinition } from "../schemas/defineSchema";
import type { MonkkoClient } from "../connections/createConnection";
import type { Filter, UpdateFilter, WithId } from "mongodb";
import type { CreateInput, InferDocument } from "../schemas/infer";
import type { Model, QueryBuilder, SingleQueryBuilder } from "./types";
import { toPlainJSON } from "../utils/toPlainJSON";

interface InputSchema {
  safeParse(data: unknown): {
    success: boolean;
    error?: unknown;
  };
}

import {
  QueryBuilderImpl,
  SingleQueryBuilderImpl,
} from "./query-builder";
import { registerSchema } from "./schema-registry";

type SchemaRegistry = Record<string, SchemaDefinition>;

export function createModel<
  const S extends SchemaDefinition,
  const Registry extends SchemaRegistry = Record<string, never>,
>(
  schema: S,
  monkkoClient: MonkkoClient,
  inputSchema: InputSchema,
  registry?: Registry,
): Model<InferDocument<S>, S, Registry> {
  type Doc = InferDocument<S>;
  const coll = monkkoClient.client.db(schema.db).collection<Doc>(schema.collection);

  if (registry) {
    for (const entry of Object.values(registry)) {
      registerSchema(entry);
    }
  }
  registerSchema(schema);

  const toJSON = (doc: WithId<Doc>) => {
    return toPlainJSON(doc);
  };

  return {
    find(filter: Filter<Doc> = {}): QueryBuilder<Doc, S, Registry> {
      return new QueryBuilderImpl<Doc, S, Registry>(
        coll,
        schema,
        monkkoClient,
        filter,
        toJSON,
      );
    },

    findOne(filter: Filter<Doc>): SingleQueryBuilder<Doc, S, Registry> {
      return new SingleQueryBuilderImpl<Doc, S, Registry>(
        coll,
        schema,
        monkkoClient,
        filter,
        toJSON,
      );
    },

    update(filter: Filter<Doc>, update: UpdateFilter<Doc>) {
      // Note: Timestamp functionality is currently limited by MongoDB's strict TypeScript definitions
      // The user's Doc type should include createdAt/updatedAt fields when timestamps are enabled
      // but MongoDB's UpdateFilter type doesn't recognize dynamically added fields

      // For now, we disable timestamps in update operations to maintain type safety
      // TODO: Implement proper timestamp support when MongoDB's types are more flexible
      return coll.updateOne(filter, update);
    },

    async create(doc: CreateInput<S>) {
      const parsed = inputSchema.safeParse(doc);
      if (!parsed.success) {
        if (parsed.error instanceof Error) {
          throw parsed.error;
        }
        throw new Error("Document failed schema validation");
      }

      // Apply field transformations (e.g., convert strings to ObjectIds for objectId fields)
      const transformedDoc = { ...doc } as Record<string, unknown>;

      for (const [fieldName, fieldDef] of Object.entries(schema.fields)) {
        if (fieldDef.transform && transformedDoc[fieldName] !== undefined) {
          const value = transformedDoc[fieldName];
          // Apply transform if value is a string (as expected by transform function)
          if (typeof value === 'string') {
            transformedDoc[fieldName] = fieldDef.transform(value);
          }
        }
      }

      // Use untyped collection to avoid type assertion issues
      const untypedColl = monkkoClient.client.db(schema.db).collection(schema.collection);
      return untypedColl.insertOne(transformedDoc);
    },

    delete(filter: Filter<Doc>) {
      return coll.deleteOne(filter);
    },

    toJSON,
  };
}