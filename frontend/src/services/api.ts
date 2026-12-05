import type {
  AIStatus,
  AuditLogItem,
  AuthSuccessResponse,
  Branch,
  ChangeRequest,
  ChatMessage,
  CodeAnalysisResponse,
  ConversationDetail,
  ConversationSummary,
  DashboardMetrics,
  FindingContext,
  FindingExplanationResponse,
  HealthCheckResponse,
  Project,
  ProjectFile,
  FileVersion,
  ResourcePermission,
  Role,
  ScanComparisonResponse,
  ScanHistoryItem,
  SettingsInfo,
  Team,
  TeamInvitation,
  ThemeMode,
  TwoFactorBackupCodesResponse,
  TwoFactorSetupResponse,
  TwoFactorStatusResponse,
  TwoFactorVerifySetupResponse,
  User,
  VerifyFixResponse,
} from '../types';

const API_BASE = '/api/v1';

let memoryCsrfToken: string | null = null;
let inFlightCsrfPromise: Promise<string | null> | null = null;

export function getCsrfToken(): string | null {
  if (typeof document !== 'undefined') {
    const match = document.cookie
      .split('; ')
      .find((row) => row.startsWith('codeguard_csrf='));
    if (match) {
      const raw = match.slice('codeguard_csrf='.length).replace(/^"|"$/g, '');
      try {
        const decoded = decodeURIComponent(raw);
        if (decoded) {
          memoryCsrfToken = decoded;
          return decoded;
        }
      } catch {
        if (raw) {
          memoryCsrfToken = raw;
          return raw;
        }
      }
    }
  }
  return memoryCsrfToken;
}

export async function fetchCsrfToken(forceRefresh: boolean = false): Promise<string | null> {
  if (inFlightCsrfPromise && !forceRefresh) {
    return inFlightCsrfPromise;
  }

  const run = async (): Promise<string | null> => {
    try {
      const url = forceRefresh ? `${API_BASE}/auth/csrf?refresh=true` : `${API_BASE}/auth/csrf`;
      const res = await window.fetch(url, {
        method: 'GET',
        credentials: 'include',
      });
      if (!res.ok) return null;
      const headerToken = res.headers.get('X-CSRF-Token');
      let token = headerToken || null;
      try {
        const data = await res.json();
        if (typeof data?.csrf_token === 'string' && data.csrf_token) {
          token = data.csrf_token;
        }
      } catch {
        // ignore JSON parse issues if header/cookie already present
      }
      if (token) {
        memoryCsrfToken = token;
      }
      return getCsrfToken() || token;
    } catch {
      return null;
    } finally {
      inFlightCsrfPromise = null;
    }
  };

  inFlightCsrfPromise = run();
  return inFlightCsrfPromise;
}

export async function ensureCsrfToken(): Promise<string | null> {
  const existing = getCsrfToken();
  if (existing) return existing;
  return fetchCsrfToken(false);
}

function withCsrfHeaders(headers: HeadersInit = {}, explicitToken?: string | null): HeadersInit {
  const csrf = explicitToken || getCsrfToken();
  if (!csrf) return headers;
  const normalized = new Headers(headers);
  normalized.set('X-CSRF-Token', csrf);
  return normalized;
}

async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const isMutating = method === 'POST' || method === 'PUT' || method === 'DELETE' || method === 'PATCH';

  let csrfToken: string | null = null;
  if (isMutating) {
    csrfToken = await ensureCsrfToken();
  }

  const headers = isMutating ? withCsrfHeaders(init.headers, csrfToken) : init.headers;
  const response = await window.fetch(input, {
    ...init,
    credentials: 'include',
    ...(headers ? { headers } : {}),
  });

  const rotatedHeader = response.headers.get('X-CSRF-Token');
  if (rotatedHeader) {
    memoryCsrfToken = rotatedHeader;
  }

  // Graceful recovery if CSRF token expired or rotated out-of-band
  if (isMutating && response.status === 403) {
    let isCsrfFailure = false;
    try {
      const cloned = response.clone();
      const body = await cloned.json();
      if (typeof body?.detail === 'string' && body.detail.toLowerCase().includes('csrf')) {
        isCsrfFailure = true;
      }
    } catch {
      // ignore non-JSON 403 bodies
    }

    if (isCsrfFailure) {
      const refreshedToken = await fetchCsrfToken(true);
      if (refreshedToken) {
        const retryHeaders = withCsrfHeaders(init.headers, refreshedToken);
        const retryResponse = await window.fetch(input, {
          ...init,
          credentials: 'include',
          headers: retryHeaders,
        });
        const retryHeaderToken = retryResponse.headers.get('X-CSRF-Token');
        if (retryHeaderToken) {
          memoryCsrfToken = retryHeaderToken;
        }
        return retryResponse;
      }
    }
  }

  return response;
}

