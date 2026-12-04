import { describe, expect, it } from 'vitest';
import { earnsFrom, X_MIN_ACCOUNT_AGE_DAYS, xAccountCreatedAt, xTooNew } from '../src/lib/x-identity';

const DAY = 86_400_000;
/** The X id a snowflake generator would issue at `at`. */
const idAt = (at: Date) => ((BigInt(at.getTime()) - 1288834974657n) << 22n).toString();

describe('X account age', () => {
  it('reads the creation time out of a snowflake id', () => {
    // A published snowflake: 1541815603606036480 was issued 2022-06-28T16:07:40.105Z.
    expect(xAccountCreatedAt('1541815603606036480')?.toISOString()).toBe('2022-06-28T16:07:40.105Z');
    const at = new Date('2026-11-20T03:04:05.678Z');
    expect(xAccountCreatedAt(idAt(at))?.getTime()).toBe(at.getTime());
  });
  it('has no time for ids from before snowflake user ids, or for anything that is not an id', () => {
    for (const id of ['12', '783214', '2244994945', '999999999999999', '', '0', 'abc', '-5', '01541815603606036480']) expect(xAccountCreatedAt(id)).toBeNull();
  });
  it('earns from the later of linking and the account turning old enough', () => {
    const linkedAt = new Date('2026-12-01T00:00:00Z');
    // An old account earns from the moment it linked.
    expect(earnsFrom({ linkedAt, xCreatedAt: null })).toEqual(linkedAt);
    expect(earnsFrom({ linkedAt, xCreatedAt: new Date('2019-05-01T00:00:00Z') })).toEqual(linkedAt);
    // Exactly old enough at link time: still from linking.
    expect(earnsFrom({ linkedAt, xCreatedAt: new Date(linkedAt.getTime() - X_MIN_ACCOUNT_AGE_DAYS * DAY) })).toEqual(linkedAt);
    // Ten days old at link time: waits the remaining twenty.
    const created = new Date(linkedAt.getTime() - 10 * DAY);
    expect(earnsFrom({ linkedAt, xCreatedAt: created })).toEqual(new Date(created.getTime() + X_MIN_ACCOUNT_AGE_DAYS * DAY));
  });
  it('tells the account the day it starts earning', () => {
    expect(xTooNew(new Date('2026-12-21T09:30:00Z'))).toBe('X accounts newer than 30 days do not earn MOI yet. Yours starts earning on 2026-12-21 (UTC).');
  });
});
