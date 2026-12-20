import { getActiveShareToken } from './shareContext';
import { preferredLocale, translate, translateApiError, type Locale, type LocaleKey } from './locale';

export type ApiErrorBody = {
  error?: {
    code?: string;
    message?: string;
    message_key?: string;
    details?: unknown;
    request_id?: string;
  };
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly messageKey?: string;
  readonly details: unknown;
  readonly requestId?: string;

  constructor(status: number, body: ApiErrorBody, fallback: string) {
    const error = body.error;
    super(fallback);
    this.name = 'ApiError';
    this.status = status;
    this.code = error?.code ?? 'HTTP_ERROR';
    this.messageKey = error?.message_key;
    this.details = error?.details;
    this.requestId = error?.request_id;
  }
}

export function apiErrorText(reason: unknown, locale: Locale, fallbackKey: LocaleKey = 'requestError'): string {
  const fallback = translate(locale, fallbackKey);
  return reason instanceof ApiError ? translateApiError(locale, reason.code, fallback) : fallback;
}

const API_ROOT = '/api/v1';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function tabId(): string {
  if (typeof sessionStorage === 'undefined') return '';
  const key = 'codataforge.tab_id';
  let id = sessionStorage.getItem(key);
  if (!id) { id = crypto.randomUUID(); sessionStorage.setItem(key, id); }
  return id;
}

function cookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const prefix = `${name}=`;
  const value = document.cookie.split('; ').find((part) => part.startsWith(prefix));
  return value ? decodeURIComponent(value.slice(prefix.length)) : undefined;
}

export type ApiRequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
  /** Supply only when an operation is explicitly bound to a share link. */
  shareToken?: string | null;
  /** Adds If-Match for optimistic concurrency. */
  version?: number;
  /** Maximum response bytes consumed before JSON parsing. */
  responseMaxBytes?: number;
  /** Shared mutable budget counting actual response body bytes across requests. */
  responseBudget?: { remaining: number };
};

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  const currentTabId = tabId();
  if (currentTabId) headers.set('X-Tab-ID', currentTabId);
  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (MUTATING_METHODS.has(method)) {
    const csrf = cookie('csrf_token') ?? cookie('csrf');
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }
  const shareScoped = /^\/(projects\/|conversations\/)/.test(path.startsWith('/') ? path : `/${path}`);
  const shareToken = Object.prototype.hasOwnProperty.call(options, 'shareToken')
    ? options.shareToken
    : (shareScoped ? getActiveShareToken() : null);
  if (shareToken) headers.set('X-Share-Token', shareToken);
  if (options.version !== undefined) headers.set('If-Match', String(options.version));

  const { shareToken: _shareToken, version: _version, responseMaxBytes, responseBudget, body, ...init } = options;
  const response = await fetch(`${API_ROOT}${path.startsWith('/') ? path : `/${path}`}`, {
    ...init,
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    let payload: ApiErrorBody = {};
    try { payload = await response.json() as ApiErrorBody; } catch { /* non-JSON error */ }
    throw new ApiError(response.status, payload, translate(preferredLocale(), 'requestError'));
  }
  if (response.status === 204) return undefined as T;
  if (responseMaxBytes !== undefined || responseBudget !== undefined) {
    if (!response.body) throw new Error('Response body is empty');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const cap = Math.min(responseMaxBytes ?? Infinity, responseBudget?.remaining ?? Infinity);
        if (size + value.byteLength > cap) {
          await reader.cancel();
          throw new ResponseTooLargeError();
        }
        size += value.byteLength;
        if (responseBudget) responseBudget.remaining -= value.byteLength;
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  }
  return await response.json() as T;
}

export class ResponseTooLargeError extends Error {
  constructor() { super('Response exceeds the configured byte limit'); this.name = 'ResponseTooLargeError'; }
}

export type CursorPage<T> = { items: T[]; next_cursor: string | null };

export type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  dataset_type: 'sft' | 'dpo' | 'kto' | 'rl';
  target_model_id: string;
    authoring_presets?: AuthoringPresets;
  owner_id: string | null;
  created_at: string;
  updated_at: string;
  my_role: 'owner' | 'co_owner' | 'editor' | 'reader';
  version: number;
};

