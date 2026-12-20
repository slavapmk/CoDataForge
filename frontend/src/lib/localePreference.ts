/** Keep account locale writes in user-choice order and continue after failures. */
export class LocalePreferenceSaveQueue {
  private tail: Promise<void> = Promise.resolve();

  save(savePreference: () => Promise<unknown>): Promise<void> {
    const result = this.tail.then(async () => { await savePreference(); });
    this.tail = result.catch(() => undefined);
    return result;
  }
}

export async function attemptLocalePreferenceSave(save: () => Promise<unknown>): Promise<boolean> {
  try {
    await save();
    return true;
  } catch {
    return false;
  }
}

export function localeSaveFeedback(locale: 'en' | 'ru', retry: () => void) {
  const russian = locale === 'ru';
  return {
    message: russian ? '\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0441\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u044f\u0437\u044b\u043a.' : 'Could not save language.',
    retryLabel: russian ? '\u041f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u044c' : 'Retry',
    retry,
  };
}
