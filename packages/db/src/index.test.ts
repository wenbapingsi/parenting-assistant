import { describe, expect, it, vi } from 'vitest';

import {
  MembershipRepository,
  MissingHouseholdScopeError,
  requireHouseholdScope,
} from './index.js';

describe('database scope and optimistic writes', () => {
  it('rejects a query without household scope', () => {
    expect(() => requireHouseholdScope('')).toThrow(MissingHouseholdScopeError);
    expect(() => requireHouseholdScope(undefined)).toThrow('explicit household scope');
  });

  it('always includes household, member, status, and version in revocation', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 });
    const repository = new MembershipRepository({ query });

    await expect(repository.revoke('hh_12345678', 'usr_12345678', 3)).resolves.toBe(true);
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain('household_id = $1');
    expect(query.mock.calls[0]?.[0]).toContain('user_id = $2');
    expect(query.mock.calls[0]?.[0]).toContain("status = 'active'");
    expect(query.mock.calls[0]?.[0]).toContain('version = $3');
    expect(query.mock.calls[0]?.[1]).toEqual(['hh_12345678', 'usr_12345678', 3]);
  });
});
