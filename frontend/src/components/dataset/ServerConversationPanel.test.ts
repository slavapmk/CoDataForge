// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, conversationsApi } from '@/lib/api';
import { ServerConversationPanel } from './ServerConversationPanel';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const snapshot = (version: number, content: string) => ({ id: 'c1', version, status: 'draft' as const, data: { type: 'sft' as const, messages: [{ role: 'user' as const, content }] } });
const lease = (version: number) => ({ lease_token: 'token', version, expires_at: 'later' });
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  const storage = new Map<string, string>([['codataforge.locale', 'en']]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) } });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div'); document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.restoreAllMocks(); vi.useRealTimers();
});
async function mount() {
  await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, onNavigate: vi.fn(), onSaved: vi.fn() })));
}
function message() { return host.querySelector('textarea[aria-label="user message content"]') as HTMLTextAreaElement; }
async function edit(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(message(), value);
    message().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('ServerConversationPanel snapshot races', () => {
  it('acquires only once when StrictMode replays the initial effect', async () => {
    const acquire = vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);

    await act(async () => root.render(createElement(StrictMode, null,
      createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, onNavigate: vi.fn(), onSaved: vi.fn() }),
    )));

    expect(acquire).toHaveBeenCalledOnce();
    expect(message().disabled).toBe(false);
  });

  it('keeps incomplete tool call JSON visible, reports it, and blocks save and close until repaired', async () => {
    const acquire = vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue({ ...snapshot(1, 'old'), data: { type: 'sft', messages: [{ role: 'assistant', content: '', toolCalls: [{ id: 'call-1', type: 'function', function: { name: 'keep_me', arguments: '{}' } }] }] } } as never);
    const save = vi.spyOn(conversationsApi, 'save').mockResolvedValue(snapshot(2, 'saved') as never);
    const navigate = vi.fn();
    await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, onNavigate: navigate, onSaved: vi.fn() })));
    const toolCalls = () => Array.from(host.querySelectorAll('textarea')).at(-1)! as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(toolCalls(), '[{"id":');
      toolCalls().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(toolCalls().value).toBe('[{"id":');
    expect(host.textContent).toContain('Fix the tool call JSON before saving.');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save).not.toHaveBeenCalled();
    const close = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Close')!;
    await act(async () => close.click());
    expect(navigate).not.toHaveBeenCalled();
    expect(acquire).toHaveBeenCalledOnce();
  });

  it('does not restore history over a newer edit typed before autosave', async () => {
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    vi.spyOn(conversationsApi, 'history').mockResolvedValue([{ version: 1, status: 'draft', author_label: 'Me', created_at: new Date().toISOString(), data: snapshot(1, 'old').data }] as never);
    const restore = vi.spyOn(conversationsApi, 'restore').mockResolvedValue(snapshot(3, 'restored') as never);
    await mount();
    const loadHistory = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Load history'))!;
    await act(async () => loadHistory.click());
    await edit('fresh unsaved edit');
    const restoreButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Restore version'))!;
    expect(restoreButton.disabled).toBe(true);
    expect(restore).not.toHaveBeenCalled();
  });

  it('focuses an available control when the idle choice dialog opens', async () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) });
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(15 * 60 * 1000); });
    const dialogButton = host.querySelector('[aria-labelledby="idle-title"] button');
    expect(dialogButton).not.toBeNull();
    expect(document.activeElement).toBe(dialogButton);
    const dialogButtons = host.querySelectorAll('[aria-labelledby="idle-title"] button');
    dialogButtons.forEach((button) => { button.getClientRects = () => ([{}] as unknown as DOMRectList); });
    await act(async () => dialogButton!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(dialogButtons[dialogButtons.length - 1]);
  });

  it('does not create a timed checkpoint when the conversation has not changed', async () => {
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockResolvedValue(snapshot(2, 'old') as never);
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    { type: 'dpo', data: { type: 'dpo', messages: [{ role: 'user', content: 'Q' }], chosen: [{ role: 'assistant', content: 'A' }], rejected: [{ role: 'assistant', content: 'B' }] }, label: 'Chosen response 1', value: 'A edited' },
    { type: 'kto', data: { type: 'kto', messages: [{ role: 'user', content: 'Q' }], completion: [{ role: 'assistant', content: 'A' }], label: true }, label: 'Completion 1', value: 'A edited' },
    { type: 'rl', data: { type: 'rl', messages: [{ role: 'user', content: 'Q' }], answer: '42' }, label: 'Verifiable answer', value: '43' },
  ])('edits, saves and reopens persisted $type authoring data', async ({ data, label, value }) => {
    let current: { id: string; version: number; status: 'draft' | 'review' | 'ready'; data: Record<string, unknown> } = { id: 'c1', version: 1, status: 'draft', data };
    vi.spyOn(conversationsApi, 'acquireLease').mockImplementation(async () => lease(current.version));
    vi.spyOn(conversationsApi, 'get').mockImplementation(async () => current as never);
    const save = vi.spyOn(conversationsApi, 'save').mockImplementation(async (_project, _id, body) => {
      current = { ...current, version: current.version + 1, status: body.status, data: body.data as Record<string, unknown> };
      return { ...current, lease_token: 'token' } as never;
    });
    await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: current as never, onNavigate: vi.fn(), onSaved: vi.fn() })));
    const field = host.querySelector(`textarea[aria-label="${label}"]`) as HTMLTextAreaElement;
    expect(field).toBeTruthy();
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); });
    if (data.type === 'kto') {
      const falseLabel = [...host.querySelectorAll('input[type=radio]')].find((input) => input.parentElement?.textContent?.includes('false')) as HTMLInputElement;
      await act(async () => falseLabel.click());
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('v2');
    const persisted = save.mock.calls[0][2].data;
    if (data.type === 'kto') expect(persisted).toMatchObject({ completion: [{ content: value }], label: false });
    if (data.type === 'dpo') expect(persisted).toMatchObject({ chosen: [{ content: value }], rejected: [{ content: 'B' }] });
    if (data.type === 'rl') expect(persisted).toMatchObject({ answer: value });
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: current as never, onNavigate: vi.fn(), onSaved: vi.fn() })));
    expect((host.querySelector(`textarea[aria-label="${label}"]`) as HTMLTextAreaElement).value).toBe(value);
    if (data.type === 'kto') expect((host.querySelectorAll('input[type=radio]')[1] as HTMLInputElement).checked).toBe(true);
  });

  it('keeps input disabled until the body fetched after lease acquisition is confirmed', async () => {
    const acquire = deferred<ReturnType<typeof lease>>();
    const read = deferred<ReturnType<typeof snapshot>>();
    vi.spyOn(conversationsApi, 'acquireLease').mockReturnValue(acquire.promise);
    const get = vi.spyOn(conversationsApi, 'get').mockReturnValue(read.promise as never);
    const save = vi.spyOn(conversationsApi, 'save').mockResolvedValue(snapshot(3, 'my edit') as never);
    await mount();
    expect(message().value).toBe('old'); expect(message().disabled).toBe(true); expect(get).not.toHaveBeenCalled();
    await act(async () => acquire.resolve(lease(2)));
    expect(message().disabled).toBe(true);
    await act(async () => read.resolve(snapshot(2, 'another session saved')));
    expect(message().value).toBe('another session saved'); expect(message().disabled).toBe(false);
    expect(host.textContent).toContain('v2');
    await edit('my edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save.mock.calls[0][2]).toMatchObject({ expected_version: 2, data: snapshot(2, 'my edit').data });
  });

  it('shows a conflict and releases the lease when the confirmed versions differ', async () => {
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(2));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(3, 'newer') as never);
    const release = vi.spyOn(conversationsApi, 'releaseLease').mockResolvedValue(undefined);
    await mount();
    expect(message().disabled).toBe(true);
    expect(host.textContent).toContain('v1');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('conversation version changed');
    expect(release).toHaveBeenCalledWith('p', 'c1', 'token');
  });

  it('preserves a local edit and stops input when a heartbeat reports an independent advance', async () => {
    const heartbeat = deferred<ReturnType<typeof lease>>();
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValueOnce(lease(1)).mockReturnValueOnce(heartbeat.promise);
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await edit('unsaved edit');
    await act(async () => heartbeat.resolve(lease(2)));
    expect(message().disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('conversation version changed');
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toContain('unsaved edit');
  });

  it('waits for an in-flight save before judging a heartbeat and ignores a delayed older response', async () => {
    const firstHeartbeat = deferred<ReturnType<typeof lease>>();
    const secondHeartbeat = deferred<ReturnType<typeof lease>>();
    const firstSave = deferred<ReturnType<typeof snapshot>>();
    const secondSave = deferred<ReturnType<typeof snapshot>>();
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValueOnce(lease(1)).mockReturnValueOnce(firstHeartbeat.promise).mockReturnValueOnce(secondHeartbeat.promise);
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockReturnValueOnce(firstSave.promise as never).mockReturnValueOnce(secondSave.promise as never);
    await mount();
    await edit('my first edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][2]).toMatchObject({ expected_version: 1, data: snapshot(1, 'my first edit').data });
    await act(async () => firstHeartbeat.resolve(lease(2)));
    expect(message().disabled).toBe(false);
    await act(async () => firstSave.resolve(snapshot(2, 'my first edit')));
    expect(host.textContent).toContain('v2'); expect(message().value).toBe('my first edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await edit('my second edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][2]).toMatchObject({ expected_version: 2, data: snapshot(2, 'my second edit').data });
    await act(async () => secondSave.resolve(snapshot(3, 'my second edit')));
    await act(async () => secondHeartbeat.resolve(lease(2)));
    expect(host.textContent).toContain('v3'); expect(message().value).toBe('my second edit'); expect(message().disabled).toBe(false);
  });
  it('blocks a queued save when a heartbeat is ahead of the preceding save', async () => {
    const heartbeat = deferred<ReturnType<typeof lease>>();
    const firstSave = deferred<ReturnType<typeof snapshot>>();
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValueOnce(lease(1)).mockReturnValueOnce(heartbeat.promise);
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockReturnValueOnce(firstSave.promise as never);
    await mount();
    await edit('first edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await act(async () => heartbeat.resolve(lease(3)));
    await edit('second edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => firstSave.resolve(snapshot(2, 'first edit')));
    expect(save).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('v2');
    expect(message().value).toBe('second edit');
    expect(message().disabled).toBe(true);
    expect(JSON.parse(localStorage.getItem('codataforge.draft:u:p:c1')!)).toMatchObject({ version: 2, data: snapshot(2, 'second edit').data });
  });

  it('sends a queued ordinary autosave with the confirmed version and newer input', async () => {
    const firstSave = deferred<ReturnType<typeof snapshot>>();
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockReturnValueOnce(firstSave.promise as never).mockResolvedValueOnce(snapshot(3, 'second edit') as never);
    await mount();
    await edit('first edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    await edit('second edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => firstSave.resolve(snapshot(2, 'first edit')));
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][2]).toMatchObject({ expected_version: 2, data: snapshot(2, 'second edit').data });
    expect(message().value).toBe('second edit');
    expect(host.textContent).toContain('v3');
  });

  it('releases an acquired lease when closed during the confirmation read', async () => {
    const read = deferred<ReturnType<typeof snapshot>>();
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockReturnValue(read.promise as never);
    const release = vi.spyOn(conversationsApi, 'releaseLease').mockResolvedValue(undefined);
    const onClose = vi.fn();
    const onSaved = vi.fn();
    await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, onNavigate: onClose, onSaved })));
    const close = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Close')!;
    await act(async () => close.click());
    expect(onClose).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith('p', 'c1', 'token');
    await act(async () => root.unmount());
    await act(async () => read.resolve(snapshot(1, 'late')));
    expect(release).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('releases on unmount while the confirmation read is pending and ignores its late mismatch', async () => {
    const read = deferred<ReturnType<typeof snapshot>>();
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockReturnValue(read.promise as never);
    const release = vi.spyOn(conversationsApi, 'releaseLease').mockResolvedValue(undefined);
    const onSaved = vi.fn();
    await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, onNavigate: vi.fn(), onSaved })));
    await act(async () => root.unmount());
    expect(release).toHaveBeenCalledTimes(1);
    await act(async () => read.resolve(snapshot(2, 'late')));
    expect(release).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('preserves an edit made faster than the debounce and releases its lease on navigation unmount', async () => {
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockResolvedValue(snapshot(2, 'quick edit') as never);
    const release = vi.spyOn(conversationsApi, 'releaseLease').mockResolvedValue(undefined);
    await mount();
    await edit('quick edit');
    await act(async () => root.unmount());
    expect(save).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('codataforge.draft:u:p:c1')!)).toMatchObject({ version: 1, data: snapshot(1, 'quick edit').data });
    expect(release).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledWith('p', 'c1', 'token');
  });

  it('writes a scoped local recovery draft before the server debounce and clears it after confirmation', async () => {
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockResolvedValue(snapshot(2, 'hard reload edit') as never);
    await mount();
    await edit('hard reload edit');
    expect(JSON.parse(localStorage.getItem('codataforge.draft:u:p:c1')!)).toMatchObject({
      version: 1,
      status: 'draft',
      data: snapshot(1, 'hard reload edit').data,
    });
    expect(localStorage.getItem('codataforge.draft:other:p:c1')).toBeNull();
    expect(save).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save).toHaveBeenCalledOnce();
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toBeNull();
  });

  it('does not resurrect an older recovered draft after the matching edit is saved and the panel reopens', async () => {
    const older = JSON.stringify({ data: snapshot(1, 'older draft').data, status: 'draft', version: 1 });
    localStorage.setItem('codataforge.draft:u:p:c1', older);
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    vi.spyOn(conversationsApi, 'save').mockResolvedValue(snapshot(2, 'applied edit') as never);
    await mount();
    await edit('applied edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toBeNull();

    await act(async () => root.unmount());
    root = createRoot(host);
    await mount();
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toBeNull();
    expect(host.textContent).not.toContain('A saved local draft is available');
  });

  it('keeps a newer local edit when an older in-flight snapshot is confirmed', async () => {
    const firstSave = deferred<ReturnType<typeof snapshot>>();
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockReturnValueOnce(firstSave.promise as never).mockResolvedValueOnce(snapshot(3, 'newer edit') as never);
    await mount();
    await edit('first edit');
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    await edit('newer edit');
    await act(async () => firstSave.resolve(snapshot(2, 'first edit')));
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toContain('newer edit');
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).not.toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][2]).toMatchObject({ expected_version: 2, data: snapshot(2, 'newer edit').data });
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toBeNull();
  });

  it('keeps a same-dialog draft visible but unrestorable when its server version changed', async () => {
    localStorage.setItem('codataforge.draft:u:p:c1', JSON.stringify({ data: snapshot(1, 'unsaved local edit').data, status: 'draft', version: 1 }));
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(2));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(2, 'saved elsewhere') as never);
    await mount();
    expect(message().value).toBe('saved elsewhere');
    expect(host.textContent).toContain('A saved local draft is available');
    const restore = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('Restore draft'));
    expect(restore).toBeDefined();
    expect(restore!.disabled).toBe(true);
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toContain('unsaved local edit');
  });

  it('retries a busy edit lock through the normal acquire and snapshot flow, keeping failures retryable', async () => {
    const busy = new ApiError(423, { error: { code: 'LEASE_BUSY', message: 'Conversation is being edited' } }, 'Request failed');
    localStorage.setItem('codataforge.draft:u:p:c1', JSON.stringify({ data: snapshot(1, 'local edit').data, status: 'draft', version: 1 }));
    const acquire = vi.spyOn(conversationsApi, 'acquireLease').mockRejectedValueOnce(busy).mockRejectedValueOnce(busy).mockResolvedValueOnce(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    await mount();
    expect(host.textContent).toContain('The edit lock is still held elsewhere.');
    const retry = () => Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('Try edit lock again'))!;
    expect(retry().disabled).toBe(false);
    await act(async () => retry().click());
    expect(retry()).toBeDefined();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('being edited by someone else');
    await act(async () => retry().click());
    expect(acquire).toHaveBeenCalledTimes(3);
    expect(message().disabled).toBe(false);
    expect(host.textContent).toContain('A saved local draft is available');
    const restore = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('Restore draft'))!;
    expect(restore.disabled).toBe(false);
  });

  it('removes a newly created draft when edits return to the exact baseline before debounce', async () => {
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockResolvedValue(snapshot(2, 'temporary edit') as never);
    await mount();
    await edit('temporary edit');
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toContain('temporary edit');
    await edit('old');
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(save).not.toHaveBeenCalled();
  });

  it('does not remove a draft that already existed when the panel opened', async () => {
    const existing = JSON.stringify({ data: snapshot(1, 'earlier local draft').data, status: 'draft', version: 1 });
    localStorage.setItem('codataforge.draft:u:p:c1', existing);
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    await mount();
    await edit('temporary edit');
    await edit('old');
    expect(localStorage.getItem('codataforge.draft:u:p:c1')).toBe(existing);
  });

  it('keeps editing available and does not release or navigate when the close flush is rejected', async () => {
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockRejectedValue(new Error('save refused'));
    const release = vi.spyOn(conversationsApi, 'releaseLease').mockResolvedValue(undefined);
    const onClose = vi.fn();
    await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, onNavigate: onClose, onSaved: vi.fn() })));
    await edit('rejected edit');
    const close = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Close')!;
    await act(async () => close.click());
    expect(save).toHaveBeenCalledOnce();
    expect(JSON.parse(localStorage.getItem('codataforge.draft:u:p:c1')!)).toMatchObject({ version: 1, data: snapshot(1, 'rejected edit').data });
    expect(release).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(message().disabled).toBe(false);
  });

  it('cancels a rejected A to B target so a later Close cannot open stale B', async () => {
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const save = vi.spyOn(conversationsApi, 'save').mockRejectedValueOnce(new Error('503 save refused'));
    const navigate = vi.fn();
    const props = { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, onNavigate: navigate, onSaved: vi.fn() };
    await act(async () => root.render(createElement(ServerConversationPanel, { ...props, leaveRequest: null })));
    await edit('unsaved line');
    await act(async () => root.render(createElement(ServerConversationPanel, { ...props, leaveRequest: { sequence: 1, targetId: 'c2' } })));
    expect(save).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
    expect(message().disabled).toBe(false);
    // Match the reported case: after the temporary server error, restore the
    // text already stored on A and close the editor.
    await edit('old');
    const close = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Close')!;
    await act(async () => close.click());
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith(null);
    expect(navigate).not.toHaveBeenCalledWith('c2');
  });

  it('waits for a server flush before navigating away from a fast edit', async () => {
    const saving = deferred<ReturnType<typeof snapshot>>();
    const save = vi.spyOn(conversationsApi, 'save').mockReturnValue(saving.promise as never);
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease(1));
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'old') as never);
    const navigate = vi.fn();
    await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, leaveRequest: null, onNavigate: navigate, onSaved: vi.fn() })));
    await edit('last typed line');
    await act(async () => root.render(createElement(ServerConversationPanel, { projectId: 'p', userId: 'u', canEdit: true, conversation: snapshot(1, 'old') as never, leaveRequest: { sequence: 1, targetId: 'c2' }, onNavigate: navigate, onSaved: vi.fn() })));
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][2]).toMatchObject({ expected_version: 1, data: snapshot(1, 'last typed line').data });
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => saving.resolve(snapshot(2, 'last typed line')));
    expect(navigate).toHaveBeenCalledWith('c2');
  });

});
