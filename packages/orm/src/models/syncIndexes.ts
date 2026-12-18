import {
  type Collection,
  type Document,
  type IndexDescription,
  type IndexDescriptionInfo,
} from "mongodb";
import { parseIndexField } from "../schemas/indexKey";
import type { SchemaIndex } from "../schemas/types";
import type { SyncIndexesResult } from "./types";
import {
  IndexConflictError,
  UniqueConstraintError,
  duplicateKeyValue,
  isMongoCode,
} from "./errors";

const syncers = new Set<() => Promise<SyncIndexesResult>>();

/**
 * Create missing indexes for every model that declares one.
 * Collections are synced in parallel. Models with no indexes are skipped,
 * so this does not open a connection unless there is something to create.
 */
export function syncIndexes(): Promise<SyncIndexesResult[]> {
  return Promise.all([...syncers].map((sync) => sync()));
}

export function createIndexSync<Doc extends Document>(
  collection: Collection<Doc>,
  collectionName: string,
  indexes: readonly SchemaIndex[],
): {
  sync: () => Promise<SyncIndexesResult>;
  ensure: () => Promise<void>;
} {
  const snapshot = indexes.map(cloneIndex);
  let ensured = false;
  let inFlight: Promise<SyncIndexesResult> | undefined;

  function start(): Promise<SyncIndexesResult> {
    if (!inFlight) {
      inFlight = applyIndexes(collection, collectionName, snapshot).then(
        (result) => {
          ensured = true;
          inFlight = undefined;
          return result;
        },
        (error: unknown) => {
          inFlight = undefined;
          throw error;
        },
      );
    }
    return inFlight;
  }

  const sync = (): Promise<SyncIndexesResult> => start();

  if (snapshot.length > 0) {
    syncers.add(sync);
  }

  return {
    sync,
    ensure: () => {
      if (inFlight) {
        return inFlight.then(() => undefined);
      }
      if (ensured || snapshot.length === 0) {
        return Promise.resolve();
      }
      return start().then(() => undefined);
    },
  };
}

async function applyIndexes<Doc extends Document>(
  collection: Collection<Doc>,
  collectionName: string,
  indexes: readonly SchemaIndex[],
): Promise<SyncIndexesResult> {
  if (indexes.length === 0) {
    return { created: [], existing: [] };
  }

  let current: IndexDescriptionInfo[] = [];
  try {
    current = await collection.indexInformation({ full: true });
  } catch (error) {
    if (!isMongoCode(error, 26, "NamespaceNotFound")) {
      throw error;
    }
  }

  const missing: IndexDescription[] = [];
  const existing: string[] = [];

  for (const index of indexes) {
    const match = current.find((info) => sameIndex(info, index));
    if (match) {
      if (match.name) {
        existing.push(match.name);
      }
      continue;
    }
    missing.push(toIndexDescription(index));
  }

  if (missing.length === 0) {
    return { created: [], existing };
  }

  try {
    const created = await collection.createIndexes(missing);
    return { created, existing };
  } catch (error) {
    if (isMongoCode(error, 11000, "DuplicateKey")) {
      throw new UniqueConstraintError(
        duplicateKeyValue(error),
        `Cannot create a unique index on "${collectionName}" because existing documents contain duplicate values.`,
        { cause: error },
      );
    }
    if (
      isMongoCode(error, 85, "IndexOptionsConflict") ||
      isMongoCode(error, 86, "IndexKeySpecsConflict")
    ) {
      throw new IndexConflictError(
        collectionName,
        error.message,
        error,
      );
    }
    throw error;
  }
}

function cloneIndex(index: SchemaIndex): SchemaIndex {
  return {
    keys: [...index.keys],
    ...(index.unique ? { unique: true } : {}),
    ...(index.sparse ? { sparse: true } : {}),
    ...(index.name ? { name: index.name } : {}),
  };
}

function toIndexDescription(index: SchemaIndex): IndexDescription {
  const key: Record<string, 1 | -1> = {};
  for (const entry of index.keys) {
    const parsed = parseIndexField(entry);
    key[parsed.field] = parsed.direction;
  }
  const spec: IndexDescription = { key };
  if (index.unique) {
    spec.unique = true;
  }
  if (index.sparse) {
    spec.sparse = true;
  }
  if (index.name) {
    spec.name = index.name;
  }
  return spec;
}

function sameIndex(info: IndexDescriptionInfo, index: SchemaIndex): boolean {
  return (
    sameFields(index.keys, info.key) &&
    (info.unique === true) === (index.unique === true) &&
    (info.sparse === true) === (index.sparse === true)
  );
}

function sameFields(
  keys: readonly string[],
  key: IndexDescriptionInfo["key"],
): boolean {
  const actual = Object.entries(key);
  if (keys.length !== actual.length) {
    return false;
  }

  for (let i = 0; i < keys.length; i++) {
    const left = keys[i];
    const right = actual[i];
    if (!left || !right) {
      return false;
    }
    const parsed = parseIndexField(left);
    if (parsed.field !== right[0] || parsed.direction !== right[1]) {
      return false;
    }
  }

  return true;
}
