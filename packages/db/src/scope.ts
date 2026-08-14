export class MissingHouseholdScopeError extends Error {
  readonly code = 'HOUSEHOLD_SCOPE_REQUIRED';

  constructor() {
    super('Every repository operation requires an explicit household scope');
    this.name = 'MissingHouseholdScopeError';
  }
}

export function requireHouseholdScope(householdId: string | undefined): string {
  if (!householdId || householdId.trim().length === 0) {
    throw new MissingHouseholdScopeError();
  }
  return householdId;
}
