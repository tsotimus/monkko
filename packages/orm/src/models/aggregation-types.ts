import type { Document, ObjectId } from "mongodb";
import type { SchemaDefinition } from "../schemas/defineSchema";
import type { JSONSerialized, Model, Prettify } from "./types";

type PrevDepth = [never, 0, 1, 2];

type Builtin = string | number | boolean | bigint | symbol | null | undefined | Date | ObjectId;

/**
 * Dot paths for nested objects, such as `address.city` or `teamId.name`.
 * Arrays, dates, and ObjectIds are leaves.
 */
export type NestedPath<T, Depth extends number = 3> = [Depth] extends [never]
  ? never
  : T extends Builtin
    ? never
    : T extends readonly unknown[]
      ? never
      : T extends object
        ? {
            [K in keyof T & string]: NonNullable<T[K]> extends Builtin | readonly unknown[]
              ? never
              : NonNullable<T[K]> extends object
                ?
                    | `${K}.${keyof NonNullable<T[K]> & string}`
                    | NestedPathDeep<K, NonNullable<T[K]>, PrevDepth[Depth]>
                : never;
          }[keyof T & string]
        : never;

type NestedPathDeep<
  K extends string,
  V,
  Depth extends number,
> = NestedPath<V, Depth> extends infer P
  ? P extends string
    ? `${K}.${P}`
    : never
  : never;

export type PathValue<T, P extends string> = P extends `${infer K}.${infer Rest}`
  ? K extends keyof T
    ?
        | PathValue<NonNullable<T[K]>, Rest>
        | Extract<T[K], null | undefined>
    : never
  : P extends keyof T
    ? T[P]
    : never;

type MatchValue<T> = NonNullable<T> | {
  $eq?: T;
  $ne?: T;
  $gt?: NonNullable<T>;
  $gte?: NonNullable<T>;
  $lt?: NonNullable<T>;
  $lte?: NonNullable<T>;
  $in?: readonly NonNullable<T>[];
  $nin?: readonly NonNullable<T>[];
  $exists?: boolean;
  $regex?: NonNullable<T> extends string ? RegExp | string : never;
  $options?: NonNullable<T> extends string ? string : never;
};

/**
 * Match filter for the current aggregation document.
 * Only known fields and nested paths such as `address.city` are accepted.
 */
export type AggregationMatch<Doc> = Prettify<
  {
    [K in keyof Doc]?: MatchValue<Doc[K]>;
  } & {
    [P in NestedPath<Doc>]?: MatchValue<PathValue<Doc, P>>;
  } & {
    $and?: AggregationMatch<Doc>[];
    $or?: AggregationMatch<Doc>[];
    $nor?: AggregationMatch<Doc>[];
  }
>;

export type AggregationSort<Doc> = {
  [K in (keyof Doc & string) | NestedPath<Doc>]?: 1 | -1;
};

export type GroupField<Doc> = (keyof Doc & string) | NestedPath<Doc>;

type DollarPath<Doc> = `$${GroupField<Doc>}`;

export type GroupAccumulator<Doc> =
  | { $sum: number | DollarPath<Doc> }
  | { $avg: DollarPath<Doc> }
  | { $min: DollarPath<Doc> }
  | { $max: DollarPath<Doc> };

export type GroupSpec<Doc> = {
  by: GroupField<Doc>;
} & {
  [alias: string]: GroupField<Doc> | GroupAccumulator<Doc>;
};

type AccumulatorResult<Doc, Acc> = Acc extends { $sum: unknown }
  ? number
  : Acc extends { $avg: unknown }
    ? number
    : Acc extends { $min: `$${infer P}` }
      ? PathValue<Doc, P>
      : Acc extends { $max: `$${infer P}` }
        ? PathValue<Doc, P>
        : never;

type GroupId<Doc, By extends string> = Exclude<PathValue<Doc, By>, null> | (
  null extends PathValue<Doc, By> ? undefined : never
) | (undefined extends PathValue<Doc, By> ? undefined : never);

export type GroupResult<Doc, Spec extends GroupSpec<Doc>> = Prettify<
  {
    _id: Spec["by"] extends string ? GroupId<Doc, Spec["by"]> : never;
  } & {
    [K in Exclude<keyof Spec, "by">]: AccumulatorResult<Doc, Spec[K]>;
  }
>;

