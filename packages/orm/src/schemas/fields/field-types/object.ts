import { BaseField, MonkkoField } from '../../types';

export function createObjectField<
  const T extends Record<string, MonkkoField>,
  const O extends BaseField = BaseField,
>(schema: T, opts?: O): O & { type: "object"; schema: T } {
  return {
    ...opts,
    type: "object",
    schema,
  } as O & { type: "object"; schema: T };
}
