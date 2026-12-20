// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreferenceAuthoring, type PreferenceData } from './PreferenceAuthoring';

let root: Root | undefined;
let host: HTMLDivElement | undefined;
afterEach(async () => { if (root) await act(async () => root?.unmount()); host?.remove(); root = undefined; host = undefined; });

describe('PreferenceAuthoring', () => {
  it('keeps explicit KTO false and edits completion separately from shared prompt', async () => {
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    const changes: PreferenceData[] = [];
    const data: PreferenceData = { type: 'kto', messages: [{ role: 'user', content: 'Question' }], completion: [{ role: 'assistant', content: 'Answer' }], label: true };
    await act(async () => root?.render(createElement(PreferenceAuthoring, { data, editable: true, locale: 'en', onChange: (next) => changes.push(next) })));
    const falseLabel = [...host.querySelectorAll('input[type=radio]')].find((input) => input.parentElement?.textContent?.includes('false')) as HTMLInputElement;
    await act(async () => falseLabel.click());
    expect(changes.at(-1)?.label).toBe(false);
    expect(changes.at(-1)?.completion).toEqual(data.completion);
  });

  it('renders DPO prompt and both continuations and preserves assistant metadata on edits', async () => {
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    const changes: PreferenceData[] = [];
    const data: PreferenceData = { type: 'preference', messages: [{ role: 'user', content: 'Q' }], chosen: [{ role: 'assistant', content: 'A', reasoning: 'trace' }], rejected: [{ role: 'assistant', content: 'B' }] };
    await act(async () => root?.render(createElement(PreferenceAuthoring, { data, editable: true, locale: 'ru', onChange: (next) => changes.push(next) })));
    expect(host.textContent).toContain('Общий prompt'); expect(host.textContent).toContain('Предпочтительный ответ'); expect(host.textContent).toContain('Отклонённый ответ');
    const chosen = host.querySelector('textarea[aria-label="Предпочтительный ответ 1"]') as HTMLTextAreaElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(chosen, 'A2'); chosen.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(changes.at(-1)?.chosen?.[0]).toMatchObject({ content: 'A2', reasoning: 'trace' });
  });
});
