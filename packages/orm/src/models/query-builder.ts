import type { SchemaDefinition } from "../schemas/defineSchema";
import type { MonkkoClient } from "../connections/createConnection";
import type { Filter, WithId, Collection, Document } from "mongodb";
import { ObjectId } from "mongodb";
import type {
  PopulateOptions,
  QueryBuilder,
  SingleQueryBuilder,
  Populate,
  Prettify,
  JSONSerialized,
} from "./types";

// Internal populate info
interface PopulateInfo {
  fields: string[];
  options: PopulateOptions;
  explicitStrategy: boolean;
}

interface LookupTarget {
  fieldName: string;
  from: string;
}

// Global registry for schemas to help with populate
const schemaRegistry = new Map<string, SchemaDefinition>();

export function registerSchema(schema: SchemaDefinition) {
  schemaRegistry.set(schema.name, schema);
}

abstract class QueryBuilderBase<Doc extends Document, TReturn>
  implements PromiseLike<TReturn>
{
  protected populates: PopulateInfo[] = [];

  constructor(
    protected collection: Collection<Doc>,
    protected schema: SchemaDefinition,
    protected monkkoClient: MonkkoClient,
    protected filter: Filter<Doc>,
    protected toJSONFunc: (doc: WithId<Doc>) => Prettify<JSONSerialized<WithId<Doc>>>,
  ) {}

  protected _populate(field: string, options: PopulateOptions = {}) {
    this.populates.push({
      fields: [field],
      options: { ...options },
      explicitStrategy: options.strategy !== undefined,
    });

    const totalFields = this.populates.reduce(
      (count, populate) => count + populate.fields.length,
      0,
    );
    const defaultStrategy = totalFields >= 2 ? "aggregation" : "multiple";

    for (const populate of this.populates) {
      if (!populate.explicitStrategy) {
        populate.options.strategy = defaultStrategy;
      }
    }

    return this;
  }

  protected async loadPopulatedDocuments(limit?: number): Promise<WithId<Doc>[]> {
    const { lookups, queryFields } = this.partitionPopulates();

    let docs: WithId<Doc>[];
    if (lookups.length > 0) {
      docs = await this.aggregateWithLookups(lookups, limit);
    } else if (limit === 1) {
      const doc = await this.collection.findOne(this.filter);
      docs = doc ? [doc] : [];
    } else {
      docs = await this.collection.find(this.filter || {}).toArray();
    }

    if (docs.length === 0 || queryFields.length === 0) {
      return docs;
    }

    await executePopulateWithMultipleQueries(
      docs,
      queryFields,
      this.schema,
      this.monkkoClient,
    );

    return docs;
  }

  private partitionPopulates(): { lookups: LookupTarget[]; queryFields: string[] } {
    const lookups: LookupTarget[] = [];
    const queryFields: string[] = [];

    for (const populateInfo of this.populates) {
      for (const fieldName of populateInfo.fields) {
        if (populateInfo.options.strategy !== "aggregation") {
          queryFields.push(fieldName);
          continue;
        }

        const referenced = referencedSchemaFor(fieldName, this.schema);
        if (!referenced) continue;

        // $lookup can only join a collection in the same database.
        if (referenced.db === this.schema.db) {
          lookups.push({ fieldName, from: referenced.collection });
        } else {
          queryFields.push(fieldName);
        }
      }
    }

    return { lookups, queryFields };
  }

  private aggregateWithLookups(
    lookups: LookupTarget[],
    limit?: number,
  ): Promise<WithId<Doc>[]> {
    const pipeline: Document[] = [{ $match: this.filter ?? {} }];
    if (limit !== undefined) {
      pipeline.push({ $limit: limit });
    }
    pipeline.push(...aggregationPopulateStages(lookups));
    return this.collection.aggregate<WithId<Doc>>(pipeline).toArray();
  }

  protected abstract executeQuery(): Promise<TReturn>;

  then<TResult1 = TReturn, TResult2 = never>(
    onfulfilled?:
      | ((value: TReturn) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?:
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      | ((reason: any) => TResult2 | PromiseLike<TResult2>)
      | null,
  ): Promise<TResult1 | TResult2> {
    return this.executeQuery().then(onfulfilled, onrejected);
  }
}

export class QueryBuilderImpl<Doc extends Document>
  extends QueryBuilderBase<Doc, WithId<Doc>[]>
  implements QueryBuilder<Doc>
{
  populate<T, K extends keyof Doc>(
    field: K,
    options: PopulateOptions = {},
  ): QueryBuilder<Prettify<Populate<Doc, K, T>>> {
    this._populate(field as string, options);
    return this as unknown as QueryBuilder<Prettify<Populate<Doc, K, T>>>;
  }

  async toJSON() {
    const docs = await this.executeQuery();
    return docs.map(this.toJSONFunc);
  }

  protected executeQuery(): Promise<WithId<Doc>[]> {
    return this.loadPopulatedDocuments();
  }
}

export class SingleQueryBuilderImpl<Doc extends Document>
  extends QueryBuilderBase<Doc, WithId<Doc> | null>
  implements SingleQueryBuilder<Doc>
{
  populate<T, K extends keyof Doc>(
    field: K,
    options: PopulateOptions = {},
  ): SingleQueryBuilder<Prettify<Populate<Doc, K, T>>> {
    this._populate(field as string, options);
    return this as unknown as SingleQueryBuilder<Prettify<Populate<Doc, K, T>>>;
  }

  async toJSON() {
    const doc = await this.executeQuery();
    if (!doc) return null;
    return this.toJSONFunc(doc);
  }

  protected async executeQuery(): Promise<WithId<Doc> | null> {
    const docs = await this.loadPopulatedDocuments(1);
    return docs[0] ?? null;
  }
}

function referencedSchemaFor(
  fieldName: string,
  schema: SchemaDefinition,
): SchemaDefinition | null {
  const fieldDef = schema.fields[fieldName];

  if (!fieldDef || fieldDef.type !== "objectId") {
    console.warn(`Field ${fieldName} is not an ObjectId field or doesn't exist in schema`);
    return null;
  }

  const ref = fieldDef.ref;
  if (!ref) {
    console.warn(`Field ${fieldName} doesn't have a ref property`);
    return null;
  }

  const referencedSchema = schemaRegistry.get(ref);
  if (!referencedSchema) {
    console.warn(`Referenced schema ${ref} not found in registry. Make sure to register all schemas.`);
    return null;
  }

  return referencedSchema;
}

function aggregationPopulateStages(lookups: LookupTarget[]): Document[] {
  const stages: Document[] = [];
  const tempFields: string[] = [];
  const populatedFields: Record<string, Document> = {};

  for (const lookup of lookups) {
    const tempField = `__monkko_${lookup.fieldName}`;
    tempFields.push(tempField);
    stages.push({
      $lookup: {
        from: lookup.from,
        localField: lookup.fieldName,
        foreignField: "_id",
        as: tempField,
      },
    });
    populatedFields[lookup.fieldName] = populatedFieldExpression(lookup.fieldName, tempField);
  }

  stages.push({ $set: populatedFields });
  stages.push({ $unset: tempFields });
  return stages;
}

function populatedFieldExpression(fieldName: string, tempField: string): Document {
  const original = `$${fieldName}`;
  const lookedUp = `$${tempField}`;

  return {
    $switch: {
      branches: [
        {
          case: { $eq: [{ $type: original }, "missing"] },
          then: "$$REMOVE",
        },
        {
          case: { $eq: [original, null] },
          then: null,
        },
        {
          case: { $isArray: original },
          then: {
            $map: {
              input: original,
              as: "refId",
              in: {
                $let: {
                  vars: {
                    match: {
                      $arrayElemAt: [
                        {
                          $filter: {
                            input: lookedUp,
                            as: "refDoc",
                            cond: { $eq: ["$$refDoc._id", "$$refId"] },
                          },
                        },
                        0,
                      ],
                    },
                  },
                  in: { $ifNull: ["$$match", "$$refId"] },
                },
              },
            },
          },
        },
      ],
      default: {
        $ifNull: [{ $arrayElemAt: [lookedUp, 0] }, original],
      },
    },
  };
}

async function executePopulateWithMultipleQueries<Doc>(
  documents: WithId<Doc>[],
  fields: string[],
  schema: SchemaDefinition,
  monkkoClient: MonkkoClient,
) {
  for (const fieldName of fields) {
    const referencedSchema = referencedSchemaFor(fieldName, schema);
    if (!referencedSchema) continue;

    // Collect all the IDs to populate
    const idsToPopulate = new Set<string>();
    
    documents.forEach(doc => {
      const fieldValue = (doc as Record<string, unknown>)[fieldName];
      if (fieldValue) {
        if (Array.isArray(fieldValue)) {
          fieldValue.forEach(id => {
            if (id) idsToPopulate.add(id.toString());
          });
        } else {
          idsToPopulate.add(fieldValue.toString());
        }
      }
    });

    if (idsToPopulate.size === 0) continue;

    // Convert string IDs back to ObjectIds for the query
    const objectIds: ObjectId[] = [];
    const stringIds: string[] = [];
    
    Array.from(idsToPopulate).forEach(id => {
      try {
        objectIds.push(new ObjectId(id));
      } catch {
        stringIds.push(id); // In case it's not a valid ObjectId, keep as string
      }
    });

    // Get the referenced collection
    const refCollection = monkkoClient.client
      .db(referencedSchema.db)
      .collection(referencedSchema.collection);
    
    // Create query filter that handles both ObjectId and string IDs
    const queryFilter: Record<string, unknown> = {};
    if (objectIds.length > 0 && stringIds.length > 0) {
      queryFilter._id = { $in: [...objectIds, ...stringIds] };
    } else if (objectIds.length > 0) {
      queryFilter._id = { $in: objectIds };
    } else if (stringIds.length > 0) {
      queryFilter._id = { $in: stringIds };
    }
    
    // Fetch the referenced documents
    const referencedDocs = await refCollection.find(queryFilter).toArray();

    // Create a map for quick lookup
    const referencedMap = new Map();
    referencedDocs.forEach(doc => {
      referencedMap.set(doc._id.toString(), doc);
    });

    // Replace the IDs with the actual documents
    documents.forEach(doc => {
      const docRecord = doc as Record<string, unknown>;
      const fieldValue = docRecord[fieldName];
      
      if (fieldValue) {
        if (Array.isArray(fieldValue)) {
          docRecord[fieldName] = fieldValue.map(id => {
            const refDoc = referencedMap.get(id.toString());
            return refDoc || id; // Keep original ID if not found
          });
        } else {
          const refDoc = referencedMap.get(fieldValue.toString());
          docRecord[fieldName] = refDoc || fieldValue; // Keep original ID if not found
        }
      }
    });
  }
} 