export class ApiError extends Error {
  status: number;
  retryAfterSeconds?: number;
  errorType?: string;
  isQuotaExceeded?: boolean;

  constructor(
    status: number,
    message: string,
    retryAfterSeconds?: number,
    errorType?: string,
    isQuotaExceeded?: boolean
  ) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
    this.retryAfterSeconds = retryAfterSeconds;
    this.errorType = errorType;
    this.isQuotaExceeded = isQuotaExceeded;
  }
}

async function handleResponse<T>(response: Response, defaultErrorMsg: string): Promise<T> {
  if (!response.ok) {
    let errorMsg = defaultErrorMsg;
    let retryAfterSeconds: number | undefined;
    let errorType: string | undefined;
    let isQuotaExceeded: boolean | undefined;

    const retryHeader = response.headers.get('Retry-After');
    if (retryHeader && !isNaN(parseInt(retryHeader, 10))) {
      retryAfterSeconds = parseInt(retryHeader, 10);
    }

    try {
      const errorJson = await response.json();
      if (errorJson.detail) {
        errorMsg = typeof errorJson.detail === 'string' ? errorJson.detail : JSON.stringify(errorJson.detail);
      }
      if (errorJson.retry_after_seconds !== undefined && !isNaN(parseInt(errorJson.retry_after_seconds, 10))) {
        retryAfterSeconds = parseInt(errorJson.retry_after_seconds, 10);
      }
      if (errorJson.error_type) {
        errorType = errorJson.error_type;
      }
      if (errorJson.is_quota_exceeded !== undefined) {
        isQuotaExceeded = Boolean(errorJson.is_quota_exceeded);
      }
    } catch {
      errorMsg = `${defaultErrorMsg} (${response.status}: ${response.statusText})`;
    }
    throw new ApiError(response.status, errorMsg, retryAfterSeconds, errorType, isQuotaExceeded);
  }
  return response.json();
}

// =========================================================================
// AUTHENTICATION APIs
// =========================================================================

export async function registerUser(fullName: string, email: string, password: string): Promise<AuthSuccessResponse> {
  const response = await apiFetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ full_name: fullName, email, password }),
  });
  return handleResponse<AuthSuccessResponse>(response, 'Registration failed.');
}

export async function loginUser(email: string, password: string, rememberMe: boolean = false): Promise<AuthSuccessResponse> {
  const response = await apiFetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, remember_me: rememberMe }),
  });
  return handleResponse<AuthSuccessResponse>(response, 'Sign in failed.');
}

export async function logoutUser(): Promise<{ message: string }> {
  const response = await apiFetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
  });
  const result = await handleResponse<{ message: string }>(response, 'Sign out failed.');
  memoryCsrfToken = null;
  await fetchCsrfToken(true);
  return result;
}

export async function fetchCurrentUser(): Promise<User | null> {
  try {
    const response = await apiFetch(`${API_BASE}/auth/me`, {
      method: 'GET',
      credentials: 'include',
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export async function updateUserThemePreference(theme: ThemeMode): Promise<User> {
  const response = await apiFetch(`${API_BASE}/auth/theme`, {
    method: 'PUT',
    credentials: 'include',
    headers: withCsrfHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ theme_preference: theme }),
  });
  return handleResponse<User>(response, 'Failed to update theme preference.');
}

// =========================================================================
// TWO-FACTOR AUTHENTICATION APIs (SECUREAUTH v3.0)
// =========================================================================

export async function setupTwoFactor(): Promise<TwoFactorSetupResponse> {
  const response = await apiFetch(`${API_BASE}/auth/2fa/setup`, {
    method: 'POST',
    credentials: 'include',
    headers: withCsrfHeaders({ 'Content-Type': 'application/json' }),
  });
  return handleResponse<TwoFactorSetupResponse>(response, 'Failed to initiate Two-Factor Authentication setup.');
}

export async function verifyTwoFactorSetup(otpCode: string): Promise<TwoFactorVerifySetupResponse> {
  const response = await apiFetch(`${API_BASE}/auth/2fa/verify-setup`, {
    method: 'POST',
    credentials: 'include',
    headers: withCsrfHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ otp_code: otpCode }),
  });
  return handleResponse<TwoFactorVerifySetupResponse>(response, 'Failed to verify Two-Factor Authentication setup.');
}

