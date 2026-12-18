import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Decimal128, Long, ObjectId } from "mongodb";
import { z } from "zod";
import { createMonkkoClient } from "../src/connections/createConnection";
import { createModel } from "../src/models/createModel";
import { defineSchema, defineSubDocument, fields } from "../src/schemas";

const usersDb = "monkko-test-users";
const organisationsDb = "monkko-test-orgs";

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

const Manager = defineSchema({
  name: "Manager",
  db: usersDb,
  collection: "managers",
  fields: {
    name: fields.string({ required: true }),
  },
});

const Team = defineSchema({
  name: "Team",
  db: organisationsDb,
  collection: "teams",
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
    managerId: fields.objectId({ optional: true, ref: "Manager" }),
    mentorId: fields.objectId({ optional: true, ref: "Manager" }),
    teamId: fields.objectId({ optional: true, ref: "Team" }),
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
  managerId: z.string().optional(),
  mentorId: z.string().optional(),
  teamId: z.string().optional(),
});

const CreateManagerSchema = z.object({
  name: z.string(),
});

const CreateTeamSchema = z.object({
  name: z.string(),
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

type ManagerDocument = {
  _id: ObjectId;
  name: string;
};

type TeamDocument = {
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
  managerId?: ObjectId;
  mentorId?: ObjectId;
  teamId?: ObjectId;
};

const uri =
  process.env.MONGO_URI ??
  "mongodb://admin:password@127.0.0.1:27017/?authSource=admin";
const monkko = createMonkkoClient({ uri });
const organisationModel = createModel<OrganisationDocument>(
  Organisation,
  monkko,
  CreateOrganisationSchema,
);
const managerModel = createModel<ManagerDocument>(
  Manager,
  monkko,
  CreateManagerSchema,
);
const teamModel = createModel<TeamDocument>(Team, monkko, CreateTeamSchema);
const userModel = createModel<UserDocument>(User, monkko, CreateUserSchema);

const address: AddressDocument = {
  street: "1 Main",
  city: "Tbilisi",
  state: "TB",
  zip: "0100",
};

describe("model", () => {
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

  describe("writes", () => {
    it("creates, updates, and deletes a document", async () => {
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

      await userModel.update(
        { _id: created.insertedId },
        { $set: { name: "Grace Hopper" } },
      );
      const updated = await userModel.findOne({ _id: created.insertedId });
      expect(updated?.name).toBe("Grace Hopper");

      await userModel.delete({ _id: created.insertedId });
      expect(await userModel.findOne({ _id: created.insertedId })).toBeNull();
    });

    it("rejects an invalid document and does not insert it", async () => {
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
  });

  describe("populate", () => {
    it("fills a reference stored in another database", async () => {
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

    it("fills same-database references when several fields are populated", async () => {
      const manager = await managerModel.create({ name: "Lin" });
      const mentor = await managerModel.create({ name: "Grace" });
      const missingMentorId = new ObjectId();

      const full = await userModel.create({
        name: "Full",
        email: "full-agg@example.com",
        joinedAt,
        organisationId: organisationId.toHexString(),
        managerId: manager.insertedId.toHexString(),
        mentorId: mentor.insertedId.toHexString(),
      });
      const partial = await userModel.create({
        name: "Partial",
        email: "partial-agg@example.com",
        joinedAt,
        organisationId: organisationId.toHexString(),
        managerId: manager.insertedId.toHexString(),
        mentorId: missingMentorId.toHexString(),
      });

      const populated = await userModel
        .find({ _id: { $in: [full.insertedId, partial.insertedId] } })
        .populate<ManagerDocument, "managerId">("managerId")
        .populate<ManagerDocument, "mentorId">("mentorId");

      const byEmail = new Map(populated.map((user) => [user.email, user]));
      const fullUser = byEmail.get("full-agg@example.com");
      const partialUser = byEmail.get("partial-agg@example.com");

      const managerRef = fullUser?.managerId;
      const mentorRef = fullUser?.mentorId;
      expect(managerRef).toMatchObject({ name: "Lin" });
      expect(mentorRef).toMatchObject({ name: "Grace" });
      if (!managerRef || !mentorRef) {
        throw new Error("references were not populated");
      }
      expect(managerRef._id.equals(manager.insertedId)).toBe(true);
      expect(mentorRef._id.equals(mentor.insertedId)).toBe(true);

      expect(partialUser?.managerId).toMatchObject({ name: "Lin" });
      expect(partialUser?.mentorId).toBeInstanceOf(ObjectId);
      if (partialUser?.mentorId instanceof ObjectId) {
        expect(partialUser.mentorId.equals(missingMentorId)).toBe(true);
      }

      const json = await userModel
        .findOne({ _id: full.insertedId })
        .populate<ManagerDocument, "managerId">("managerId")
        .populate<ManagerDocument, "mentorId">("mentorId")
        .populate<OrganisationDocument, "organisationId">("organisationId")
        .toJSON();

      expect(json).toMatchObject({
        managerId: { _id: manager.insertedId.toHexString(), name: "Lin" },
        mentorId: { _id: mentor.insertedId.toHexString(), name: "Grace" },
        organisationId: { _id: organisationId.toHexString(), name: "Acme" },
      });
    });

    it("fills references stored in other databases when several fields are populated", async () => {
      const team = await teamModel.create({ name: "Platform" });
      const created = await userModel.create({
        name: "Cross",
        email: "cross-agg@example.com",
        joinedAt,
        organisationId: organisationId.toHexString(),
        teamId: team.insertedId.toHexString(),
      });

      const populated = await userModel
        .findOne({ _id: created.insertedId })
        .populate<OrganisationDocument, "organisationId">("organisationId")
        .populate<TeamDocument, "teamId">("teamId");

      expect(populated?.organisationId).toMatchObject({ name: "Acme" });
      expect(populated?.organisationId._id.equals(organisationId)).toBe(true);
      const teamRef = populated?.teamId;
      expect(teamRef).toMatchObject({ name: "Platform" });
      if (!teamRef) {
        throw new Error("teamId was not populated");
      }
      expect(teamRef._id.equals(team.insertedId)).toBe(true);
    });

    it("fills an array of ids and keeps a missing id", async () => {
      const manager = await managerModel.create({ name: "Lin" });
      const mentor = await managerModel.create({ name: "Grace" });
      const missingId = new ObjectId();
      const email = "array-agg@example.com";

      await monkko.client
        .db(usersDb)
        .collection("users")
        .insertOne({
          name: "Array",
          email,
          joinedAt,
          organisationId,
          managerId: [manager.insertedId, missingId],
          mentorId: mentor.insertedId,
        });

      const populated = await userModel
        .findOne({ email })
        .populate<ManagerDocument, "managerId">("managerId")
        .populate<ManagerDocument, "mentorId">("mentorId");

      expect(populated?.mentorId).toMatchObject({ name: "Grace" });
      const refs = populated?.managerId;
      expect(Array.isArray(refs)).toBe(true);
      if (!Array.isArray(refs)) {
        throw new Error("managerId was not populated as an array");
      }
      expect(refs[0]).toMatchObject({ name: "Lin" });
      expect(refs[1]).toBeInstanceOf(ObjectId);
      if (refs[1] instanceof ObjectId) {
        expect(refs[1].equals(missingId)).toBe(true);
      }
    });
  });

  describe("toJSON", () => {
    it("serializes a populated document as plain JSON", async () => {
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
      await monkko.client
        .db(usersDb)
        .collection("users")
        .insertOne({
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
});
