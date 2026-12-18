import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ObjectId, type IndexDescriptionInfo } from "mongodb";
import { z } from "zod";
import { createMonkkoClient } from "../src/connections/createConnection";
import { createModel } from "../src/models/createModel";
import { IndexConflictError, UniqueConstraintError } from "../src/models/errors";
import { syncIndexes } from "../src/models/syncIndexes";
import { defineIndex, defineSchema, defineSubDocument, fields, schemaIndexes } from "../src/schemas";

const dbName = "monkko-indexes";

const Address = defineSubDocument({
  zip: fields.string({ required: true, unique: true }),
});

const RequiredProfile = defineSubDocument({
  code: fields.string({ required: true, unique: true }),
});

const Organisation = defineSchema({
  name: "Organisation",
  db: dbName,
  collection: "organisations",
  fields: {
    name: fields.string({ required: true }),
  },
});

const User = defineSchema({
  name: "User",
  db: dbName,
  collection: "users",
  fields: {
    name: fields.string({ required: true }),
    email: fields.string({ required: true, unique: true, index: true }),
    nickname: fields.string({ optional: true, unique: true }),
    code: fields.string({ required: false, unique: true }),
    address: Address({ optional: true }),
    profile: RequiredProfile({ required: true }),
    organisationId: fields.objectId({ required: true, ref: "Organisation" }),
  },
  indexes: [
    defineIndex({ equality: ["organisationId", "name"] }),
    defineIndex({ equality: ["email"], unique: true, name: "users_email" }),
  ],
});

const Profile = defineSchema({
  name: "Profile",
  db: dbName,
  collection: "profiles",
  fields: {
    handle: fields.string({ required: true, unique: true }),
  },
});

const Note = defineSchema({
  name: "Note",
  db: dbName,
  collection: "notes",
  fields: {
    body: fields.string({ required: true }),
  },
});

type OrganisationDocument = {
  _id: ObjectId;
  name: string;
};

type UserDocument = {
  _id: ObjectId;
  name: string;
  email: string;
  nickname?: string;
  code?: string;
  address?: { zip: string };
  profile: { code: string };
  organisationId: ObjectId;
};

const CreateOrganisationSchema = z.object({
  name: z.string(),
});

const CreateUserSchema = z.object({
  name: z.string(),
  email: z.string(),
  nickname: z.string().optional(),
  code: z.string().optional(),
  address: z.object({ zip: z.string() }).optional(),
  profile: z.object({ code: z.string() }),
  organisationId: z.string(),
});

const CreateProfileSchema = z.object({
  handle: z.string(),
});

const CreateNoteSchema = z.object({
  body: z.string(),
});

const uri = process.env.MONGO_URI ?? "mongodb://admin:password@127.0.0.1:27017/?authSource=admin";
const monkko = createMonkkoClient({
  uri,
  mongoClientOptions: { serverSelectionTimeoutMS: 3000 },
});
const organisationModel = createModel<OrganisationDocument>(
  Organisation,
  monkko,
  CreateOrganisationSchema,
);
const userModel = createModel<UserDocument>(User, monkko, CreateUserSchema);
const profileModel = createModel<{ _id: ObjectId; handle: string }>(
  Profile,
  monkko,
  CreateProfileSchema,
);

function indexMatching(
  indexes: IndexDescriptionInfo[],
  fields: Record<string, 1 | -1>,
  options: { unique?: boolean; sparse?: boolean } = {},
): IndexDescriptionInfo | undefined {
  return indexes.find((info) => {
    const expected = Object.entries(fields);
    const actual = Object.entries(info.key);
    if (expected.length !== actual.length) {
      return false;
    }
    for (let i = 0; i < expected.length; i++) {
      const left = expected[i];
      const right = actual[i];
      if (!left || !right || left[0] !== right[0] || left[1] !== right[1]) {
        return false;
      }
    }
    return (
      (info.unique === true) === (options.unique === true) &&
      (info.sparse === true) === (options.sparse === true)
    );
  });
}

