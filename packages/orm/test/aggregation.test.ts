import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { createMonkkoClient } from "../src/connections/createConnection";
import { createModel } from "../src/models/createModel";
import { defineSchema, defineSubDocument, fields } from "../src/schemas";

/**
 * Common aggregation DX these tests lock in:
 *
 * ```ts
 * const report = await userModel
 *   .aggregate()
 *   .match({ score: { $gte: 10 } })
 *   .lookup("teamId", teamModel)
 *   .match({ "teamId.name": "Core" })
 *   .group({
 *     by: "teamId.name",
 *     count: { $sum: 1 },
 *     totalScore: { $sum: "$score" },
 *   })
 *   .match({ count: { $gte: 2 } })
 *   .sort({ totalScore: -1 })
 *   .limit(10);
 * ```
 *
 * `aggregate()` starts a typed builder. Each stage returns a builder whose
 * document type matches that stage. The chain is awaitable, like `find()`.
 * `aggregate(pipeline)` is the escape hatch for stages the builder does not
 * cover yet; the caller supplies the result type.
 */

const appDb = "monkko-aggregation";
const otherDb = "monkko-aggregation-orgs";

const Organisation = defineSchema({
  name: "Organisation",
  db: otherDb,
  collection: "organisations",
  fields: {
    name: fields.string({ required: true }),
  },
});

const Team = defineSchema({
  name: "Team",
  db: appDb,
  collection: "teams",
  fields: {
    name: fields.string({ required: true }),
  },
});

const Address = defineSubDocument({
  city: fields.string({ required: true }),
});

const User = defineSchema({
  name: "User",
  db: appDb,
  collection: "users",
  fields: {
    name: fields.string({ required: true }),
    email: fields.string({ required: true }),
    score: fields.number({ required: true }),
    joinedAt: fields.date({ required: true }),
    address: Address({ optional: true }),
    organisationId: fields.objectId({ required: true, ref: "Organisation" }),
    teamId: fields.objectId({ optional: true, ref: "Team" }),
  },
});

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
  score: number;
  joinedAt: Date;
  tags?: string[];
  address?: { city: string };
  organisationId: ObjectId;
  teamId?: ObjectId;
};

const uri =
  process.env.MONGO_URI ?? "mongodb://admin:password@127.0.0.1:27017/?authSource=admin";
const monkko = createMonkkoClient({ uri });

const organisationModel = createModel<OrganisationDocument, typeof Organisation>(
  Organisation,
  monkko,
  z.object({ name: z.string() }),
);
const teamModel = createModel<TeamDocument, typeof Team>(
  Team,
  monkko,
  z.object({ name: z.string() }),
);
const userModel = createModel<UserDocument, typeof User>(
  User,
  monkko,
  z.object({
    name: z.string(),
    email: z.string(),
    score: z.number(),
    joinedAt: z.date(),
    tags: z.array(z.string()).optional(),
    address: z.object({ city: z.string() }).optional(),
    organisationId: z.string(),
    teamId: z.string().optional(),
  }),
);

