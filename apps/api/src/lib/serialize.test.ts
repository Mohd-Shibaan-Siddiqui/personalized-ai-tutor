import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { serialize } from './serialize.js';

describe('serialize', () => {
  it('turns Prisma Decimals into JSON numbers, at any depth', () => {
    const when = new Date('2026-12-06T10:00:00Z');
    const result = serialize({
      mastery: new Prisma.Decimal('0.350900'),
      nested: { items: [{ marks: new Prisma.Decimal('2.50') }] },
      createdAt: when,
      name: 'DBMS',
      missing: null,
    });
    expect(result).toEqual({
      mastery: 0.3509,
      nested: { items: [{ marks: 2.5 }] },
      createdAt: when,
      name: 'DBMS',
      missing: null,
    });
    expect(JSON.parse(JSON.stringify(result))).toEqual({
      mastery: 0.3509,
      nested: { items: [{ marks: 2.5 }] },
      createdAt: '2026-12-06T10:00:00.000Z',
      name: 'DBMS',
      missing: null,
    });
  });

  it('leaves plain values unchanged', () => {
    expect(serialize(5)).toBe(5);
    expect(serialize('x')).toBe('x');
    expect(serialize(null)).toBeNull();
  });
});
