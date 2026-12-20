import { describe, expect, it } from 'vitest';
import { clearImportPollBudget, takeImportPollBudget } from './importPollBudget';

describe('import polling budget', () => {
  it('shares one 60 request allowance across observers in the same account and project', () => {
    clearImportPollBudget('u', 'p');
    for (let i = 0; i < 60; i++) expect(takeImportPollBudget('u', 'p')).toBe(true);
    expect(takeImportPollBudget('u', 'p')).toBe(false);
    expect(takeImportPollBudget('other', 'p')).toBe(true);
    expect(takeImportPollBudget('u', 'other')).toBe(true);
  });

  it('starts a fresh allowance after scope cleanup', () => {
    clearImportPollBudget('u', 'p');
    expect(takeImportPollBudget('u', 'p')).toBe(true);
    clearImportPollBudget('u', 'p');
    expect(takeImportPollBudget('u', 'p')).toBe(true);
  });
});
