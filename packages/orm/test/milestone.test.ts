import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import { createMonkkoClient } from "../src/connections/createConnection";
import { createModel } from "../src/models/createModel";
import { defineSchema, fields } from "../src/schemas";

const dbName = "monkko-milestone";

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
    name: fields.string({ required: true, minLength: 1 }),
    email: fields.string({ required: true }),
    joinedAt: fields.date({ required: true }),
    organisationId: fields.objectId({ required: true, ref: "Organisation" }),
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
  joinedAt: Date;
  organisationId: ObjectId;
};

const monkko = createMonkkoClient({ uri: "mongodb://127.0.0.1:27017" });
const organisationModel = createModel<OrganisationDocument>(Organisation, monkko);
const userModel = createModel<UserDocument>(User, monkko);

describe("model milestone", () => {
  const email = "ada@example.com";
  const joinedAt = new Date("2024-01-02T03:04:05.678Z");
  let organisationId: ObjectId;
  let userId: ObjectId;

  beforeAll(async () => {
    await monkko.connect();
    await monkko.client.db(dbName).dropDatabase();

    const organisation = await organisationModel.create({ name: "Acme" });
    organisationId = organisation.insertedId;

    const user = await userModel.create({
      name: "Ada",
      email,
      joinedAt,
      organisationId,
    });
    userId = user.insertedId;
  });

  afterAll(async () => {
    await monkko.client.db(dbName).dropDatabase();
    await monkko.close();
  });

  it("creates a document", async () => {
    const stored = await userModel.findOne({ _id: userId });

    expect(stored).not.toBeNull();
    if (!stored) {
      return;
    }

    expect(stored.name).toBe("Ada");
    expect(stored.email).toBe(email);
    expect(stored.joinedAt).toEqual(joinedAt);
    expect(stored.organisationId.equals(organisationId)).toBe(true);
  });

  // Fails until create() validates the schema.
  it("rejects a create that violates the schema", async () => {
    await expect(
      userModel.create({
        name: "",
        email: "invalid@example.com",
        joinedAt,
        organisationId,
      }),
    ).rejects.toThrow();
  });

  it("populates a reference", async () => {
    const populated = await userModel
      .findOne({ _id: userId })
      .populate<OrganisationDocument, "organisationId">("organisationId");

    expect(populated).not.toBeNull();
    if (!populated) {
      return;
    }

    expect(populated.organisationId).toMatchObject({ name: "Acme" });
    expect(populated.organisationId._id.equals(organisationId)).toBe(true);
  });

  it("serializes ObjectId and Date as plain strings", async () => {
    const json = await userModel.findOne({ _id: userId }).toJSON();

    expect(json).toEqual({
      _id: userId.toHexString(),
      name: "Ada",
      email,
      joinedAt: joinedAt.toISOString(),
      organisationId: organisationId.toHexString(),
    });
  });
});
