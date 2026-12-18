import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Decimal128, Long, ObjectId } from "mongodb";
import type { CommandStartedEvent } from "mongodb";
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

const Team = defineSchema({
  name: "Team",
  db: usersDb,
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

const CreateTeamSchema = z.object({
  name: z.string(),
});

const CreateUserSchema = z.object({
  name: z.string(),
  email: z.string(),
  joinedAt: z.date(),
  address: AddressSchema.optional(),
  organisationId: z.string(),
  teamId: z.string().optional(),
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
  teamId?: ObjectId;
};

const uri = process.env.MONGO_URI ?? "mongodb://admin:password@127.0.0.1:27017/?authSource=admin";
const monkko = createMonkkoClient({
  uri,
  mongoClientOptions: { monitorCommands: true },
});
const organisationModel = createModel<OrganisationDocument>(
  Organisation,
  monkko,
  CreateOrganisationSchema,
);
const teamModel = createModel<TeamDocument>(Team, monkko, CreateTeamSchema);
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

  it("populates every chained field with batched _id lookups", async () => {
    const team = await teamModel.create({ name: "Platform" });
    await userModel.create({
      name: "List A",
      email: "list-a@example.com",
      joinedAt,
      organisationId: organisationId.toHexString(),
      teamId: team.insertedId.toHexString(),
    });
    await userModel.create({
      name: "List B",
      email: "list-b@example.com",
      joinedAt,
      organisationId: organisationId.toHexString(),
      teamId: team.insertedId.toHexString(),
    });

    const finds: CommandStartedEvent[] = [];
    const onStarted = (event: CommandStartedEvent) => {
      if (!isRelatedPopulateFind(event)) return;
      finds.push(event);
    };

    monkko.client.on("commandStarted", onStarted);

    try {
      const users = await userModel
        .find({ email: { $in: ["list-a@example.com", "list-b@example.com"] } })
        .populate<OrganisationDocument, "organisationId">("organisationId")
        .populate<TeamDocument, "teamId">("teamId");

      expect(users).toHaveLength(2);
      for (const user of users) {
        expect(user.organisationId).toMatchObject({ name: "Acme" });
        expect(user.teamId).toMatchObject({ name: "Platform" });
      }
    } finally {
      monkko.client.off("commandStarted", onStarted);
    }

    expect(finds.map((event) => event.command.find).sort()).toEqual([
      "organisations",
      "teams",
    ]);
    for (const event of finds) {
      expect(idInClause(event)).toHaveLength(1);
    }

    const organisationFind = finds.find(
      (event) => event.command.find === "organisations",
    );
    const explained = await monkko.client
      .db(organisationsDb)
      .collection("organisations")
      .find(organisationFind?.command.filter ?? {})
      .explain("executionStats");

    const stages = planStages(explained);
    const usesIdIndex =
      planIndexNames(explained).includes("_id_") ||
      stages.includes("IDHACK") ||
      stages.includes("EXPRESS_IXSCAN");
    expect(usesIdIndex).toBe(true);
  });

  it("stays on indexed lookups when aggregation is requested across databases", async () => {
    const team = await teamModel.create({ name: "Core" });
    const created = await userModel.create({
      name: "Lin",
      email: "lin@example.com",
      joinedAt,
      organisationId: organisationId.toHexString(),
      teamId: team.insertedId.toHexString(),
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const populated = await userModel
        .findOne({ _id: created.insertedId })
        .populate<OrganisationDocument, "organisationId">("organisationId", {
          strategy: "aggregation",
        })
        .populate<TeamDocument, "teamId">("teamId", {
          strategy: "aggregation",
        });

      expect(populated?.organisationId).toMatchObject({ name: "Acme" });
      expect(populated?.teamId).toMatchObject({ name: "Core" });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("cannot join across databases"),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps indexed lookups when same-database aggregation is requested", async () => {
    const team = await teamModel.create({ name: "SameDb" });
    const created = await userModel.create({
      name: "Same",
      email: "same@example.com",
      joinedAt,
      organisationId: organisationId.toHexString(),
      teamId: team.insertedId.toHexString(),
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const populated = await userModel
        .findOne({ _id: created.insertedId })
        .populate<TeamDocument, "teamId">("teamId", { strategy: "aggregation" });

      expect(populated?.teamId).toMatchObject({ name: "SameDb" });
      expect(populated?.organisationId.equals(organisationId)).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("not implemented"));
    } finally {
      warn.mockRestore();
    }
  });
});

function isRelatedPopulateFind(event: CommandStartedEvent): boolean {
  return (
    event.commandName === "find" &&
    (event.command.find === "organisations" || event.command.find === "teams")
  );
}

function idInClause(event: CommandStartedEvent): unknown[] {
  const filter: unknown = event.command.filter;
  if (typeof filter !== "object" || filter === null || !("_id" in filter)) {
    return [];
  }

  const idFilter: unknown = filter._id;
  if (typeof idFilter !== "object" || idFilter === null || !("$in" in idFilter)) {
    return [];
  }

  return Array.isArray(idFilter.$in) ? idFilter.$in : [];
}

function planStages(plan: unknown): string[] {
  if (typeof plan !== "object" || plan === null) return [];

  const stages: string[] = [];
  if ("stage" in plan && typeof plan.stage === "string") {
    stages.push(plan.stage);
  }
  if ("queryPlanner" in plan) stages.push(...planStages(plan.queryPlanner));
  if ("inputStage" in plan) stages.push(...planStages(plan.inputStage));
  if ("queryPlan" in plan) stages.push(...planStages(plan.queryPlan));
  if ("winningPlan" in plan) stages.push(...planStages(plan.winningPlan));
  if ("inputStages" in plan && Array.isArray(plan.inputStages)) {
    for (const input of plan.inputStages) stages.push(...planStages(input));
  }

  return stages;
}

function planIndexNames(plan: unknown): string[] {
  if (typeof plan !== "object" || plan === null) return [];

  const names: string[] = [];
  if ("indexName" in plan && typeof plan.indexName === "string") {
    names.push(plan.indexName);
  }
  if ("queryPlanner" in plan) names.push(...planIndexNames(plan.queryPlanner));
  if ("inputStage" in plan) names.push(...planIndexNames(plan.inputStage));
  if ("queryPlan" in plan) names.push(...planIndexNames(plan.queryPlan));
  if ("winningPlan" in plan) names.push(...planIndexNames(plan.winningPlan));
  if ("inputStages" in plan && Array.isArray(plan.inputStages)) {
    for (const input of plan.inputStages) names.push(...planIndexNames(input));
  }

  return names;
}
