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
    // The strategy is resolved once, for the whole list, when the query runs.
    // Field count must not flip later populates to aggregation: that path can
    // miss the _id index and cannot join another database.
    this.populates.push({
      fields: [field],
      options,
    });

    return this;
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

  protected async executeQuery(): Promise<WithId<Doc>[]> {
    const docs = await this.collection.find(this.filter || {}).toArray();

    if (docs.length === 0) {
      return docs;
    }

    await applyPopulates(
      docs,
      this.populates,
      this.schema,
      this.monkkoClient,
    );

    return docs;
  }
}

export class SingleQueryBuilderImpl<Doc extends Document>
  extends QueryBuilderBase<Doc, WithId<Doc> | null>
  implements SingleQueryBuilder<Doc>
{
  constructor(
    collection: Collection<Doc>,
    schema: SchemaDefinition,
    monkkoClient: MonkkoClient,
    filter: Filter<Doc>,
    toJSONFunc: (doc: WithId<Doc>) => Prettify<JSONSerialized<WithId<Doc>>>,
    private readonly miss = false,
  ) {
    super(collection, schema, monkkoClient, filter, toJSONFunc);
  }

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
    if (this.miss) {
      return null;
    }

    const doc = await this.collection.findOne(this.filter);

    if (!doc) {
      return null;
    }

    await applyPopulates(
      [doc],
      this.populates,
      this.schema,
      this.monkkoClient,
    );

    return doc;
  }
}

/**
 * Batched `_id` lookups for every populate on the query.
 * Aggregation is not selected from field count. It cannot join another
 * database, and a `$lookup` can miss the `_id` index that `$in` uses.
 */
async function applyPopulates<Doc>(
  documents: WithId<Doc>[],
  populates: PopulateInfo[],
  schema: SchemaDefinition,
  monkkoClient: MonkkoClient,
): Promise<void> {
  if (populates.length === 0) {
    return;
  }

  const notice = populatePlanNotice(populates, schema);
  if (notice) {
    console.warn(notice);
  }

  await Promise.all(
    populates.map((populateInfo) =>
      executePopulateWithMultipleQueries(
        documents,
        populateInfo,
        schema,
        monkkoClient,
      ),
    ),
  );
}

function populatePlanNotice(
  populates: PopulateInfo[],
  schema: SchemaDefinition,
): string | undefined {
  const requestedAggregation = populates.some(
    (populate) => populate.options.strategy === "aggregation",
  );
  if (!requestedAggregation) {
    return undefined;
  }

  const crossesDatabase = populates.some((populate) =>
    populate.fields.some((fieldName) => fieldRefCrossesDatabase(schema, fieldName)),
  );

  if (crossesDatabase) {
    return 'Populate strategy "aggregation" cannot join across databases. Using batched _id lookups so the _id index is used.';
  }

  return 'Populate strategy "aggregation" is not implemented. Using batched _id lookups so the _id index is used.';
}

function fieldRefCrossesDatabase(
  schema: SchemaDefinition,
  fieldName: string,
): boolean {
  const fieldDef = schema.fields[fieldName];
  if (!fieldDef || fieldDef.type !== "objectId" || !fieldDef.ref) {
    return false;
  }

  const referencedSchema = schemaRegistry.get(fieldDef.ref);
  if (!referencedSchema) {
    return false;
  }

  return referencedSchema.db !== schema.db;
}

async function executePopulateWithMultipleQueries<Doc>(
  documents: WithId<Doc>[],
  populateInfo: PopulateInfo,
  schema: SchemaDefinition,
  monkkoClient: MonkkoClient,
): Promise<void> {
  await Promise.all(
    populateInfo.fields.map((fieldName) =>
      populateField(documents, fieldName, schema, monkkoClient),
    ),
  );
}

async function populateField<Doc>(
  documents: WithId<Doc>[],
  fieldName: string,
  schema: SchemaDefinition,
  monkkoClient: MonkkoClient,
): Promise<void> {
  const fieldDef = schema.fields[fieldName];

  if (!fieldDef || fieldDef.type !== "objectId") {
    console.warn(
      `Field ${fieldName} is not an ObjectId field or doesn't exist in schema`,
    );
    return;
  }

  const ref = fieldDef.ref;
  if (!ref) {
    console.warn(`Field ${fieldName} doesn't have a ref property`);
    return;
  }

  const referencedSchema = schemaRegistry.get(ref);
  if (!referencedSchema) {
    console.warn(
      `Referenced schema ${ref} not found in registry. Make sure to register all schemas.`,
    );
    return;
  }

  const idsToPopulate = new Set<string>();
  for (const doc of documents) {
    collectIds(Reflect.get(doc, fieldName), idsToPopulate);
  }

  if (idsToPopulate.size === 0) {
    return;
  }

  const objectIds: ObjectId[] = [];
  const stringIds: string[] = [];
  for (const id of idsToPopulate) {
    try {
      objectIds.push(new ObjectId(id));
    } catch {
      stringIds.push(id);
    }
  }

  const refCollection = monkkoClient.client
    .db(referencedSchema.db)
    .collection<{ _id: ObjectId | string }>(referencedSchema.collection);

  const referencedDocs = await refCollection
    .find({ _id: { $in: [...objectIds, ...stringIds] } })
    .toArray();

  const referencedMap = new Map<string, Document>();
  for (const referencedDoc of referencedDocs) {
    referencedMap.set(referencedDoc._id.toString(), referencedDoc);
  }

  for (const doc of documents) {
    assignPopulatedField(doc, fieldName, referencedMap);
  }
}

function collectIds(fieldValue: unknown, ids: Set<string>): void {
  if (isUnknownArray(fieldValue)) {
    for (const id of fieldValue) {
      const key = idKey(id);
      if (key) ids.add(key);
    }
    return;
  }

  const key = idKey(fieldValue);
  if (key) ids.add(key);
}

function assignPopulatedField(
  doc: object,
  fieldName: string,
  referencedMap: Map<string, Document>,
): void {
  const fieldValue: unknown = Reflect.get(doc, fieldName);
  if (!fieldValue) {
    return;
  }

  if (isUnknownArray(fieldValue)) {
    Reflect.set(
      doc,
      fieldName,
      fieldValue.map((id) => referencedDocument(referencedMap, id) ?? id),
    );
    return;
  }

  Reflect.set(
    doc,
    fieldName,
    referencedDocument(referencedMap, fieldValue) ?? fieldValue,
  );
}

function referencedDocument(
  referencedMap: Map<string, Document>,
  id: unknown,
): Document | undefined {
  const key = idKey(id);
  if (!key) {
    return undefined;
  }
  return referencedMap.get(key);
}

function idKey(id: unknown): string | undefined {
  if (typeof id === "string" && id.length > 0) {
    return id;
  }
  if (id instanceof ObjectId) {
    return id.toHexString();
  }
  return undefined;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
} 