describe("schema indexes", () => {
  it("builds unique, sparse, and compound indexes from the schema", () => {
    expect(userModel.indexes).toEqual([
      { keys: ["email"], unique: true, name: "users_email" },
      { keys: ["nickname"], unique: true, sparse: true },
      { keys: ["code"], unique: true, sparse: true },
      { keys: ["address.zip"], unique: true, sparse: true },
      { keys: ["profile.code"], unique: true },
      { keys: ["organisationId", "name"] },
    ]);
  });

  it("orders a compound index as equality, then sort, then range", () => {
    expect(
      defineIndex({
        equality: ["organisationId", "status"],
        sort: ["-createdAt"],
        range: ["age"],
      }),
    ).toEqual({
      keys: ["organisationId", "status", "-createdAt", "age"],
    });
  });

  it("rejects a descending field outside sort", () => {
    expect(() => defineIndex({ equality: ["-createdAt"] })).toThrow(
      '"-createdAt" is descending. Put it in sort.',
    );
  });

  it("rejects a field repeated in one index", () => {
    expect(() => defineIndex({ equality: ["email"], range: ["email"] })).toThrow(
      'Index field "email" is listed more than once',
    );
    expect(() =>
      defineSchema({
        name: "User",
        db: "app",
        collection: "users",
        fields: {},
        indexes: [{ keys: ["email", "-email"] }],
      }),
    ).toThrow('Schema "User" lists "email" more than once');
  });

  it("rejects an index with no fields", () => {
    expect(() =>
      defineSchema({
        name: "User",
        db: "app",
        collection: "users",
        fields: {},
        indexes: [{ keys: [] }],
      }),
    ).toThrow('Schema "User" has an index with no fields');
  });

  it("rejects two indexes on the same keys with different options", () => {
    const conflicting = defineSchema({
      name: "User",
      db: "app",
      collection: "users",
      fields: {
        email: fields.string({ required: true, unique: true }),
      },
      indexes: [{ keys: ["email"] }],
    });

    expect(() => schemaIndexes(conflicting)).toThrow(
      'Schema "User" has conflicting indexes on (email)',
    );
  });

  it("rejects a shorter index that a compound already covers", () => {
    const redundant = defineSchema({
      name: "User",
      db: "app",
      collection: "users",
      fields: {
        organisationId: fields.objectId({ required: true, index: true }),
      },
      indexes: [defineIndex({ equality: ["organisationId", "name"] })],
    });

    expect(() => schemaIndexes(redundant)).toThrow(
      'Schema "User" index (organisationId) is redundant. Leading fields of (organisationId, name) already serve those queries. Remove the shorter index.',
    );
  });

  it("keeps a unique field index beside a longer compound index", () => {
    const schema = defineSchema({
      name: "User",
      db: "app",
      collection: "users",
      fields: {
        email: fields.string({ required: true, unique: true }),
      },
      indexes: [defineIndex({ equality: ["email", "organisationId"] })],
    });

    expect(schemaIndexes(schema)).toEqual([
      { keys: ["email"], unique: true },
      { keys: ["email", "organisationId"] },
    ]);
  });
});

