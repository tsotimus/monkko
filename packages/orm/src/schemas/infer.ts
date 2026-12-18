import type { ObjectId } from "mongodb";
import type { SchemaDefinition } from "./defineSchema";

type Prettify<T> = {
  -readonly [K in keyof T]: T[K];
} & {};

export type InferFieldValue<F> = F extends {
  type: "object";
  schema: infer Fields extends Record<string, unknown>;
}
  ? InferFields<Fields>
  : F extends { type: "string" }
    ? string
    : F extends { type: "number" }
      ? number
      : F extends { type: "boolean" }
        ? boolean
        : F extends { type: "date" }
          ? Date
          : F extends { type: "objectId" }
            ? ObjectId
            : never;

type IsRequired<F> = F extends { required: true } ? true : false;

export type InferFields<Fields> = Prettify<
  {
    [K in keyof Fields as IsRequired<Fields[K]> extends true ? K : never]: InferFieldValue<
      Fields[K]
    >;
  } & {
    [K in keyof Fields as IsRequired<Fields[K]> extends true ? never : K]?: InferFieldValue<
      Fields[K]
    >;
  }
>;

export type InferDocument<S extends SchemaDefinition> = Prettify<
  { _id: ObjectId } & InferFields<S["fields"]>
>;

type CreateFieldValue<F> = F extends {
  type: "object";
  schema: infer Fields extends Record<string, unknown>;
}
  ? CreateFields<Fields>
  : F extends { type: "objectId" }
    ? string | ObjectId
    : InferFieldValue<F>;

export type CreateFields<Fields> = Prettify<
  {
    [K in keyof Fields as IsRequired<Fields[K]> extends true ? K : never]: CreateFieldValue<
      Fields[K]
    >;
  } & {
    [K in keyof Fields as IsRequired<Fields[K]> extends true ? never : K]?: CreateFieldValue<
      Fields[K]
    >;
  }
>;

export type CreateInput<S extends SchemaDefinition> = CreateFields<S["fields"]>;

export type RegistryByName<R extends Record<string, SchemaDefinition>> = {
  [K in keyof R as R[K] extends { name: infer Name extends string } ? Name : never]: R[K];
};

type FieldRef<F> = F extends { ref: infer Name extends string } ? Name : never;

export type PopulateField<
  Schema extends SchemaDefinition,
  Registry extends Record<string, SchemaDefinition>,
> = {
  [K in keyof Schema["fields"]]: FieldRef<Schema["fields"][K]> extends keyof RegistryByName<Registry>
    ? K
    : never;
}[keyof Schema["fields"]];

export type PopulatedDocument<
  Schema extends SchemaDefinition,
  Registry extends Record<string, SchemaDefinition>,
  Field extends keyof Schema["fields"],
> =
  FieldRef<Schema["fields"][Field]> extends infer Name extends keyof RegistryByName<Registry>
    ? RegistryByName<Registry>[Name] extends infer Referenced extends SchemaDefinition
      ? InferDocument<Referenced>
      : never
    : never;
