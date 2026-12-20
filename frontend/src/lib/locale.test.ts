import { describe, expect, it } from 'vitest';
import { localeDictionaryKeys, translate, type Locale } from './locale';

describe('locale dictionaries', () => {
  it('covers the dataset grid labels and row-count placeholder in both locales', () => {
    const gridKeys = [
      'gridLoading', 'gridSelectRow', 'gridEmptyCell', 'gridDiscardUnsaved',
      'gridNoExamples', 'gridNoExamplesHelp', 'gridImportData', 'gridNoMatches',
      'gridClearFilters', 'gridDatasetExamples', 'gridSelectAll', 'gridType',
      'gridContent', 'gridTurns', 'gridTokens', 'gridScore', 'gridSplit',
      'gridFlags', 'gridUpdated', 'gridFlagged', 'gridReviewed',
    ] as const;

    for (const locale of ['en', 'ru'] as const) {
      for (const key of gridKeys) {
        expect(localeDictionaryKeys(locale), `${locale}.${key}`).toContain(key);
      }
      expect(translate(locale, 'gridSelectRow')).toContain('{index}');
    }
  });

  it('contains a non-empty translation for every key in both supported locales', () => {
    const locales: Locale[] = ['en', 'ru'];
    const englishKeys = [...localeDictionaryKeys('en')].sort();
    expect([...localeDictionaryKeys('ru')].sort()).toEqual(englishKeys);

    for (const locale of locales) {
      for (const key of englishKeys) {
        const value = translate(locale, key as Parameters<typeof translate>[1]);
        expect(value, `${locale}.${key}`).toEqual(expect.any(String));
        expect(value.trim(), `${locale}.${key}`).not.toBe('');
      }
    }
  });

  it('provides source guidance and export steps in both locales', () => {
    for (const locale of ['en', 'ru'] as const) {
      for (const key of [
        'importSourceLabel', 'importSourceHelpFile', 'importSourceHelpPaste',
        'importSourceHelpHf', 'importSourceHelpDocument', 'exportStepsLabel',
        'exportStepFormat', 'exportStepOptions', 'exportStepDownload',
        'serverExportStatusHelp', 'exportJobProgress',
      ] as const) {
        expect(translate(locale, key), `${locale}.${key}`).not.toBe('');
      }
      expect(translate(locale, 'exportExamplesSummary')).toContain('{count}');
      expect(translate(locale, 'exportSkippedSummary')).toContain('{count}');
      expect(translate(locale, 'exportJobProgress')).toContain('{progress}');
    }
  });
});
