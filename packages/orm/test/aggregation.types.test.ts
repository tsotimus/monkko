import { describe, expectTypeOf, it } from "vitest";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { createMonkkoClient } from "../src/connections/createConnection";
import { createModel } from "../src/models/createModel";
import { defineSchema, fields } from "../src/schemas";
import type { JSONSerialized } from "../src/models/types";

const appDb = "monkko-aggregation-types";
const otherDb = "monkko-aggregation-types-orgs";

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

const User = defineSchema({
  name: "User",
  db: appDb,
  collection: "users",
  fields: {
    name: fields.string({ required: true }),
    email: fields.string({ required: true }),
    score: fields.number({ required: true }),
    joinedAt: fields.date({ required: true }),
    tags: fields.string({ required: false }),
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

const monkko = createMonkkoClient({ uri: "mongodb://127.0.0.1:27017" });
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
    organisationId: z.string(),
  }),
);

describe("aggregation types", () => {
  it("keeps the document type through match, sort, skip, and limit", () => {
    const query = userModel
      .aggregate()
      .match({ score: { $gte: 10 } })
      .sort({ joinedAt: -1 })
      .skip(1)
      .limit(10);

    expectTypeOf(query).resolves.toEqualTypeOf<UserDocument[]>();
  });

  it("rejects unknown match and sort fields", () => {
    // @ts-expect-error unknown match field
    userModel.aggregate().match({ missing: "nope" });
    // @ts-expect-error unknown sort field
    userModel.aggregate().sort({ missing: 1 });
    // @ts-expect-error score is a number
    userModel.aggregate().match({ score: "high" });
    userModel.aggregate().match({ "address.city": "Tbilisi" });
  });

  it("types one() as a document or null, and count() as a number", () => {
    expectTypeOf(userModel.aggregate().one()).resolves.toEqualTypeOf<UserDocument | null>();
    expectTypeOf(userModel.aggregate().count()).resolves.toEqualTypeOf<number>();
  });

  it("infers group keys and accumulator results", () => {
    const counted = userModel.aggregate().group({
      by: "teamId",
      count: { $sum: 1 },
    });
    expectTypeOf(counted).resolves.toEqualTypeOf<
      Array<{ _id: ObjectId | undefined; count: number }>
    >();

    const stats = userModel.aggregate().group({
      by: "organisationId",
      totalScore: { $sum: "$score" },
      avgScore: { $avg: "$score" },
      firstJoined: { $min: "$joinedAt" },
    });
    expectTypeOf(stats).resolves.toEqualTypeOf<
      Array<{
        _id: ObjectId;
        totalScore: number;
        avgScore: number;
        firstJoined: Date;
      }>
    >();
  });

  it("lets a later match use fields created by group", () => {
    const query = userModel
      .aggregate()
      .group({
        by: "teamId",
        count: { $sum: 1 },
        totalScore: { $sum: "$score" },
      })
      .match({ count: { $gte: 2 } })
      .sort({ totalScore: -1 });

    expectTypeOf(query).resolves.toEqualTypeOf<
      Array<{ _id: ObjectId | undefined; count: number; totalScore: number }>
    >();

    const grouped = userModel.aggregate().group({
      by: "teamId",
      count: { $sum: 1 },
    });
    // @ts-expect-error email is gone after group
    grouped.match({ email: "ada@example.com" });
    // @ts-expect-error count is a number
    grouped.match({ count: "two" });
  });

  it("rejects grouping by an unknown field", () => {
    userModel.aggregate().group({
      // @ts-expect-error unknown group field
      by: "missing",
      count: { $sum: 1 },
    });
  });

  it("infers the joined document from the model passed to lookup", () => {
    const query = userModel.aggregate().lookup("teamId", teamModel);

    expectTypeOf(query).resolves.toEqualTypeOf<
      Array<Omit<UserDocument, "teamId"> & { teamId?: TeamDocument | null }>
    >();
  });

  it("allows matching and grouping on a looked-up field", () => {
    const matched = userModel
      .aggregate()
      .lookup("teamId", teamModel)
      .match({ "teamId.name": "Core" });

    expectTypeOf(matched).resolves.toEqualTypeOf<
      Array<Omit<UserDocument, "teamId"> & { teamId?: TeamDocument | null }>
    >();

    const grouped = userModel
      .aggregate()
      .lookup("teamId", teamModel)
      .group({
        by: "teamId.name",
        count: { $sum: 1 },
      });

    expectTypeOf(grouped).resolves.toEqualTypeOf<
      Array<{ _id: string | undefined; count: number }>
    >();
  });

  it("rejects lookup of a field that is not a ref, and lookup with the wrong model", () => {
    // @ts-expect-error email is not a ref
    userModel.aggregate().lookup("email", teamModel);
    // @ts-expect-error teamId points at Team, not Organisation
    userModel.aggregate().lookup("teamId", organisationModel);
  });

  it("changes an unwound array field to its element type", () => {
    const query = userModel.aggregate().unwind("tags");
    expectTypeOf(query).resolves.toEqualTypeOf<Array<Omit<UserDocument, "tags"> & { tags: string }>>();

    // @ts-expect-error name is not an array field
    userModel.aggregate().unwind("name");
  });

  it("infers projected fields and drops excluded ones", () => {
    const picked = userModel.aggregate().project({ name: 1, email: 1 });
    expectTypeOf(picked).resolves.toEqualTypeOf<
      Array<{ _id: ObjectId; name: string; email: string }>
    >();

    const withoutId = userModel.aggregate().project({ _id: 0, name: 1 });
    expectTypeOf(withoutId).resolves.toEqualTypeOf<Array<{ name: string }>>();

    // @ts-expect-error unknown projection field
    userModel.aggregate().project({ missing: 1 });
  });

  it("serializes ObjectId and Date values in toJSON()", () => {
    const query = userModel.aggregate().match({ email: "ada@example.com" });
    expectTypeOf(query.toJSON()).resolves.toEqualTypeOf<JSONSerialized<UserDocument>[]>();
  });

  it("uses the caller-supplied result type for a raw pipeline", () => {
    const rows = userModel.aggregate<{ name: string; total: number }>([
      { $group: { _id: "$name", total: { $sum: "$score" } } },
      { $project: { _id: 0, name: "$_id", total: 1 } },
    ]);
    expectTypeOf(rows).resolves.toEqualTypeOf<Array<{ name: string; total: number }>>();

    const continued = userModel
      .aggregate()
      .match({ score: { $gte: 20 } })
      .pipeline<{ name: string; score: number }>([
        { $project: { _id: 0, name: 1, score: 1 } },
      ]);
    expectTypeOf(continued).resolves.toEqualTypeOf<Array<{ name: string; score: number }>>();
  });
});
