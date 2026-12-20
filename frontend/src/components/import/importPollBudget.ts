const budgets = new Map<string, number>();

function scopeKey(userId: string, projectId: string) {
  return `${encodeURIComponent(userId)}.${encodeURIComponent(projectId)}`;
}

/** One shared allowance for newly submitted and restored imports in this scope. */
export function takeImportPollBudget(userId: string, projectId: string, limit = 60): boolean {
  const key = scopeKey(userId, projectId);
  const used = budgets.get(key) ?? 0;
  if (used >= limit) return false;
  budgets.set(key, used + 1);
  return true;
}

export function clearImportPollBudget(userId: string, projectId: string) {
  budgets.delete(scopeKey(userId, projectId));
}
