let activeShareToken: string | null = null;
let loginRequiredForShare = false;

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