export type AuthoringPresets = {
  system_prompts: Array<{ id: string; name: string; content: string }>;
  tool_sets: Array<{ id: string; name: string; tools: Array<{ name: string; description?: string; parameters: Record<string, unknown> }> }>;
  default_system_prompt_id?: string | null;
  default_tool_set_id?: string | null;
};

export type ConversationStatus = 'draft' | 'review' | 'ready';
export type ServerConversationSummary = {
  id: string;
  project_id: string;
  status: ConversationStatus;
  version: number;
  created_at: string;
  updated_at: string;
  type?: string;
  preview?: string;
};
export type ServerConversation<TData = unknown> = ServerConversationSummary & {
  data: TData;
  lease_token?: string | null;
};
export type ConversationHistoryEntry<TData = unknown> = { version: number; status: ConversationStatus; data: TData; author_user_id: string; author_label: string; created_at: string };
export type BulkOperation = 'tags' | 'split' | 'trash' | 'restore';
export type BulkConversationResult = { id: string; state: 'updated' | 'skipped'; reason_code: string | null; current_version: number | null };
export type BulkConversationsResponse = { results: BulkConversationResult[]; updated: number; skipped: number };

export type ProjectAnalytics = {
  total: number;
  by_status: Record<string, number>;
  by_type: Record<string, number>;
};

