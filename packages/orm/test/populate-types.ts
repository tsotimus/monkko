import type { ObjectId } from "mongodb";
import { createMonkkoClient } from "../src/connections/createConnection";
import { createModel } from "../src/models/createModel";
import { defineSchema, defineSubDocument, fields } from "../src/schemas";
import type { InferDocument } from "../src/schemas/infer";

const Address = defineSubDocument({
  street: fields.string({ required: true }),
  city: fields.string({ required: true }),
});

const Organisation = defineSchema({
  name: "Organisation",
  db: "orgs",
  collection: "organisations",
  fields: {
    name: fields.string({ required: true }),
  },
});

const User = defineSchema({
  name: "User",
  db: "users",
  collection: "users",
  fields: {
    name: fields.string({ required: true }),
    email: fields.string({ required: true }),
    joinedAt: fields.date({ required: true }),
    age: fields.number({ required: false }),
    address: Address({ optional: true }),
    organisationId: fields.objectId({ required: true, ref: "Organisation" }),
  },
});

type Assert<T extends true> = T;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type UserDocument = InferDocument<typeof User>;
type OrganisationDocument = InferDocument<typeof Organisation>;

const monkko = createMonkkoClient({ uri: "mongodb://127.0.0.1:27017" });
const userModel = createModel(User, monkko, {
  safeParse: () => ({ success: true }),
}, { User, Organisation });

const populated = userModel.findOne({ name: "Ada" }).populate("organisationId");
type Populated = NonNullable<Awaited<typeof populated>>;
type Json = NonNullable<Awaited<ReturnType<typeof populated.toJSON>>>;

const _userName: Assert<Equal<UserDocument["name"], string>> = true;
const _userAge: Assert<Equal<UserDocument["age"], number | undefined>> = true;
const _userAddress: Assert<
  Equal<UserDocument["address"], { street: string; city: string } | undefined>
> = true;
const _userOrgId: Assert<Equal<UserDocument["organisationId"], ObjectId>> = true;
const _populatedOrg: Assert<Equal<Populated["organisationId"], OrganisationDocument>> = true;
const _populatedDate: Assert<Equal<Populated["joinedAt"], Date>> = true;
const _jsonId: Assert<Equal<Json["_id"], string>> = true;
const _jsonDate: Assert<Equal<Json["joinedAt"], string>> = true;
const _jsonAddress: Assert<
  Equal<Json["address"], { street: string; city: string } | undefined>
> = true;
const _jsonOrg: Assert<
  Equal<Json["organisationId"], { _id: string; name: string }>
> = true;

void [
  populated,
  _userName,
  _userAge,
  _userAddress,
  _userOrgId,
  _populatedOrg,
  _populatedDate,
  _jsonId,
  _jsonDate,
  _jsonAddress,
  _jsonOrg,
];
