import { MongoServerError } from "mongodb";

/**
 * A write violated a unique index.
 * `keyValue` is the duplicate key MongoDB reported. The message names the fields only.
 */
export class UniqueConstraintError extends Error {
  readonly keyValue: Record<string, unknown>;

  constructor(
    keyValue: Record<string, unknown>,
    message?: string,
    options?: { cause?: Error },
  ) {
    const fields = Object.keys(keyValue);
    const label = fields.length > 0 ? fields.join(", ") : "unique field";
    super(message ?? `Duplicate value for unique field: ${label}`, options);
    this.name = "UniqueConstraintError";
    this.keyValue = keyValue;
  }
}

/**
 * An existing index uses the same keys with different options.
 * Monkko does not drop indexes.
 */
export class IndexConflictError extends Error {
  readonly collection: string;

  constructor(collection: string, detail: string, cause?: Error) {
    const suffix = detail.length > 0 ? ` ${detail}` : "";
    super(
      `An index on "${collection}" conflicts with the schema. Drop the existing index, then call syncIndexes() again.${suffix}`,
      cause ? { cause } : undefined,
    );
    this.name = "IndexConflictError";
    this.collection = collection;
  }
}

export function rethrowWriteError(error: unknown): never {
  if (isMongoCode(error, 11000, "DuplicateKey")) {
    throw new UniqueConstraintError(duplicateKeyValue(error), undefined, {
      cause: error,
    });
  }
  throw error;
}

export function isMongoCode(
  error: unknown,
  code: number,
  codeName: string,
): error is MongoServerError {
  return (
    error instanceof MongoServerError &&
    (error.code === code || error.codeName === codeName)
  );
}

export function duplicateKeyValue(error: MongoServerError): Record<string, unknown> {
  const keyValue = toRecord(readProperty(error, "keyValue"));
  if (Object.keys(keyValue).length > 0) {
    return keyValue;
  }

  const keyPattern = toRecord(readProperty(error, "keyPattern"));
  const fields: Record<string, unknown> = {};
  for (const key of Object.keys(keyPattern)) {
    fields[key] = undefined;
  }
  return fields;
}

function readProperty(error: MongoServerError, key: string): unknown {
  return error[key];
}

function toRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }

  const record: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    record[key] = entry;
  }
  return record;
}
