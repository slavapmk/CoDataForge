// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { setPreferredLocale, translate, usePreferredLocale } from './locale';

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  setPreferredLocale('en');
});

function SettingsLocaleProbe() {
  const locale = usePreferredLocale();
  const [draft, setDraft] = useState('');
  return createElement('section', null,
    createElement('h1', null, translate(locale, 'settings')),
    createElement('input', { 'aria-label': 'Draft', value: draft, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value) }),
    createElement('button', { onClick: () => setPreferredLocale('ru') }, 'RU'),
  );
}

describe('reactive locale subscription', () => {
  it('updates visible text without reloading or remounting a dirty form', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root?.render(createElement(SettingsLocaleProbe)));

    const inputBefore = host.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inputBefore, 'unsaved draft');
      inputBefore.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(inputBefore.value).toBe('unsaved draft');

    await act(async () => (host!.querySelector('button') as HTMLButtonElement).click());
    expect(host.querySelector('h1')?.textContent).toBe(translate('ru', 'settings'));
    expect(host.querySelector('input')).toBe(inputBefore);
    expect((host.querySelector('input') as HTMLInputElement).value).toBe('unsaved draft');
  });
});
