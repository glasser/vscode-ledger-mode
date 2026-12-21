// Template helpers for the ledger error output preview

export function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
