import { describe, expect, it } from 'vitest';
import { scanBucketLabels, scanText } from './scanLocale';

describe('quality scan localization', () => {
  it('provides Russian labels and formats scan counts', () => {
    expect(scanText('ru', 'scored', { scored: 12, total: 20 })).toBe('Оценено: 12 из 20');
    expect(scanBucketLabels('ru')).toEqual(['Низкая', 'Умеренная', 'Хорошая', 'Высокая', 'Отличная']);
  });

  it('keeps English labels and substitutes error details', () => {
    expect(scanText('en', 'scanFailed', { error: 'worker stopped' })).toBe('Scan failed: worker stopped');
    expect(scanText('en', 'noIssues')).toBe('No issues found.');
  });
});