export async function verifyTwoFactorLogin(payload: {
  otp_code?: string;
  backup_code?: string;
}): Promise<AuthSuccessResponse> {
  const response = await apiFetch(`${API_BASE}/auth/2fa/verify-login`, {
    method: 'POST',
    credentials: 'include',
    headers: withCsrfHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return handleResponse<AuthSuccessResponse>(response, 'Two-factor verification failed.');
}

export async function disableTwoFactor(
  password: string,
  otpCode?: string
): Promise<{ message: string; enabled: boolean }> {
  const response = await apiFetch(`${API_BASE}/auth/2fa/disable`, {
    method: 'POST',
    credentials: 'include',
    headers: withCsrfHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      password,
      ...(otpCode ? { otp_code: otpCode } : {}),
    }),
  });
  return handleResponse<{ message: string; enabled: boolean }>(
    response,
    'Failed to disable Two-Factor Authentication.'
  );
}

export async function regenerateBackupCodes(password: string): Promise<TwoFactorBackupCodesResponse> {
  const response = await apiFetch(`${API_BASE}/auth/2fa/backup-codes/regenerate`, {
    method: 'POST',
    credentials: 'include',
    headers: withCsrfHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ password }),
  });
  return handleResponse<TwoFactorBackupCodesResponse>(response, 'Failed to regenerate recovery codes.');
}

export async function fetchTwoFactorStatus(): Promise<TwoFactorStatusResponse> {
  const response = await apiFetch(`${API_BASE}/auth/2fa/status`, {
    method: 'GET',
    credentials: 'include',
  });
  return handleResponse<TwoFactorStatusResponse>(response, 'Failed to load Two-Factor Authentication status.');
}

// =========================================================================
// CODE ANALYSIS & SCANNERS
// =========================================================================

export async function analyzeCode(
  code: string,
  filename: string = 'submission.py',
  enableRuff: boolean = true,
  enableBandit: boolean = true
): Promise<CodeAnalysisResponse> {
  const response = await apiFetch(`${API_BASE}/analyze`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      code,
      filename,
      enable_ruff: enableRuff,
      enable_bandit: enableBandit,
    }),
  });
  return handleResponse<CodeAnalysisResponse>(response, 'Failed to analyze code.');
}

export async function fetchScanHistory(limit: number = 20): Promise<ScanHistoryItem[]> {
  try {
    const response = await apiFetch(`${API_BASE}/history?limit=${limit}`, {
      credentials: 'include',
    });
    if (!response.ok) return [];
    return response.json();
  } catch {
    return [];
  }
}

