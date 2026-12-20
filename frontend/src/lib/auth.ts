import { apiRequest } from './api';

export type User = {
  id: string;
  login: string;
  role?: 'admin' | 'user';
  must_change_credentials?: boolean;
  locale?: 'en' | 'ru';
  theme?: 'light' | 'dark' | 'system';
};

export type SessionState = { user: User | null; authenticated: boolean; session_id: string };
export type AuthResult = SessionState & { csrf_token: string };
export type AuthSessionInfo = { id: string; user_agent: string; created_at: string; last_seen_at: string; expires_at: string; current: boolean };

export const authApi = {
  register(login: string, password: string, locale: 'en' | 'ru') {
    return apiRequest<AuthResult>('/auth/register', { method: 'POST', body: { login, password, locale } });
  },
  login(login: string, password: string) {
    return apiRequest<AuthResult>('/auth/login', { method: 'POST', body: { login, password } });
  },
  logout() {
    return apiRequest<void>('/auth/logout', { method: 'POST' });
  },
  me() {
    return apiRequest<AuthResult>('/auth/me');
  },
  bootstrapCredentials(currentLogin: string, currentPassword: string, login: string, password: string) {
    return apiRequest<AuthResult>('/auth/credentials/bootstrap', {
      method: 'PATCH',
      body: { current_login: currentLogin, current_password: currentPassword, login, password },
    });
  },
  updatePreferences(preferences: { locale?: 'en' | 'ru'; theme?: 'light' | 'dark' | 'system' }, expectedSession?: string) {
    return apiRequest<User>('/auth/preferences', { method: 'PATCH', body: preferences, headers: expectedSession ? { 'X-Expected-Session': expectedSession } : undefined });
  },
  sessions() { return apiRequest<AuthSessionInfo[]>('/auth/sessions'); },
  revokeSession(id: string) { return apiRequest<void>(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  changePassword(current_password: string, new_password: string) { return apiRequest<AuthResult>('/auth/password', { method: 'POST', body: { current_password, new_password } }); },
  changeLogin(current_password: string, login: string) { return apiRequest<AuthResult>('/auth/login', { method: 'PATCH', body: { current_password, login } }); },
  deleteAccount() { return apiRequest<void>('/auth/account', { method: 'DELETE' }); },
};
