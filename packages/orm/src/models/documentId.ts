import { ObjectId, type Document, type Filter } from "mongodb";

const OBJECT_ID_HEX = /^[a-fA-F0-9]{24}$/;

/**
 * Parse an `_id` for a primary-key lookup.
 * Returns null for anything that is not an ObjectId or a 24-character hex string,
 * so callers can skip the database entirely.
 */
export function parseDocumentId(id: string | ObjectId): ObjectId | null {
  if (id instanceof ObjectId) {
    return id;
  }
  if (OBJECT_ID_HEX.test(id)) {
    return new ObjectId(id);
  }
  return null;
}

/**
 * `_id` equality filter. The driver cannot prove this for a generic document,
 * and every Monkko collection addresses `_id` as an ObjectId.
 */
export function filterById<Doc extends Document>(id: ObjectId): Filter<Doc> {
  const filter: Filter<Document> = { _id: id };
  return filter as Filter<Doc>;
}