export async function fetchMetrics(): Promise<DashboardMetrics | null> {
  try {
    const response = await apiFetch(`${API_BASE}/metrics`, {
      credentials: 'include',
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export async function fetchSettings(): Promise<SettingsInfo | null> {
  try {
    const response = await apiFetch(`${API_BASE}/settings`, {
      credentials: 'include',
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export async function fetchSampleCodes(): Promise<{ vulnerable: string; clean: string }> {
  const response = await apiFetch(`${API_BASE}/samples`, {
    credentials: 'include',
  });
  return handleResponse<{ vulnerable: string; clean: string }>(response, 'Unable to load sample codes.');
}

export async function checkBackendHealth(): Promise<HealthCheckResponse | null> {
  try {
    const response = await apiFetch(`${API_BASE}/health`, {
      credentials: 'include',
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export async function verifyFix(payload: {
  original_rule_id: string;
  original_line?: number | null;
  prior_score?: number;
  prior_finding_count?: number;
  updated_code: string;
  enable_ruff?: boolean;
  enable_bandit?: boolean;
}): Promise<VerifyFixResponse> {
  const response = await apiFetch(`${API_BASE}/verify-fix`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  return handleResponse<VerifyFixResponse>(response, 'Failed to verify fix.');
}

export async function compareScans(baseScanId: number, subsequentScanId: number): Promise<ScanComparisonResponse> {
  const response = await apiFetch(`${API_BASE}/compare-scans`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      base_scan_id: baseScanId,
      subsequent_scan_id: subsequentScanId,
    }),
  });
  return handleResponse<ScanComparisonResponse>(response, 'Unable to compare scans.');
}

export async function explainFinding(
  ruleId: string,
  message: string,
  codeSnippet?: string | null
): Promise<FindingExplanationResponse> {
  const response = await apiFetch(`${API_BASE}/explain-finding`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      rule_id: ruleId,
      message,
      code_snippet: codeSnippet || null,
    }),
  });
  return handleResponse<FindingExplanationResponse>(response, 'Unable to generate explanation.');
}

// =========================================================================
// AI ASSISTANT APIS (LM STUDIO LOCAL API)
// =========================================================================

export async function fetchAIStatus(): Promise<AIStatus> {
  const response = await apiFetch(`${API_BASE}/assistant/status`, {
    credentials: 'include',
  });
  return handleResponse<AIStatus>(response, 'Unable to check AI Assistant status.');
}

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const response = await apiFetch(`${API_BASE}/assistant/conversations`, {
    credentials: 'include',
  });
  return handleResponse<ConversationSummary[]>(response, 'Failed to load conversations.');
}

export async function createConversation(title?: string): Promise<ConversationSummary> {
  const url = title
    ? `${API_BASE}/assistant/conversations?title=${encodeURIComponent(title)}`
    : `${API_BASE}/assistant/conversations`;
  const response = await apiFetch(url, {
    method: 'POST',
    credentials: 'include',
  });
  return handleResponse<ConversationSummary>(response, 'Failed to start conversation.');
}

export async function fetchConversationDetail(conversationId: string): Promise<ConversationDetail> {
  const response = await apiFetch(`${API_BASE}/assistant/conversations/${conversationId}`, {
    credentials: 'include',
  });
  return handleResponse<ConversationDetail>(response, 'Failed to load conversation history.');
}

export async function deleteConversation(conversationId: string): Promise<{ message: string }> {
  const response = await apiFetch(`${API_BASE}/assistant/conversations/${conversationId}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  return handleResponse<{ message: string }>(response, 'Failed to delete conversation.');
}

export async function sendChatMessage(payload: {
  message: string;
  conversation_id?: string;
  finding_context?: FindingContext;
  include_code?: boolean;
}): Promise<ChatMessage> {
  const response = await apiFetch(`${API_BASE}/assistant/chat`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  return handleResponse<ChatMessage>(response, 'AI Assistant request failed.');
}


// =========================================================================
// CODEGUARD TEAMS APIs
// =========================================================================

export async function fetchTeams(): Promise<Team[]> {
  const response = await apiFetch(`${API_BASE}/teams`, {
    credentials: 'include',
  });
  return handleResponse<Team[]>(response, 'Failed to fetch teams.');
}

export async function createTeam(name: string, description: string = ''): Promise<Team> {
  const response = await apiFetch(`${API_BASE}/teams`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description }),
  });
  return handleResponse<Team>(response, 'Failed to create team.');
}

export async function fetchTeamDetail(teamId: number): Promise<Team> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}`, {
    credentials: 'include',
  });
  return handleResponse<Team>(response, 'Failed to fetch team details.');
}

export async function updateTeam(teamId: number, data: { name?: string; description?: string }): Promise<Team> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return handleResponse<Team>(response, 'Failed to update team.');
}

export async function deleteTeam(teamId: number): Promise<void> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError(response.status, 'Failed to delete team.');
  }
}

export async function inviteTeamMember(teamId: number, email: string, roleId: number): Promise<TeamInvitation> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/members/invite`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, role_id: roleId }),
  });
  return handleResponse<TeamInvitation>(response, 'Failed to invite team member.');
}

export async function listTeamInvitations(teamId: number): Promise<TeamInvitation[]> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/invitations`, {
    credentials: 'include',
  });
  return handleResponse<TeamInvitation[]>(response, 'Failed to list invitations.');
}

export async function acceptTeamInvitation(inviteId: string): Promise<{ message: string; team_id: number }> {
  const response = await apiFetch(`${API_BASE}/teams/invitations/${inviteId}/accept`, {
    method: 'POST',
    credentials: 'include',
  });
  return handleResponse<{ message: string; team_id: number }>(response, 'Failed to accept invitation.');
}

export async function updateMemberRole(teamId: number, userId: number, roleId: number): Promise<void> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/members/${userId}/role`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role_id: roleId }),
  });
  await handleResponse(response, 'Failed to update member role.');
}

export async function removeTeamMember(teamId: number, userId: number): Promise<void> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/members/${userId}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError(response.status, 'Failed to remove team member.');
  }
}

export async function fetchTeamRoles(teamId: number): Promise<Role[]> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/roles`, {
    credentials: 'include',
  });
  return handleResponse<Role[]>(response, 'Failed to fetch team roles.');
}

