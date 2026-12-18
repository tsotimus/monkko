import { BooleanField } from "./fields/field-types/boolean";
import { DateField } from "./fields/field-types/date";
import { NumberField } from "./fields/field-types/number";
import { ObjectIdField } from "./fields/field-types/objectId";
import { StringField } from "./fields/field-types/string";
import type { ObjectId } from "mongodb";

// Re-export individual field types and their props
export type { BooleanField } from "./fields/field-types/boolean";
export type { DateField, DateFieldProps } from "./fields/field-types/date";
export type { NumberField, NumberFieldProps } from "./fields/field-types/number";
export type { ObjectIdField, ObjectIdFieldProps } from "./fields/field-types/objectId";
export type { StringField, StringFieldProps } from "./fields/field-types/string";

export type FieldType = 'string' | 'number' | 'boolean' | 'date' | 'objectId' | 'object';

/**
 * A compound index described as the query it serves.
 * Fields are ordered equality, then sort, then range. That is the only order
 * MongoDB can use to narrow the scan.
 * A sort field is descending when it starts with `-`, as in `"-createdAt"`.
 */
export interface IndexQuery {
    /** Equality filters. These lead the index, in the order given. */
    equality?: readonly string[];
    /**
     * Sort fields, after every equality.
     * `"createdAt"` is ascending. `"-createdAt"` is descending.
     */
    sort?: readonly string[];
    /**
     * Range filters (`$gt`, `$lt`, `$in`), after the sort.
     * The first of these bounds the scan. Fields after it do not narrow it further.
     */
    range?: readonly string[];
    unique?: boolean;
    sparse?: boolean;
    name?: string;
}

/**
 * A MongoDB index. `keys` is the prefix order: `["organisationId", "-createdAt"]`
 * serves queries on `organisationId`, not queries on `createdAt` alone.
 * Prefer `defineIndex` so the order follows the query.
 */
export interface SchemaIndex {
    keys: readonly string[];
    unique?: boolean;
    /** Skip documents that do not contain the indexed fields. */
    sparse?: boolean;
    /** Applied when the index is created. An equivalent existing index is kept as-is. */
    name?: string;
}

export type BaseField = {
    required?: boolean;
    optional?: boolean;
    /**
     * Create a unique MongoDB index.
     * When the field can be omitted, the index is sparse so other documents may leave it unset.
     */
    unique?: boolean;
    /** Create an ascending index. Ignored when `unique` is set, since that index already covers equality lookups. */
    index?: boolean;
    transform?: (value: string) => unknown;
}

export interface ObjectFieldProps<T extends Record<string, MonkkoField>> extends BaseField {
    schema: T;
}
export interface ObjectField<T extends Record<string, MonkkoField>> extends ObjectFieldProps<T> {
    type: 'object';
}

export type MonkkoField = StringField | NumberField | BooleanField | DateField | ObjectIdField | ObjectField<Record<string, MonkkoField>>;

/**
 * Infers the actual TypeScript type (
 *   string, number, boolean, Date, ObjectId
 * ) from a given MonkkoField.
 */
export type InferMonkkoFieldType<F> =
  F extends StringField ? string :
  F extends NumberField ? number :
  F extends BooleanField ? boolean :
  F extends DateField ? Date :
  F extends ObjectIdField ? ObjectId :
  F extends ObjectField<infer S> ? { [K in keyof S]: InferMonkkoFieldType<S[K]> } :
  F extends [infer U] ? InferMonkkoFieldType<U>[] :
  never;