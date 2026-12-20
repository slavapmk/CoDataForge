import type { Locale } from '@/lib/locale';

const text = {
  en: {
    title: 'Quality scan', noModel: 'No target model set. Context checks skipped.', validating: 'Validating against', sequenceLength: 'seq len',
    analyzing: 'Analyzing', saving: 'Saving', run: 'Run scan', noScores: 'No scores yet. Run a scan to grade every example.', average: 'Average score', distribution: 'Distribution',
    scored: '{scored} of {total} scored', noIssues: 'No issues found.', issueType: 'Issue type', severity: 'Severity', count: 'Count', view: 'View', actions: 'Actions',
    scanning: 'Scanning examples:', noExamples: 'No examples to scan.', analyzingExamples: 'Analyzing {count} examples:', scoredExamples: 'Scored {count} examples', scanFailed: 'Scan failed: {error}',
    buckets: ['Poor', 'Fair', 'Good', 'Strong', 'Excellent'],
  },
  ru: {
    title: 'Проверка качества', noModel: 'Целевая модель не выбрана. Проверка контекста пропущена.', validating: 'Проверка по модели', sequenceLength: 'длина последовательности',
    analyzing: 'Анализ', saving: 'Сохранение', run: 'Запустить проверку', noScores: 'Оценок пока нет. Запустите проверку, чтобы оценить примеры.', average: 'Средняя оценка', distribution: 'Распределение',
    scored: 'Оценено: {scored} из {total}', noIssues: 'Проблем не найдено.', issueType: 'Тип проблемы', severity: 'Серьёзность', count: 'Количество', view: 'Открыть', actions: 'Действия',
    scanning: 'Проверка примеров:', noExamples: 'Нет примеров для проверки.', analyzingExamples: 'Анализ примеров: {count}', scoredExamples: 'Оценено примеров: {count}', scanFailed: 'Ошибка проверки: {error}',
    buckets: ['Низкая', 'Умеренная', 'Хорошая', 'Высокая', 'Отличная'],
  },
} as const;

type ScanTextKey = Exclude<keyof typeof text.en, 'buckets'>;
export function scanText(locale: Locale, key: ScanTextKey, values: Record<string, string | number> = {}): string {
  return text[locale][key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
}
export function scanBucketLabels(locale: Locale): readonly string[] {
  return text[locale].buckets;
}