describe("typed aggregations", () => {
  const joinedAt = new Date("2024-06-01T12:00:00.000Z");
  let organisationId: ObjectId;
  let coreTeamId: ObjectId;
  let otherTeamId: ObjectId;

  beforeAll(async () => {
    await monkko.connect();
    await monkko.client.db(appDb).dropDatabase();
    await monkko.client.db(otherDb).dropDatabase();

    const organisation = await organisationModel.create({ name: "Acme" });
    organisationId = organisation.insertedId;

    const core = await teamModel.create({ name: "Core" });
    const other = await teamModel.create({ name: "Other" });
    coreTeamId = core.insertedId;
    otherTeamId = other.insertedId;

    await userModel.create({
      name: "Ada",
      email: "ada@example.com",
      score: 30,
      joinedAt,
      tags: ["math", "code"],
      address: { city: "Tbilisi" },
      organisationId: organisationId.toHexString(),
      teamId: coreTeamId.toHexString(),
    });
    await userModel.create({
      name: "Grace",
      email: "grace@example.com",
      score: 20,
      joinedAt: new Date("2024-06-02T12:00:00.000Z"),
      tags: ["code"],
      address: { city: "London" },
      organisationId: organisationId.toHexString(),
      teamId: coreTeamId.toHexString(),
    });
    await userModel.create({
      name: "Lin",
      email: "lin@example.com",
      score: 10,
      joinedAt: new Date("2024-06-03T12:00:00.000Z"),
      organisationId: organisationId.toHexString(),
      teamId: otherTeamId.toHexString(),
    });
    await userModel.create({
      name: "No Team",
      email: "noteam@example.com",
      score: 5,
      joinedAt: new Date("2024-06-04T12:00:00.000Z"),
      organisationId: organisationId.toHexString(),
    });
  });

  afterAll(async () => {
    await monkko.client.db(appDb).dropDatabase();
    await monkko.client.db(otherDb).dropDatabase();
    await monkko.close();
  });

  it("returns every document when the pipeline is empty", async () => {
    const users = await userModel.aggregate();
    expect(users).toHaveLength(4);
    expect(users.map((user) => user.email).sort()).toEqual([
      "ada@example.com",
      "grace@example.com",
      "lin@example.com",
      "noteam@example.com",
    ]);
  });

  it("filters, sorts, skips, and limits like a typed find", async () => {
    const users = await userModel
      .aggregate()
      .match({ score: { $gte: 10 } })
      .sort({ score: -1 })
      .skip(1)
      .limit(1);

    expect(users).toHaveLength(1);
    expect(users[0]?.name).toBe("Grace");
    expect(users[0]?.score).toBe(20);
  });

  it("matches nested schema fields", async () => {
    const users = await userModel.aggregate().match({ "address.city": "Tbilisi" });
    expect(users).toHaveLength(1);
    expect(users[0]?.name).toBe("Ada");
  });

  it("returns one document or null", async () => {
    const ada = await userModel.aggregate().match({ email: "ada@example.com" }).one();
    const missing = await userModel
      .aggregate()
      .match({ email: "missing@example.com" })
      .one();

    expect(ada?.name).toBe("Ada");
    expect(missing).toBeNull();
  });

  it("counts documents after a match", async () => {
    const total = await userModel.aggregate().match({ score: { $gte: 10 } }).count();
    expect(total).toBe(3);
  });

  it("returns zero when a count matches nothing", async () => {
    const total = await userModel
      .aggregate()
      .match({ email: "missing@example.com" })
      .count();
    expect(total).toBe(0);
  });

  it("groups by a field and counts rows", async () => {
    const rows = await userModel.aggregate().group({
      by: "teamId",
      count: { $sum: 1 },
    });

    const core = rows.find((row) => row._id?.equals(coreTeamId));
    const other = rows.find((row) => row._id?.equals(otherTeamId));
    const none = rows.find((row) => row._id == null);

    expect(core?.count).toBe(2);
    expect(other?.count).toBe(1);
    expect(none?.count).toBe(1);
  });

  it("sums and averages a numeric field", async () => {
    const rows = await userModel.aggregate().group({
      by: "organisationId",
      totalScore: { $sum: "$score" },
      avgScore: { $avg: "$score" },
      firstJoined: { $min: "$joinedAt" },
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?._id.equals(organisationId)).toBe(true);
    expect(rows[0]?.totalScore).toBe(65);
    expect(rows[0]?.avgScore).toBe(16.25);
    expect(rows[0]?.firstJoined).toEqual(joinedAt);
  });

  it("filters and sorts after a group", async () => {
    const rows = await userModel
      .aggregate()
      .group({
        by: "teamId",
        count: { $sum: 1 },
        totalScore: { $sum: "$score" },
      })
      .match({ count: { $gte: 2 } })
      .sort({ totalScore: -1 });

    expect(rows).toHaveLength(1);
    expect(rows[0]?._id?.equals(coreTeamId)).toBe(true);
    expect(rows[0]?.count).toBe(2);
    expect(rows[0]?.totalScore).toBe(50);
  });

  it("looks up a same-database ref and replaces the id with the document", async () => {
    const users = await userModel
      .aggregate()
      .match({ email: "ada@example.com" })
      .lookup("teamId", teamModel);

    expect(users).toHaveLength(1);
    expect(users[0]?.teamId).toMatchObject({ name: "Core" });
    expect(users[0]?.teamId?._id.equals(coreTeamId)).toBe(true);
  });

  it("leaves a missing lookup as null", async () => {
    const users = await userModel
      .aggregate()
      .match({ email: "noteam@example.com" })
      .lookup("teamId", teamModel);

    expect(users).toHaveLength(1);
    expect(users[0]?.teamId).toBeNull();
  });

  it("filters and sorts on a looked-up field", async () => {
    const users = await userModel
      .aggregate()
      .lookup("teamId", teamModel)
      .match({ "teamId.name": "Core" })
      .sort({ name: 1 });

    expect(users.map((user) => user.name)).toEqual(["Ada", "Grace"]);
    expect(users[0]?.teamId).toMatchObject({ name: "Core" });
  });

  it("groups by a looked-up field", async () => {
    const rows = await userModel
      .aggregate()
      .lookup("teamId", teamModel)
      .group({
        by: "teamId.name",
        count: { $sum: 1 },
      })
      .sort({ count: -1 });

    expect(rows[0]).toMatchObject({ _id: "Core", count: 2 });
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ _id: "Other", count: 1 }),
        expect.objectContaining({ _id: null, count: 1 }),
      ]),
    );
  });

  it("rejects a lookup across databases", async () => {
    await expect(
      userModel.aggregate().lookup("organisationId", organisationModel),
    ).rejects.toThrow(/across databases/i);
  });

  it("unwinds an array field into one document per value", async () => {
    const rows = await userModel
      .aggregate()
      .match({ email: "ada@example.com" })
      .unwind("tags")
      .sort({ tags: 1 });

    expect(rows.map((row) => row.tags)).toEqual(["code", "math"]);
  });

  it("keeps documents with an empty array when unwind asks to preserve them", async () => {
    const rows = await userModel
      .aggregate()
      .match({ email: "lin@example.com" })
      .unwind("tags", { preserveNullAndEmptyArrays: true });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("Lin");
    expect(rows[0]?.tags).toBeUndefined();
  });

  it("projects selected fields and keeps _id by default", async () => {
    const rows = await userModel
      .aggregate()
      .match({ email: "ada@example.com" })
      .project({ name: 1, email: 1 });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      _id: expect.any(ObjectId),
      name: "Ada",
      email: "ada@example.com",
    });
    expect(rows[0]).not.toHaveProperty("score");
  });

  it("drops _id when the projection excludes it", async () => {
    const rows = await userModel
      .aggregate()
      .match({ email: "ada@example.com" })
      .project({ _id: 0, name: 1 });

    expect(rows).toEqual([{ name: "Ada" }]);
  });

  it("serializes aggregation results as plain JSON", async () => {
    const rows = await userModel
      .aggregate()
      .match({ email: "ada@example.com" })
      .lookup("teamId", teamModel)
      .toJSON();

    expect(rows).toEqual([
      {
        _id: expect.any(String),
        name: "Ada",
        email: "ada@example.com",
        score: 30,
        joinedAt: joinedAt.toISOString(),
        tags: ["math", "code"],
        address: { city: "Tbilisi" },
        organisationId: organisationId.toHexString(),
        teamId: {
          _id: coreTeamId.toHexString(),
          name: "Core",
        },
      },
    ]);
  });

  it("runs a raw pipeline when the builder does not cover the stage", async () => {
    const rows = await userModel.aggregate<{ name: string; total: number }>([
      { $match: { score: { $gte: 10 } } },
      { $group: { _id: "$name", total: { $sum: "$score" } } },
      { $project: { _id: 0, name: "$_id", total: 1 } },
      { $sort: { total: -1 } },
    ]);

    expect(rows).toEqual([
      { name: "Ada", total: 30 },
      { name: "Grace", total: 20 },
      { name: "Lin", total: 10 },
    ]);
  });

  it("continues from the builder with a raw pipeline", async () => {
    const rows = await userModel
      .aggregate()
      .match({ score: { $gte: 20 } })
      .pipeline<{ name: string; score: number }>([
        { $project: { _id: 0, name: 1, score: 1 } },
        { $sort: { score: -1 } },
      ]);

    expect(rows).toEqual([
      { name: "Ada", score: 30 },
      { name: "Grace", score: 20 },
    ]);
  });
});
