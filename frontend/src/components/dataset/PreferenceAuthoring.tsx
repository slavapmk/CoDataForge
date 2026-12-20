import type { Message } from '@/engine/types';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';

export type PreferenceData = {
  type: 'dpo' | 'preference' | 'kto' | 'rl';
  messages: Message[];
  chosen?: Message[];
  rejected?: Message[];
  completion?: Message[];
  label?: boolean;
  answer?: string;
  [key: string]: unknown;
};

type Props = {
  data: PreferenceData;
  editable: boolean;
  locale: 'en' | 'ru';
  onChange: (data: PreferenceData) => void;
};

const copy = {
  en: { prompt: 'Shared prompt', chosen: 'Chosen response', rejected: 'Rejected response', completion: 'Completion', answer: 'Verifiable answer', yes: 'Desirable', no: 'Undesirable', add: 'Add turn', remove: 'Remove', swap: 'Swap responses' },
  ru: { prompt: 'Общий prompt', chosen: 'Предпочтительный ответ', rejected: 'Отклонённый ответ', completion: 'Completion', answer: 'Проверяемый ответ', yes: 'Желательный', no: 'Нежелательный', add: 'Добавить реплику', remove: 'Удалить', swap: 'Поменять ответы местами' },
} as const;

/** Dedicated editor for server DPO/KTO/RL records. Updates preserve every
 * unrelated message field (reasoning, weights and tool metadata included). */
export function PreferenceAuthoring({ data, editable, locale, onChange }: Props) {
  const t = copy[locale];
  const updateMessages = (key: 'messages' | 'chosen' | 'rejected' | 'completion', value: Message[]) => onChange({ ...data, [key]: value });
  const list = (title: string, key: 'messages' | 'chosen' | 'rejected' | 'completion', messages: Message[], assistantOnly = false) => <section className="rounded border border-hairline bg-surface-2 p-3">
    <h3 className="mb-2 text-xs font-semibold uppercase text-ink-dim">{title}</h3>
    <div className="space-y-2">{messages.map((message, index) => <div key={index} className="rounded border border-hairline bg-surface p-2">
      {!assistantOnly && <label className="mb-1 block text-xs text-ink-dim">Role <select aria-label={`${title} role ${index + 1}`} className="ml-2 rounded border border-hairline bg-surface px-2 py-1" value={message.role} disabled={!editable} onChange={(event) => updateMessages(key, messages.map((item, i) => i === index ? { ...item, role: event.target.value as Message['role'] } : item))}>{['system', 'developer', 'user', 'assistant', 'tool'].map((role) => <option key={role}>{role}</option>)}</select></label>}
      <Textarea aria-label={`${title} ${index + 1}`} value={message.content} disabled={!editable} onChange={(event) => updateMessages(key, messages.map((item, i) => i === index ? { ...item, content: event.target.value } : item))} />
      <Button size="xs" variant="ghost" className="mt-1" disabled={!editable} onClick={() => updateMessages(key, messages.filter((_, i) => i !== index))}>{t.remove}</Button>
    </div>)}</div>
    <Button size="xs" variant="outline" className="mt-2" disabled={!editable} onClick={() => updateMessages(key, [...messages, { role: assistantOnly ? 'assistant' : 'user', content: '' }])}>{t.add}</Button>
  </section>;

  if (data.type === 'preference' || data.type === 'dpo') return <div className="space-y-3">
    {list(t.prompt, 'messages', data.messages)}
    <div className="grid gap-3 md:grid-cols-2">{list(t.chosen, 'chosen', data.chosen ?? [], true)}{list(t.rejected, 'rejected', data.rejected ?? [], true)}</div>
    <Button size="xs" variant="outline" disabled={!editable} aria-label={t.swap} onClick={() => onChange({ ...data, chosen: data.rejected ?? [], rejected: data.chosen ?? [] })}>{t.swap}</Button>
  </div>;
  if (data.type === 'kto') return <div className="space-y-3">
    {list(t.prompt, 'messages', data.messages)}{list(t.completion, 'completion', data.completion ?? [], true)}
    <fieldset className="flex gap-4 rounded border border-hairline bg-surface-2 p-3" disabled={!editable}>
      <legend className="px-1 text-xs font-semibold text-ink-dim">KTO label</legend>
      <label className="flex items-center gap-2"><input type="radio" name="kto-label" checked={data.label === true} onChange={() => onChange({ ...data, label: true })} />{t.yes} (true)</label>
      <label className="flex items-center gap-2"><input type="radio" name="kto-label" checked={data.label === false} onChange={() => onChange({ ...data, label: false })} />{t.no} (false)</label>
    </fieldset>
  </div>;
  return <div className="space-y-3">{list(t.prompt, 'messages', data.messages)}<section className="rounded border border-hairline bg-surface-2 p-3"><label className="mb-1 block text-xs font-semibold uppercase text-ink-dim">{t.answer}</label><Textarea aria-label={t.answer} value={data.answer ?? ''} disabled={!editable} onChange={(event) => onChange({ ...data, answer: event.target.value })} /></section></div>;
}
