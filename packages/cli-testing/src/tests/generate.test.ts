import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const testsDirectory = fileURLToPath(new URL(".", import.meta.url));
const binaryPath = join(testsDirectory, "../../../cli/bin/monkko");

const userSchema = `import { defineSchema, fields } from "@monkko/orm";

export const User = defineSchema({
  name: "User",
  db: "myapp",
  collection: "users",
  fields: {
    name: fields.string({ required: true }),
    email: fields.string({ required: true }),
    age: fields.number({ required: false }),
    organisationId: fields.objectId({}),
  },
});
`;

function fieldExpression(source: string, name: string): string {
  const match = source.match(new RegExp(`^\\s*${name}:\\s*(.+?),?\\s*$`, "m"));
  return match?.[1] ?? "";
}

describe("monkko generate", () => {
  it("generates a user schema from the binary", async () => {
    await access(binaryPath);
    const directory = await mkdtemp(join(tmpdir(), "monkko-generate-"));
    await writeFile(
      join(directory, "monkko.config.json"),
      JSON.stringify({ outputDir: "generated" }),
    );
    await writeFile(join(directory, "User.monkko.ts"), userSchema);

    await execFileAsync(binaryPath, ["generate"], { cwd: directory });

    const schema = await readFile(join(directory, "generated", "User.schema.ts"), "utf8");
    await readFile(join(directory, "generated", "utils.ts"), "utf8");

    expect(fieldExpression(schema, "name")).toBe("z.string()");
    expect(fieldExpression(schema, "email")).toBe("z.string()");
    expect(fieldExpression(schema, "age")).toBe("z.number().optional()");
    expect(fieldExpression(schema, "organisationId")).toContain("ObjectIdSchema");
    expect(schema).toContain("export const CreateUserSchema = UserSchema.omit(");
    expect(schema).toContain("_id: true");
    expect(schema).toContain("export const UpdateUserSchema = CreateUserSchema.partial()");
  });

  it("generates nested objects and timestamps without treating unique as a Zod constraint", async () => {
    await access(binaryPath);
    const directory = await mkdtemp(join(tmpdir(), "monkko-nested-"));
    await writeFile(
      join(directory, "monkko.config.json"),
      JSON.stringify({ outputDir: "generated" }),
    );
    await writeFile(
      join(directory, "User.monkko.ts"),
      `import { defineSchema, defineSubDocument, fields } from "@monkko/orm";

export const Address = defineSubDocument({
  street: fields.string({ required: true }),
  city: fields.string({ required: true }),
  state: fields.string({ required: true }),
  zip: fields.string({ required: true }),
});

export const User = defineSchema({
  name: "User",
  db: "myapp",
  collection: "users",
  fields: {
    email: fields.string({ required: true, unique: true }),
    address: Address({ optional: true }),
  },
  options: { timestamps: true },
});
`,
    );

    await execFileAsync(binaryPath, ["generate"], { cwd: directory });
    const schema = await readFile(join(directory, "generated", "User.schema.ts"), "utf8");

    expect(schema).toContain(
      "z.object({ city: z.string(), state: z.string(), street: z.string(), zip: z.string() }).optional()",
    );
    expect(schema).not.toContain("z.any()");
    expect(fieldExpression(schema, "email")).toBe("z.string()");
    expect(schema).not.toMatch(/\/\/ unique/);
    expect(schema).toMatch(/createdAt:\s*z\.date\(\)/);
    expect(schema).toMatch(/updatedAt:\s*z\.date\(\)/);
    expect(schema).toMatch(/createdAt:\s*true/);
    expect(schema).toMatch(/updatedAt:\s*true/);
  });

  it("exits cleanly when no schema files exist", async () => {
    await access(binaryPath);
    const directory = await mkdtemp(join(tmpdir(), "monkko-empty-"));
    await writeFile(
      join(directory, "monkko.config.json"),
      JSON.stringify({ outputDir: "generated" }),
    );

    const result = await execFileAsync(binaryPath, ["generate"], { cwd: directory });
    expect(result.stdout).toContain("No .monkko.ts files found");
  });

  it("exits with an error when the config file is missing", async () => {
    await access(binaryPath);
    const directory = await mkdtemp(join(tmpdir(), "monkko-noconfig-"));

    await expect(
      execFileAsync(binaryPath, ["generate"], { cwd: directory }),
    ).rejects.toMatchObject({ code: 1 });
  });
});