export type ArrayField<Doc> = {
  [K in keyof Doc & string]: NonNullable<Doc[K]> extends readonly unknown[]
    ? K
    : never;
}[keyof Doc & string];

export type UnwindResult<Doc, K extends ArrayField<Doc>> = Omit<Doc, K> & {
  [P in K]: NonNullable<Doc[P]> extends readonly (infer U)[] ? U : never;
};

export type Projection<Doc> = {
  [K in keyof Doc]?: 0 | 1 | boolean;
};

type IncludedKeys<P> = {
  [K in keyof P]: P[K] extends 1 | true ? K : never;
}[keyof P];

type ExcludedKeys<P> = {
  [K in keyof P]: P[K] extends 0 | false ? K : never;
}[keyof P];

type IsInclusion<P> = IncludedKeys<P> extends never ? false : true;

export type ProjectResult<Doc, P extends Projection<Doc>> = Prettify<
  IsInclusion<P> extends true
    ? Pick<Doc, Extract<IncludedKeys<P> | (P extends { _id: 0 | false } ? never : "_id" & keyof Doc), keyof Doc>>
    : Omit<Doc, Extract<ExcludedKeys<P>, keyof Doc>>
>;

type ObjectIdKey<Doc> = {
  [K in keyof Doc & string]: NonNullable<Doc[K]> extends ObjectId ? K : never;
}[keyof Doc & string];

type SchemaRefKey<Schema extends SchemaDefinition> = {
  [K in keyof Schema["fields"] & string]: Schema["fields"][K] extends {
    type: "objectId";
    ref?: infer Ref;
  }
    ? [NonNullable<Ref>] extends [string]
      ? K
      : never
    : never;
}[keyof Schema["fields"] & string];

export type LookupField<Doc, Schema extends SchemaDefinition> = Extract<
  ObjectIdKey<Doc>,
  SchemaRefKey<Schema>
>;

type SchemaRefName<
  Schema extends SchemaDefinition,
  K extends string,
> = K extends keyof Schema["fields"]
  ? Schema["fields"][K] extends { ref?: infer Ref }
    ? NonNullable<Ref>
    : never
  : never;

export type LookupModel<
  Schema extends SchemaDefinition,
  K extends string,
  RelatedDoc,
  RelatedSchema extends SchemaDefinition,
> = SchemaRefName<Schema, K> extends RelatedSchema["name"]
  ? Model<RelatedDoc, RelatedSchema>
  : never;

export type LookupResult<Doc, K extends keyof Doc, RelatedDoc> = Omit<Doc, K> &
  (undefined extends Doc[K]
    ? { [P in K]?: RelatedDoc | null }
    : { [P in K]: RelatedDoc | null });

export interface UnwindOptions {
  preserveNullAndEmptyArrays?: boolean;
}

export interface AggregationBuilder<
  Doc,
  Schema extends SchemaDefinition = SchemaDefinition,
> extends PromiseLike<Doc[]> {
  match(filter: AggregationMatch<Doc>): AggregationBuilder<Doc, Schema>;
  sort(sort: AggregationSort<Doc>): AggregationBuilder<Doc, Schema>;
  skip(count: number): AggregationBuilder<Doc, Schema>;
  limit(count: number): AggregationBuilder<Doc, Schema>;
  group<Spec extends GroupSpec<Doc>>(
    spec: Spec,
  ): AggregationBuilder<GroupResult<Doc, Spec>, Schema>;
  lookup<
    K extends LookupField<Doc, Schema>,
    RelatedDoc,
    RelatedSchema extends SchemaDefinition,
  >(
    field: K,
    model: LookupModel<Schema, K, RelatedDoc, RelatedSchema>,
  ): AggregationBuilder<LookupResult<Doc, K, RelatedDoc>, Schema>;
  unwind<K extends ArrayField<Doc>>(
    field: K,
    options?: UnwindOptions,
  ): AggregationBuilder<UnwindResult<Doc, K>, Schema>;
  project<P extends Projection<Doc>>(
    projection: P,
  ): AggregationBuilder<ProjectResult<Doc, P>, Schema>;
  pipeline<Result>(stages: Document[]): PromiseLike<Result[]>;
  one(): Promise<Doc | null>;
  count(): Promise<number>;
  toJSON(): Promise<Prettify<JSONSerialized<Doc>>[]>;
  then<TResult1 = Doc[], TResult2 = never>(
    onfulfilled?: ((value: Doc[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>;
}
