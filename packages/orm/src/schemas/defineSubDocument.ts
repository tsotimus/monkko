import { createObjectField } from './fields/field-types/object';
import type { BaseField, MonkkoField } from './types';

/**
 * Defines an embedded sub-document schema for reuse in other schemas.
 * Returns a function that, given optional field settings, produces an ObjectField<T>.
 */
export function defineSubDocument<const T extends Record<string, MonkkoField>>(
  schema: T
) {
  return <const O extends BaseField>(opts?: O) => createObjectField(schema, opts);
} 