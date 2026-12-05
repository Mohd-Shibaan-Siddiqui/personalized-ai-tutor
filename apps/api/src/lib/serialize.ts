// Prepares database results for JSON responses (docs/api-documentation.md § 2).
// Prisma returns numeric/decimal columns as Decimal objects, which JSON.stringify would
// turn into strings ("0.35"). The API contract says decimals are JSON numbers, so they
// are converted here, recursively. Dates stay as Date (JSON turns them into ISO strings).
import { Prisma } from '../generated/prisma/client.js';

type Serialized<T> = T extends Prisma.Decimal
  ? number
  : T extends Date
    ? Date
    : T extends (infer U)[]
      ? Serialized<U>[]
      : T extends object
        ? { [K in keyof T]: Serialized<T[K]> }
        : T;

export function serialize<T>(value: T): Serialized<T> {
  return convert(value) as Serialized<T>;
}

function convert(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Prisma.Decimal.isDecimal(value)) return (value as Prisma.Decimal).toNumber();
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(convert);
  const result: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) result[key] = convert(inner);
  return result;
}