describe("model indexes and findById", () => {
  let organisationId: ObjectId;

  beforeAll(async () => {
    await monkko.connect();
    await monkko.client.db(dbName).dropDatabase();
    const organisation = await organisationModel.create({ name: "Acme" });
    organisationId = organisation.insertedId;
  });

  afterAll(async () => {
    await monkko.client.db(dbName).dropDatabase();
    await monkko.close();
  });

  it("creates indexes on the first write", async () => {
    const Signup = defineSchema({
      name: "Signup",
      db: dbName,
      collection: "signups",
      fields: {
        email: fields.string({ required: true, unique: true }),
      },
    });
    const signupsModel = createModel<{ _id: ObjectId; email: string }>(
      Signup,
      monkko,
      z.object({ email: z.string() }),
    );
    const signups = monkko.client.db(dbName).collection("signups");

    await expect(signups.indexInformation({ full: true })).rejects.toThrow();
    await signupsModel.create({ email: "signup@example.com" });

    const indexes = await signups.indexInformation({ full: true });
    expect(indexMatching(indexes, { email: 1 }, { unique: true })).toBeTruthy();
  });

  it("loads a document by the _id index", async () => {
    const created = await userModel.create({
      name: "Ada",
      email: "ada@example.com",
      profile: { code: "ada-code" },
      organisationId: organisationId.toHexString(),
    });

    const indexes = await monkko.client.db(dbName).collection("users").indexInformation({ full: true });
    expect(indexMatching(indexes, { email: 1 }, { unique: true })?.name).toBe("users_email");
    expect(indexMatching(indexes, { nickname: 1 }, { unique: true, sparse: true })).toBeTruthy();
    expect(indexMatching(indexes, { code: 1 }, { unique: true, sparse: true })).toBeTruthy();
    expect(indexMatching(indexes, { "address.zip": 1 }, { unique: true, sparse: true })).toBeTruthy();
    expect(indexMatching(indexes, { "profile.code": 1 }, { unique: true })).toBeTruthy();
    expect(indexMatching(indexes, { organisationId: 1 })).toBeUndefined();
    expect(indexMatching(indexes, { organisationId: 1, name: 1 })).toBeTruthy();

    const byHex = await userModel.findById(created.insertedId.toHexString());
    const byObjectId = await userModel.findById(created.insertedId);
    expect(byHex?._id.equals(created.insertedId)).toBe(true);
    expect(byObjectId?.email).toBe("ada@example.com");

    const json = await userModel.findById(created.insertedId).toJSON();
    expect(json).toMatchObject({
      _id: created.insertedId.toHexString(),
      email: "ada@example.com",
    });

    const populated = await userModel
      .findById(created.insertedId.toHexString())
      .populate<OrganisationDocument, "organisationId">("organisationId");
    expect(populated?.organisationId).toMatchObject({ name: "Acme" });

    expect(await userModel.findById(new ObjectId())).toBeNull();
    expect(await userModel.findById("not-an-id")).toBeNull();
    expect(await userModel.findById("123456789012")).toBeNull();
    expect(await userModel.findById("not-an-id").toJSON()).toBeNull();
  });

  it("does not query when the id cannot be an ObjectId", async () => {
    const closed = createMonkkoClient({
      uri,
      mongoClientOptions: { serverSelectionTimeoutMS: 3000 },
    });
    await closed.connect();
    await closed.close();

    const notes = createModel<{ _id: ObjectId; body: string }>(Note, closed, CreateNoteSchema);
    await expect(notes.findById("not-an-id")).resolves.toBeNull();
    await expect(notes.findById("123456789012").toJSON()).resolves.toBeNull();
    await expect(notes.findById(new ObjectId().toHexString())).rejects.toThrow();
  });

  it("syncs every model once, then again only when an index is missing", async () => {
    const profiles = monkko.client.db(dbName).collection("profiles");
    expect(await profiles.indexInformation({ full: true }).catch(() => [])).toEqual([]);

    expect(profileModel.indexes).toEqual([{ keys: ["handle"], unique: true }]);

    await syncIndexes();
    const created = await profiles.indexInformation({ full: true });
    expect(indexMatching(created, { handle: 1 }, { unique: true })).toBeTruthy();

    const second = await userModel.syncIndexes();
    expect(second.created).toEqual([]);
    expect(second.existing).toContain("users_email");

    const users = monkko.client.db(dbName).collection("users");
    await users.dropIndex("users_email");
    const restored = await userModel.syncIndexes();
    expect(restored.created).toContain("users_email");
    const indexes = await users.indexInformation({ full: true });
    expect(indexMatching(indexes, { email: 1 }, { unique: true })?.name).toBe("users_email");
  });

  it("rejects duplicate unique values and allows omitted sparse fields", async () => {
    await userModel.syncIndexes();

    const base = {
      name: "Grace",
      profile: { code: "grace-code" },
      organisationId: organisationId.toHexString(),
    };

    await userModel.create({ ...base, email: "grace@example.com" });
    await userModel.create({ ...base, email: "grace-2@example.com", profile: { code: "grace-2" } });

    await expect(
      userModel.create({ ...base, email: "grace@example.com", profile: { code: "other" } }),
    ).rejects.toMatchObject({
      name: "UniqueConstraintError",
      message: "Duplicate value for unique field: email",
      keyValue: { email: "grace@example.com" },
    });

    await userModel.create({
      ...base,
      email: "nick-a@example.com",
      nickname: "shared",
      profile: { code: "nick-a" },
    });
    await expect(
      userModel.create({
        ...base,
        email: "nick-b@example.com",
        nickname: "shared",
        profile: { code: "nick-b" },
      }),
    ).rejects.toBeInstanceOf(UniqueConstraintError);

    await expect(
      userModel.update(
        { email: "grace-2@example.com" },
        { $set: { email: "grace@example.com" } },
      ),
    ).rejects.toBeInstanceOf(UniqueConstraintError);
  });

  it("leaves an existing index in place when its options differ", async () => {
    const conflicts = monkko.client.db(dbName).collection("conflicts");
    await conflicts.createIndex({ email: 1 });

    const Clash = defineSchema({
      name: "Clash",
      db: dbName,
      collection: "conflicts",
      fields: {
        email: fields.string({ required: true, unique: true }),
      },
    });
    const clashModel = createModel<{ _id: ObjectId; email: string }>(
      Clash,
      monkko,
      z.object({ email: z.string() }),
    );

    await expect(clashModel.syncIndexes()).rejects.toBeInstanceOf(IndexConflictError);
    const indexes = await conflicts.indexInformation({ full: true });
    expect(indexMatching(indexes, { email: 1 })).toBeTruthy();
    expect(indexMatching(indexes, { email: 1 }, { unique: true })).toBeUndefined();
  });
});