export async function createCustomRole(teamId: number, name: string, description: string, permissions: string[]): Promise<Role> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/roles`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description, permissions }),
  });
  return handleResponse<Role>(response, 'Failed to create custom role.');
}

export async function deleteCustomRole(teamId: number, roleId: number): Promise<void> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/roles/${roleId}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError(response.status, 'Failed to delete custom role.');
  }
}

// Projects
export async function fetchProjects(teamId: number): Promise<Project[]> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/projects`, {
    credentials: 'include',
  });
  return handleResponse<Project[]>(response, 'Failed to fetch team projects.');
}

export async function createProject(teamId: number, name: string, description: string = '', isPublicInTeam: boolean = true): Promise<Project> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/projects`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description, is_public_in_team: isPublicInTeam }),
  });
  return handleResponse<Project>(response, 'Failed to create project.');
}

export async function fetchProject(projectId: number): Promise<Project> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}`, {
    credentials: 'include',
  });
  return handleResponse<Project>(response, 'Failed to fetch project details.');
}

export async function deleteProject(projectId: number): Promise<void> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError(response.status, 'Failed to delete project.');
  }
}

// Files & Storage
export async function fetchProjectFiles(projectId: number): Promise<ProjectFile[]> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/files`, {
    credentials: 'include',
  });
  return handleResponse<ProjectFile[]>(response, 'Failed to fetch project files.');
}

export async function createProjectFile(
  projectId: number,
  path: string,
  content: string = '',
  isDirectory: boolean = false,
  isPrivate: boolean = false,
  commitMessage: string = 'Create file'
): Promise<ProjectFile> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/files`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path,
      content,
      is_directory: isDirectory,
      is_private: isPrivate,
      commit_message: commitMessage,
    }),
  });
  return handleResponse<ProjectFile>(response, 'Failed to create file.');
}

export async function fetchFile(fileId: number): Promise<ProjectFile> {
  const response = await apiFetch(`${API_BASE}/teams/files/${fileId}`, {
    credentials: 'include',
  });
  return handleResponse<ProjectFile>(response, 'Failed to fetch file content.');
}

export async function updateFile(fileId: number, content: string, commitMessage: string = 'Update'): Promise<ProjectFile> {
  const response = await apiFetch(`${API_BASE}/teams/files/${fileId}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, commit_message: commitMessage }),
  });
  return handleResponse<ProjectFile>(response, 'Failed to update file.');
}

export async function deleteFile(fileId: number): Promise<void> {
  const response = await apiFetch(`${API_BASE}/teams/files/${fileId}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError(response.status, 'Failed to delete file.');
  }
}

export async function fetchFileVersions(fileId: number): Promise<FileVersion[]> {
  const response = await apiFetch(`${API_BASE}/teams/files/${fileId}/versions`, {
    credentials: 'include',
  });
  return handleResponse<FileVersion[]>(response, 'Failed to fetch file versions.');
}

export async function rollbackFileVersion(fileId: number, versionId: number): Promise<ProjectFile> {
  const response = await apiFetch(`${API_BASE}/teams/files/${fileId}/rollback/${versionId}`, {
    method: 'POST',
    credentials: 'include',
  });
  return handleResponse<ProjectFile>(response, 'Failed to rollback file version.');
}

export function getFileDownloadUrl(fileId: number): string {
  return `${API_BASE}/teams/files/${fileId}/download`;
}

export async function uploadFileContent(projectId: number, path: string, content: string, isPrivate: boolean = false): Promise<ProjectFile> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/upload`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, content, is_private: isPrivate }),
  });
  return handleResponse<ProjectFile>(response, 'Failed to upload file.');
}

// Resource Permissions
export async function fetchResourcePermissions(projectId: number): Promise<ResourcePermission[]> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/permissions`, {
    credentials: 'include',
  });
  return handleResponse<ResourcePermission[]>(response, 'Failed to fetch resource permissions.');
}

export async function setResourcePermission(
  projectId: number,
  payload: {
    resource_type: 'project' | 'folder' | 'file';
    resource_id: string;
    subject_type: 'role' | 'user';
    subject_id: number;
    action: string;
    effect: 'allow' | 'deny';
  }
): Promise<ResourcePermission> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/permissions`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<ResourcePermission>(response, 'Failed to set permission rule.');
}

export async function deleteResourcePermission(projectId: number, permId: number): Promise<void> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/permissions/${permId}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError(response.status, 'Failed to delete permission rule.');
  }
}

// Branches & Change Requests
export async function fetchBranches(projectId: number): Promise<Branch[]> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/branches`, {
    credentials: 'include',
  });
  return handleResponse<Branch[]>(response, 'Failed to fetch branches.');
}

