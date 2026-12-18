import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Decimal128, Long, ObjectId } from "mongodb";
import { z } from "zod";
import { createMonkkoClient } from "../src/connections/createConnection";
import { createModel } from "../src/models/createModel";
import { defineSchema, defineSubDocument, fields } from "../src/schemas";

const usersDb = "monkko-milestone-users";
const organisationsDb = "monkko-milestone-orgs";

const Address = defineSubDocument({
  street: fields.string({ required: true }),
  city: fields.string({ required: true }),
  state: fields.string({ required: true }),
  zip: fields.string({ required: true }),
});

const Organisation = defineSchema({
  name: "Organisation",
  db: organisationsDb,
  collection: "organisations",
  fields: {
    name: fields.string({ required: true }),
  },
});

const User = defineSchema({
  name: "User",
  db: usersDb,
  collection: "users",
  fields: {
    name: fields.string({ required: true }),
    email: fields.string({ required: true }),
    joinedAt: fields.date({ required: true }),
    address: Address({ optional: true }),
    organisationId: fields.objectId({ required: true, ref: "Organisation" }),
  },
});

const AddressSchema = z.object({
  street: z.string(),
  city: z.string(),
  state: z.string(),
  zip: z.string(),
});

const CreateOrganisationSchema = z.object({
  name: z.string(),
});

const CreateUserSchema = z.object({
  name: z.string(),
  email: z.string(),
  joinedAt: z.date(),
  address: AddressSchema.optional(),
  organisationId: z.string(),
});

type AddressDocument = {
  street: string;
  city: string;
  state: string;
  zip: string;
};

type OrganisationDocument = {
  _id: ObjectId;
  name: string;
};

type UserDocument = {
  _id: ObjectId;
  name: string;
  email: string;
  joinedAt: Date;
  address?: AddressDocument;
  organisationId: ObjectId;
};

const uri = process.env.MONGO_URI ?? "mongodb://admin:password@127.0.0.1:27017/?authSource=admin";
const monkko = createMonkkoClient({ uri });
const organisationModel = createModel<OrganisationDocument>(
  Organisation,
  monkko,
  CreateOrganisationSchema,
);
const userModel = createModel<UserDocument>(User, monkko, CreateUserSchema);

const address: AddressDocument = {
  street: "1 Main",
  city: "Tbilisi",
  state: "TB",
  zip: "0100",
};

describe("model milestone", () => {
  const joinedAt = new Date("2024-01-02T03:04:05.678Z");
  let organisationId: ObjectId;

  beforeAll(async () => {
    await monkko.connect();
    await monkko.client.db(usersDb).dropDatabase();
    await monkko.client.db(organisationsDb).dropDatabase();

    const organisation = await organisationModel.create({ name: "Acme" });
    organisationId = organisation.insertedId;
  });

  afterAll(async () => {
    await monkko.client.db(usersDb).dropDatabase();
    await monkko.client.db(organisationsDb).dropDatabase();
    await monkko.close();
  });

  it("creates, updates, and deletes a user", async () => {
    const created = await userModel.create({
      name: "Grace",
      email: "grace@example.com",
      joinedAt,
      address,
      organisationId: organisationId.toHexString(),
    });

    const stored = await userModel.findOne({ _id: created.insertedId });
    expect(stored?.name).toBe("Grace");
    expect(stored?.email).toBe("grace@example.com");

    await userModel.update({ _id: created.insertedId }, { $set: { name: "Grace Hopper" } });
    const updated = await userModel.findOne({ _id: created.insertedId });
    expect(updated?.name).toBe("Grace Hopper");

    await userModel.delete({ _id: created.insertedId });
    expect(await userModel.findOne({ _id: created.insertedId })).toBeNull();
  });

  it("rejects a create missing email without inserting", async () => {
    const users = monkko.client.db(usersDb).collection("users");
    const before = await users.countDocuments();

    const invalid = {
      name: "No Email",
      joinedAt,
      address,
      organisationId: organisationId.toHexString(),
    };

    await expect(userModel.create(invalid)).rejects.toThrow();
    expect(await users.countDocuments()).toBe(before);
  });

  it("stores an objectId hex string as an ObjectId", async () => {
    const created = await userModel.create({
      name: "Hex",
      email: "hex@example.com",
      joinedAt,
      organisationId: organisationId.toHexString(),
    });

    const stored = await userModel.findOne({ _id: created.insertedId });
    expect(stored?.organisationId).toBeInstanceOf(ObjectId);
    expect(stored?.organisationId.equals(organisationId)).toBe(true);
  });

  it("populates organisationId from another database", async () => {
    const created = await userModel.create({
      name: "Ada",
      email: "ada@example.com",
      joinedAt,
      address,
      organisationId: organisationId.toHexString(),
    });

    const populated = await userModel
      .findOne({ _id: created.insertedId })
      .populate<OrganisationDocument, "organisationId">("organisationId");

    expect(populated?.organisationId).toMatchObject({ name: "Acme" });
    expect(populated?.organisationId._id.equals(organisationId)).toBe(true);
  });

  it("serializes populated documents as plain JSON", async () => {
    const created = await userModel.create({
      name: "Ada",
      email: "ada-json@example.com",
      joinedAt,
      address,
      organisationId: organisationId.toHexString(),
    });

    const json = await userModel
      .findOne({ _id: created.insertedId })
      .populate<OrganisationDocument, "organisationId">("organisationId")
      .toJSON();

    expect(json).toEqual({
      _id: created.insertedId.toHexString(),
      name: "Ada",
      email: "ada-json@example.com",
      joinedAt: joinedAt.toISOString(),
      address,
      organisationId: {
        _id: organisationId.toHexString(),
        name: "Acme",
      },
    });
  });

  it("serializes Long and Decimal128 as plain values", async () => {
    const email = "bson@example.com";
    await monkko.client.db(usersDb).collection("users").insertOne({
      name: "Bson",
      email,
      joinedAt,
      organisationId,
      balance: Decimal128.fromString("1.25"),
      legacyCount: Long.fromString("9007199254740993"),
    });

    const json = await userModel.findOne({ email }).toJSON();

    expect(json).toMatchObject({
      balance: "1.25",
      legacyCount: "9007199254740993",
    });
  });
});
