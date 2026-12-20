import { describe, expect, it, vi } from 'vitest';
import { attemptLocalePreferenceSave, localeSaveFeedback, LocalePreferenceSaveQueue } from './localePreference';

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe('locale preference save ordering', () => {
  it('sends a quick newer choice after the older request and leaves the newer value last', async () => {
    const queue = new LocalePreferenceSaveQueue();
    const first = deferred();
    const applied: string[] = [];
    const saveRu = vi.fn(() => first.promise.then(() => { applied.push('ru'); }));
    const saveEn = vi.fn(async () => { applied.push('en'); });

    const earlier = queue.save(saveRu);
    const newer = queue.save(saveEn);
    await flush();
    expect(saveRu).toHaveBeenCalledOnce();
    expect(saveEn).not.toHaveBeenCalled();

    first.resolve();
    await Promise.all([earlier, newer]);
    expect(applied).toEqual(['ru', 'en']);
  });

  it('continues with the latest choice after an earlier save fails', async () => {
    const queue = new LocalePreferenceSaveQueue();
    const first = deferred();
    const applied: string[] = [];
    const earlier = queue.save(() => first.promise.then(() => { applied.push('ru'); }));
    const newer = queue.save(async () => { applied.push('en'); });
    first.reject(new Error('save rejected'));

    await expect(earlier).rejects.toThrow('save rejected');
    await expect(newer).resolves.toBeUndefined();
    expect(applied).toEqual(['en']);
  });

  it('returns failure instead of false success and exposes a working retry action', async () => {
    const failed = await attemptLocalePreferenceSave(async () => { throw new Error('rejected'); });
    expect(failed).toBe(false);

    const retry = vi.fn();
    const feedback = localeSaveFeedback('en', retry);
    expect(feedback.message).toBe('Could not save language.');
    expect(feedback.retryLabel).toBe('Retry');
    feedback.retry();
    expect(retry).toHaveBeenCalledOnce();
  });
});