export async function createBranch(projectId: number, name: string): Promise<Branch> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/branches`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  return handleResponse<Branch>(response, 'Failed to create branch.');
}

export async function fetchBranchFile(branchId: number, fileId: number): Promise<{ content: string }> {
  const response = await apiFetch(`${API_BASE}/teams/branches/${branchId}/files/${fileId}`, {
    credentials: 'include',
  });
  return handleResponse<{ content: string }>(response, 'Failed to fetch branch file.');
}

export async function updateBranchFile(branchId: number, fileId: number, content: string): Promise<void> {
  const response = await apiFetch(`${API_BASE}/teams/branches/${branchId}/files/${fileId}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
  await handleResponse(response, 'Failed to save branch file.');
}

export async function fetchChangeRequests(projectId: number, statusFilter?: string): Promise<ChangeRequest[]> {
  const url = statusFilter
    ? `${API_BASE}/teams/projects/${projectId}/change-requests?status=${statusFilter}`
    : `${API_BASE}/teams/projects/${projectId}/change-requests`;
  const response = await apiFetch(url, { credentials: 'include' });
  return handleResponse<ChangeRequest[]>(response, 'Failed to fetch change requests.');
}

export async function createChangeRequest(
  projectId: number,
  data: { title: string; description?: string; source_branch_id: number; target_branch_id: number }
): Promise<ChangeRequest> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/change-requests`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return handleResponse<ChangeRequest>(response, 'Failed to create change request.');
}

export async function fetchChangeRequestDetail(crId: number): Promise<ChangeRequest> {
  const response = await apiFetch(`${API_BASE}/teams/change-requests/${crId}`, {
    credentials: 'include',
  });
  return handleResponse<ChangeRequest>(response, 'Failed to fetch change request.');
}

export async function fetchChangeRequestDiff(crId: number): Promise<{
  change_request_id: number;
  diffs: Array<{
    file_id: number;
    path: string;
    target_content: string;
    source_content: string;
    diff_text: string;
  }>;
}> {
  const response = await apiFetch(`${API_BASE}/teams/change-requests/${crId}/diff`, {
    credentials: 'include',
  });
  return handleResponse(response, 'Failed to fetch diff.');
}

export async function submitReview(
  crId: number,
  status: 'approved' | 'rejected' | 'changes_requested',
  comment?: string,
  line?: number,
  filePath?: string
): Promise<ChangeRequest> {
  const response = await apiFetch(`${API_BASE}/teams/change-requests/${crId}/reviews`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, comment, line, file_path: filePath }),
  });
  return handleResponse<ChangeRequest>(response, 'Failed to submit review.');
}

export async function mergeChangeRequest(crId: number): Promise<{ message: string }> {
  const response = await apiFetch(`${API_BASE}/teams/change-requests/${crId}/merge`, {
    method: 'POST',
    credentials: 'include',
  });
  return handleResponse<{ message: string }>(response, 'Failed to merge change request.');
}

// Scanning & AI
export async function scanProjectFile(projectId: number, fileId: number): Promise<any> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/scan?file_id=${fileId}`, {
    method: 'POST',
    credentials: 'include',
  });
  return handleResponse(response, 'Failed to scan project file.');
}

export async function teamAssistantQuery(projectId: number, fileId: number | null, prompt: string): Promise<{ response: string; filtered_context: boolean }> {
  const response = await apiFetch(`${API_BASE}/teams/assistant/query`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_id: projectId, file_id: fileId, prompt }),
  });
  return handleResponse(response, 'AI Assistant query failed.');
}

// Audit Logs
export async function fetchTeamAuditLogs(teamId: number, limit: number = 50): Promise<AuditLogItem[]> {
  const response = await apiFetch(`${API_BASE}/teams/${teamId}/audit-logs?limit=${limit}`, {
    credentials: 'include',
  });
  return handleResponse<AuditLogItem[]>(response, 'Failed to fetch team audit logs.');
}

export async function fetchProjectAuditLogs(projectId: number, limit: number = 50): Promise<AuditLogItem[]> {
  const response = await apiFetch(`${API_BASE}/teams/projects/${projectId}/audit-logs?limit=${limit}`, {
    credentials: 'include',
  });
  return handleResponse<AuditLogItem[]>(response, 'Failed to fetch project audit logs.');
}
