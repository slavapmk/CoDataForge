let activeShareToken: string | null = null;
let loginRequiredForShare = false;

/** Extract a share token from a HashRouter URL without exposing it after startup. */
export function consumeShareTokenFromHash(hash: string): { token: string | null; cleanHash: string } {
  const queryStart = hash.indexOf('?');
  if (queryStart < 0) return { token: null, cleanHash: hash };
  const route = hash.slice(0, queryStart);
  const params = new URLSearchParams(hash.slice(queryStart + 1));
  const token = params.get('share');
  if (!token) return { token: null, cleanHash: hash };
  params.delete('share');
  const rest = params.toString();
  return { token, cleanHash: `${route}${rest ? `?${rest}` : ''}` };
}

export function setActiveShareToken(token: string | null): void {
  activeShareToken = token;
}

export function getActiveShareToken(): string | null {
  return activeShareToken;
}

export function hasActiveShareToken(): boolean {
  return activeShareToken !== null;
}

export function setShareLoginRequired(value: boolean): void {
  loginRequiredForShare = value;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('share-login-required'));
}
export function isShareLoginRequired(): boolean { return loginRequiredForShare; }
