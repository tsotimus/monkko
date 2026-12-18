import type {
  WithId,
  Filter,
  UpdateFilter,
  InsertOneResult,
  UpdateResult,
  DeleteResult,
  ObjectId,
} from "mongodb";
import type { SchemaDefinition } from "../schemas/defineSchema";
import type { CreateInput, PopulateField, PopulatedDocument } from "../schemas/infer";

type SchemaRegistry = Record<string, SchemaDefinition>;

type InferredPopulate = void;

/**
 * Flattens a complex type into a simpler object type for better readability in tooltips.
 */
export type Prettify<T> = {
  [K in keyof T]: T[K];
} & {};

/**
 * Represents the options that can be passed to the populate method.
 */
export interface PopulateOptions {
  strategy?: "multiple" | "aggregation";
}

/**
 * Utility type to replace a field's type in a document.
 * It correctly handles optional properties.
 *
 * @template Doc The base document type.
 * @template K The key of the field to replace.
 * @template T The new type for the field.
 */
export type Populate<Doc, K extends keyof Doc, T> = Omit<Doc, K> & {
  [P in K]: Doc[P] extends readonly unknown[]
    ? T[] | Extract<Doc[P], undefined | null>
    : T | Extract<Doc[P], undefined | null>;
};

type PopulatedQuery<
  Doc,
  Schema extends SchemaDefinition,
  Registry extends SchemaRegistry,
  K extends keyof Doc,
> = Prettify<
  Populate<
    Doc,
    K,
    PopulatedDocument<Schema, Registry, Extract<K, keyof Schema["fields"]>>
  >
>;

export type PopulateResult<
  Doc,
  Schema extends SchemaDefinition,
  Registry extends SchemaRegistry,
  K extends keyof Doc,
  T,
> = [T] extends [InferredPopulate]
  ? K extends PopulateField<Schema, Registry>
    ? PopulatedQuery<Doc, Schema, Registry, K>
    : Doc
  : Prettify<Populate<Doc, K, T>>;

// QueryBuilder that's directly awaitable and supports type-safe populate
export interface QueryBuilder<
  Doc,
  Schema extends SchemaDefinition = SchemaDefinition,
  Registry extends SchemaRegistry = Record<string, never>,
> extends PromiseLike<WithId<Doc>[]> {
  populate<T = InferredPopulate, K extends keyof Doc = keyof Doc>(
    field: K,
    options?: PopulateOptions,
  ): QueryBuilder<PopulateResult<Doc, Schema, Registry, K, T>, Schema, Registry>;

  // Make it thenable (awaitable)
  then<TResult1 = WithId<Doc>[], TResult2 = never>(
    onfulfilled?:
      | ((value: WithId<Doc>[]) => TResult1 | PromiseLike<TResult1>)
      | undefined
      | null,
    onrejected?:
      | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
      | undefined
      | null,
  ): PromiseLike<TResult1 | TResult2>;

  toJSON(): Promise<Prettify<JSONSerialized<WithId<Doc>>>[]>;
}

export interface SingleQueryBuilder<
  Doc,
  Schema extends SchemaDefinition = SchemaDefinition,
  Registry extends SchemaRegistry = Record<string, never>,
> extends PromiseLike<WithId<Doc> | null> {
  populate<T = InferredPopulate, K extends keyof Doc = keyof Doc>(
    field: K,
    options?: PopulateOptions,
  ): SingleQueryBuilder<PopulateResult<Doc, Schema, Registry, K, T>, Schema, Registry>;

  // Make it thenable (awaitable)
  then<TResult1 = WithId<Doc> | null, TResult2 = never>(
    onfulfilled?:
      | ((value: WithId<Doc> | null) => TResult1 | PromiseLike<TResult1>)
      | undefined
      | null,
    onrejected?:
      | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
      | undefined
      | null,
  ): PromiseLike<TResult1 | TResult2>;

  toJSON(): Promise<Prettify<JSONSerialized<WithId<Doc>>> | null>;
}

/**
 * Serializes a document type for JSON transport.
 * It converts types like ObjectId and Date to strings.
 */
type Primitives = string | number | boolean | null | undefined;

export type JSONSerialized<T> = T extends Primitives
  ? T
  : T extends ObjectId
  ? string
  : T extends Date
  ? string
  : T extends (infer U)[]
  ? JSONSerialized<U>[]
  : T extends ReadonlyArray<infer U>
  ? ReadonlyArray<JSONSerialized<U>>
  : T extends object
  ? { [K in keyof T]: JSONSerialized<T[K]> }
  : T;

export interface Model<
  Doc,
  Schema extends SchemaDefinition = SchemaDefinition,
  Registry extends SchemaRegistry = Record<string, never>,
> {
  find(filter?: Filter<Doc>): QueryBuilder<Doc, Schema, Registry>;
  findOne(filter: Filter<Doc>): SingleQueryBuilder<Doc, Schema, Registry>;
  create(doc: CreateInput<Schema>): Promise<InsertOneResult<Doc>>;
  update(filter: Filter<Doc>, update: UpdateFilter<Doc>): Promise<UpdateResult>;
  delete(filter: Filter<Doc>): Promise<DeleteResult>;
  toJSON(doc: WithId<Doc>): Prettify<JSONSerialized<WithId<Doc>>>;
} 