export const conversationsApi = {
  list(projectId: string, params: { cursor?: string | null; limit?: number; status?: ConversationStatus; q?: string; include_trash?: boolean } = {}, options?: { signal?: AbortSignal; responseMaxBytes?: number; responseBudget?: { remaining: number } }) {
    return apiRequest<CursorPage<ServerConversationSummary>>(`/projects/${encodeURIComponent(projectId)}/conversations${cursorParams(params)}`, options);
  },
  create(projectId: string, data?: Record<string, unknown>) {
    return apiRequest<ServerConversation>(`/projects/${encodeURIComponent(projectId)}/conversations`, { method: 'POST', body: data ? { data } : {} });
  },
  get(projectId: string, conversationId: string, options?: { signal?: AbortSignal; responseMaxBytes?: number; responseBudget?: { remaining: number } }) {
    return apiRequest<ServerConversation>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`, options);
  },
  acquireLease(projectId: string, conversationId: string, leaseToken?: string) {
    return apiRequest<{ lease_token: string; expires_at: string; version: number }>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/lease`, { method: 'POST', body: { lease_token: leaseToken ?? null } });
  },
  releaseLease(projectId: string, conversationId: string, leaseToken: string) {
    return apiRequest<void>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/lease`, { method: 'DELETE', body: { lease_token: leaseToken } });
  },
  save<TData>(projectId: string, conversationId: string, input: { lease_token: string; expected_version: number; status: ConversationStatus; data: TData }) {
    return apiRequest<ServerConversation<TData>>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`, { method: 'PATCH', body: input, version: input.expected_version });
  },
  history(projectId: string, conversationId: string) {
    return apiRequest<ConversationHistoryEntry[]>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/history`);
  },
  restore(projectId: string, conversationId: string, input: { version: number; lease_token: string; expected_version: number }) {
    return apiRequest<ServerConversation>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/restore`, { method: 'POST', body: input, version: input.expected_version });
  },
  trash(projectId: string, conversationId: string) { return apiRequest<void>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE' }); },
  untrash(projectId: string, conversationId: string) { return apiRequest<ServerConversation>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/untrash`, { method: 'POST', body: {} }); },
  permanentlyDelete(projectId: string, conversationId: string) { return apiRequest<void>(`/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/permanent?confirm=true`, { method: 'DELETE' }); },
  bulk(projectId: string, input: { operation: BulkOperation; items: Array<{ id: string; expected_version: number }>; add_tags?: string[]; remove_tags?: string[]; split?: 'train' | 'validation' | 'test'; confirm?: boolean }) {
    return apiRequest<BulkConversationsResponse>(`/projects/${encodeURIComponent(projectId)}/conversations/bulk`, { method: 'POST', body: input });
  },
};

export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type ServerJob = { id: string; project_id: string; kind: 'import' | 'export'; state: JobState; progress: number; report: Record<string, unknown>; error_code: string | null; created_at: string; updated_at: string; finished_at: string | null };
export type StagedUpload = { id: string; filename: string; size_bytes: number; state: string };
export const jobsApi = {
  create(projectId: string, input: { kind: 'import' | 'export'; options: Record<string, unknown>; idempotency_key: string; upload_id?: string }) {
    return apiRequest<ServerJob>(`/projects/${encodeURIComponent(projectId)}/jobs`, { method: 'POST', body: input });
  },
  upload(projectId: string, file: File) {
    const body = new FormData();
    body.append('file', file);
    return apiRequest<StagedUpload>(`/projects/${encodeURIComponent(projectId)}/uploads`, { method: 'POST', body });
  },
  get(jobId: string, shareToken?: string | null) { return apiRequest<ServerJob>(`/jobs/${encodeURIComponent(jobId)}`, { shareToken: shareToken ?? getActiveShareToken() ?? undefined }); },
  cancel(jobId: string, shareToken?: string | null) { return apiRequest<ServerJob>(`/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST', body: {}, shareToken: shareToken ?? getActiveShareToken() ?? undefined }); },
  artifact(jobId: string, shareToken?: string | null) { return downloadJobFile(jobId, 'artifact', shareToken); },
  report(jobId: string, shareToken?: string | null) { return downloadJobFile(jobId, 'report/download', shareToken); },
};

async function downloadJobFile(jobId: string, path: string, token?: string | null): Promise<Blob> {
  const headers = new Headers({ Accept: 'application/octet-stream' });
  const shareToken = token ?? getActiveShareToken();
  if (shareToken) headers.set('X-Share-Token', shareToken);
  const response = await fetch(`${API_ROOT}/jobs/${encodeURIComponent(jobId)}/${path}`, { headers, credentials: 'include' });
  if (!response.ok) {
    let payload: ApiErrorBody = {};
    try { payload = await response.json() as ApiErrorBody; } catch { /* response may not be JSON */ }
    throw new ApiError(response.status, payload, translate(preferredLocale(), 'requestError'));
  }
  return response.blob();
}

export const projectsApi = {
  list(cursor?: string | null, limit = 50, options: Pick<RequestInit, 'signal'> = {}) {
    return apiRequest<CursorPage<ProjectSummary>>(`/projects${cursorParams({ cursor, limit })}`, options);
  },
  get(id: string, options: Pick<RequestInit, 'signal'> & { shareToken?: string | null } = {}) { return apiRequest<ProjectSummary>(`/projects/${encodeURIComponent(id)}`, options); },
  analytics(id: string) { return apiRequest<ProjectAnalytics>(`/projects/${encodeURIComponent(id)}/analytics`); },
  create(input: { name: string; description: string; dataset_type: ProjectSummary['dataset_type']; target_model_id: string }) {
    return apiRequest<ProjectSummary>('/projects', { method: 'POST', body: input });
  },
    update(id: string, patch: { name?: string; description?: string; dataset_type?: ProjectSummary['dataset_type']; target_model_id?: string; authoring_presets?: AuthoringPresets }, version?: number) {
    return apiRequest<ProjectSummary>(`/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, version });
  },
  delete(id: string, version?: number) {
    return apiRequest<void>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE', version });
  },
  trash() { return apiRequest<ProjectSummary[]>('/project-trash'); },
  restore(id: string) { return apiRequest<ProjectSummary>(`/project-trash/${encodeURIComponent(id)}/restore`, { method: 'POST', body: {} }); },
  permanentlyDelete(id: string) { return apiRequest<void>(`/projects/${encodeURIComponent(id)}/permanent?confirm=true`, { method: 'DELETE' }); },
  shares(projectId: string) { return apiRequest<ProjectShare[]>(`/projects/${encodeURIComponent(projectId)}/shares`, { shareToken: null }); },
  createShare(projectId: string, input: { label: string; role: 'view' | 'edit'; expires_days: number; allow_export: boolean }) {
    return apiRequest<ProjectShare>(`/projects/${encodeURIComponent(projectId)}/shares`, { method: 'POST', body: input, shareToken: null });
  },
  revokeShare(projectId: string, shareId: string) {
    return apiRequest<void>(`/projects/${encodeURIComponent(projectId)}/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE', shareToken: null });
  },
  members(projectId: string) {
    return apiRequest<ProjectMember[]>(`/projects/${encodeURIComponent(projectId)}/members`, { shareToken: null });
  },
  addMember(projectId: string, input: { login: string; role: ProjectMemberRole }) {
    return apiRequest<ProjectMember>(`/projects/${encodeURIComponent(projectId)}/members`, { method: 'POST', body: input, shareToken: null });
  },
  removeMember(projectId: string, userId: string) {
    return apiRequest<void>(`/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE', shareToken: null });
  },
  transferOwner(projectId: string, userId: string) {
    return apiRequest<ProjectSummary>(`/projects/${encodeURIComponent(projectId)}/owner`, { method: 'POST', body: { user_id: userId }, shareToken: null });
  },
};

export type ProjectMemberRole = 'owner' | 'co_owner' | 'editor' | 'reader';
export type ProjectMember = { user_id: string; login: string; role: ProjectMemberRole };
export type ProjectShare = { id: string; project_id: string; label: string; role: 'view' | 'edit'; allow_export: boolean; expires_at: string; revoked_at: string | null; token?: string | null };

export type PresenceEntry = { id: string; user_id: string | null; guest_id: string | null; display_name: string; mode: 'view' | 'edit'; conversation_id: string | null; last_seen_at: string };
export const presenceApi = {
  heartbeat(projectId: string, input: { tab_id: string; guest_id?: string; display_name?: string; mode: 'view' | 'edit'; conversation_id?: string | null }) {
    return apiRequest<PresenceEntry>(`/projects/${encodeURIComponent(projectId)}/presence`, { method: 'POST', body: input });
  },
  list(projectId: string) { return apiRequest<PresenceEntry[]>(`/projects/${encodeURIComponent(projectId)}/presence`); },
};

export type AdminUser = { id: string; login: string; role: string; active: boolean; created_at: string };
export type AdminUserSession = { id: string; user_agent: string; created_at: string; last_seen_at: string; expires_at: string; current: boolean };
export const adminApi = {
  registrationSetting() { return apiRequest<{ enabled: boolean }>('/admin/settings/registration'); },
  setRegistration(enabled: boolean) { return apiRequest<{ enabled: boolean }>('/admin/settings/registration', { method: 'PUT', body: { enabled } }); },
  users() { return apiRequest<AdminUser[]>('/admin/users'); },
  userSessions(id: string) { return apiRequest<AdminUserSession[]>(`/admin/users/${encodeURIComponent(id)}/sessions`); },
  revokeUserSession(userId: string, sessionId: string) { return apiRequest<void>(`/admin/users/${encodeURIComponent(userId)}/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }); },
  blockUser(id: string, blocked: boolean) { return apiRequest<AdminUser>(`/admin/users/${encodeURIComponent(id)}/block`, { method: 'PATCH', body: { blocked } }); },
  deleteUser(id: string) { return apiRequest<void>(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  trashProjects() { return apiRequest<ProjectSummary[]>('/admin/trash/projects'); },
  trashProjectConversations(projectId: string, cursor?: string | null, limit = 50) {
    return apiRequest<CursorPage<ServerConversationSummary>>(`/admin/trash/projects/${encodeURIComponent(projectId)}/conversations${cursorParams({ cursor, limit })}`);
  },
  trashProjectConversation(projectId: string, conversationId: string) {
    return apiRequest<ServerConversation>(`/admin/trash/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`);
  },
  restoreProject(id: string, login: string) { return apiRequest<ProjectSummary>(`/admin/trash/projects/${encodeURIComponent(id)}/restore`, { method: 'POST', body: { login } }); },
};

export function cursorParams(params: { cursor?: string | null; limit?: number; [key: string]: string | number | boolean | null | undefined }): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  const serialized = query.toString();
  return serialized ? `?${serialized}` : '';
}

