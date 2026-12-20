import type { Document } from "mongodb";
import type { SchemaDefinition } from "../schemas/defineSchema";
import type { MonkkoClient } from "../connections/createConnection";
import { toPlainJSON } from "../utils/toPlainJSON";
import type {
  AggregationBuilder,
  AggregationMatch,
  AggregationSort,
  ArrayField,
  GroupResult,
  GroupSpec,
  LookupField,
  LookupModel,
  LookupResult,
  ProjectResult,
  Projection,
  UnwindOptions,
  UnwindResult,
} from "./aggregation-types";

interface ModelRuntime {
  schema: SchemaDefinition;
  client: MonkkoClient;
}

const modelRuntime = new WeakMap<object, ModelRuntime>();

export function registerModelRuntime(
  model: object,
  schema: SchemaDefinition,
  client: MonkkoClient,
): void {
  modelRuntime.set(model, { schema, client });
}

function readModelRuntime(model: object): ModelRuntime {
  const runtime = modelRuntime.get(model);
  if (!runtime) {
    throw new Error("Aggregation lookup requires a model created by createModel");
  }
  return runtime;
}

function fieldPath(field: string): string {
  return field.startsWith("$") ? field : `$${field}`;
}

export class AggregationBuilderImpl<
  Doc,
  Schema extends SchemaDefinition = SchemaDefinition,
>
{
  constructor(
    private readonly schema: SchemaDefinition,
    private readonly client: MonkkoClient,
    private readonly stages: Document[],
    private readonly failure?: Error,
  ) {}

  match(filter: AggregationMatch<Doc>): AggregationBuilder<Doc, Schema> {
    return this.asBuilder(this.append<Doc>({ $match: filter }));
  }

  sort(sort: AggregationSort<Doc>): AggregationBuilder<Doc, Schema> {
    return this.asBuilder(this.append<Doc>({ $sort: sort }));
  }

  skip(count: number): AggregationBuilder<Doc, Schema> {
    return this.asBuilder(this.append<Doc>({ $skip: count }));
  }

  limit(count: number): AggregationBuilder<Doc, Schema> {
    return this.asBuilder(this.append<Doc>({ $limit: count }));
  }

  group<Spec extends GroupSpec<Doc>>(
    spec: Spec,
  ): AggregationBuilder<GroupResult<Doc, Spec>, Schema> {
    const { by, ...accumulators } = spec;
    return this.asBuilder(
      this.append<GroupResult<Doc, Spec>>({
        $group: {
          _id: fieldPath(String(by)),
          ...accumulators,
        },
      }),
    );
  }

  lookup<
    K extends LookupField<Doc, Schema>,
    RelatedDoc,
    RelatedSchema extends SchemaDefinition,
  >(
    field: K,
    model: LookupModel<Schema, K, RelatedDoc, RelatedSchema>,
  ): AggregationBuilder<LookupResult<Doc, K, RelatedDoc>, Schema> {
    const related = readModelRuntime(model);
    const fieldName = String(field);
    const fieldDef = this.schema.fields[fieldName];

    if (!fieldDef || fieldDef.type !== "objectId" || !fieldDef.ref) {
      return this.asBuilder(
        this.fail<LookupResult<Doc, K, RelatedDoc>>(
          new Error(`Lookup field "${fieldName}" is not a referenced ObjectId`),
        ),
      );
    }

    if (fieldDef.ref !== related.schema.name) {
      return this.asBuilder(
        this.fail<LookupResult<Doc, K, RelatedDoc>>(
          new Error(
            `Lookup field "${fieldName}" references "${fieldDef.ref}", not "${related.schema.name}"`,
          ),
        ),
      );
    }

    if (related.schema.db !== this.schema.db) {
      return this.asBuilder(
        this.fail<LookupResult<Doc, K, RelatedDoc>>(
          new Error(`Lookup "${fieldName}" cannot join across databases`),
        ),
      );
    }

    return this.asBuilder(this.append<LookupResult<Doc, K, RelatedDoc>>(
      {
        $lookup: {
          from: related.schema.collection,
          localField: fieldName,
          foreignField: "_id",
          as: fieldName,
        },
      },
      {
        $unwind: {
          path: fieldPath(fieldName),
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          [fieldName]: { $ifNull: [fieldPath(fieldName), null] },
        },
      },
    ));
  }

  unwind<K extends ArrayField<Doc>>(
    field: K,
    options: UnwindOptions = {},
  ): AggregationBuilder<UnwindResult<Doc, K>, Schema> {
    const path = fieldPath(String(field));
    if (options.preserveNullAndEmptyArrays) {
      return this.asBuilder(
        this.append<UnwindResult<Doc, K>>({
          $unwind: {
            path,
            preserveNullAndEmptyArrays: true,
          },
        }),
      );
    }
    return this.asBuilder(this.append<UnwindResult<Doc, K>>({ $unwind: path }));
  }

  project<P extends Projection<Doc>>(
    projection: P,
  ): AggregationBuilder<ProjectResult<Doc, P>, Schema> {
    return this.asBuilder(
      this.append<ProjectResult<Doc, P>>({ $project: projection }),
    );
  }

  pipeline<Result>(stages: Document[]): PromiseLike<Result[]> {
    return this.asBuilder(
      new AggregationBuilderImpl<Result, Schema>(
        this.schema,
        this.client,
        [...this.stages, ...stages],
        this.failure,
      ),
    );
  }

  async one(): Promise<Doc | null> {
    const docs = await this.append<Doc>({ $limit: 1 }).execute();
    return docs[0] ?? null;
  }

  async count(): Promise<number> {
    const rows = await this.append<{ count: number }>({
      $count: "count",
    }).execute();
    return rows[0]?.count ?? 0;
  }

  async toJSON() {
    const docs = await this.execute();
    return docs.map((doc) => toPlainJSON(doc));
  }

  then<TResult1 = Doc[], TResult2 = never>(
    onfulfilled?: ((value: Doc[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private asBuilder<Next>(
    builder: AggregationBuilderImpl<Next, Schema>,
  ): AggregationBuilder<Next, Schema> {
    return builder as AggregationBuilder<Next, Schema>;
  }

  private append<Next = Doc>(
    ...stages: Document[]
  ): AggregationBuilderImpl<Next, Schema> {
    return new AggregationBuilderImpl<Next, Schema>(
      this.schema,
      this.client,
      [...this.stages, ...stages],
      this.failure,
    );
  }

  private fail<Next = Doc>(
    error: Error,
  ): AggregationBuilderImpl<Next, Schema> {
    return new AggregationBuilderImpl<Next, Schema>(
      this.schema,
      this.client,
      this.stages,
      error,
    );
  }

  private async execute(): Promise<Doc[]> {
    if (this.failure) {
      throw this.failure;
    }

    return this.client.client
      .db(this.schema.db)
      .collection(this.schema.collection)
      .aggregate(this.stages)
      .toArray()
      .then((docs) => docs as Doc[]);
  }
}

export async function runRawAggregation<Result>(
  schema: SchemaDefinition,
  client: MonkkoClient,
  pipeline: Document[],
): Promise<Result[]> {
  const docs = await client.client
    .db(schema.db)
    .collection(schema.collection)
    .aggregate(pipeline)
    .toArray();
  return docs as Result[];
}
