export type FindingSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export type FindingCategory = 'security' | 'quality' | 'style' | 'syntax';

export type VerificationStatus = 'RESOLVED' | 'STILL_DETECTED' | 'NEW_FINDING' | 'INCONCLUSIVE';

export interface Finding {
  id: string;
  tool: 'ruff' | 'bandit';
  category: FindingCategory;
  rule_id: string;
  message: string;
  severity: FindingSeverity;
  line?: number | null;
  column?: number | null;
  end_line?: number | null;
  end_column?: number | null;
  code_snippet?: string | null;
  what_detected?: string | null;
  why_it_matters?: string | null;
  where_is_it?: string | null;
  how_to_improve?: string | null;
  safer_example?: string | null;
  verification_guide?: string | null;
  recommendation?: string | null;
  documentation_url?: string | null;
}

export interface ScannerTelemetry {
  name: string;
  status: 'completed' | 'failed' | 'timed_out' | 'disabled';
  duration_ms: number;
  findings_count: number;
  error_message?: string | null;
}

export interface AnalysisSummary {
  total_findings: number;
  security_findings: number;
  quality_findings: number;
  critical_count: number;
  high_count: number;
  medium_count: number;
  low_count: number;
  info_count: number;
  health_score: number;
  health_grade: 'A' | 'B' | 'C' | 'D' | 'F';
}

export interface CodeAnalysisResponse {
  scan_id?: number | null;
  timestamp: string;
  execution_time_ms: number;
  lines_analyzed: number;
  scanners: ScannerTelemetry[];
  summary: AnalysisSummary;
  findings: Finding[];
  disclaimer: string;
}

export interface ScanHistoryItem {
  id: number;
  timestamp: string;
  status: string;
  total_findings: number;
  security_findings: number;
  quality_findings: number;
  health_score: number;
  health_grade: string;
  execution_time_ms: number;
  code_preview: string;
}

export interface DashboardMetrics {
  total_scans: number;
  completed_scans: number;
  failed_scans: number;
  average_health_score: number;
  total_security_issues: number;
  total_quality_issues: number;
  grade_distribution: Record<string, number>;
  recent_scans: ScanHistoryItem[];
}

export interface SettingsInfo {
  ruff_available: boolean;
  bandit_available: boolean;
  ruff_path: string;
  bandit_path: string;
  max_code_size_kb: number;
  timeout_seconds: number;
  rate_limit_requests: number;
  rate_limit_window_seconds: number;
  cors_origins: string[];
  privacy_policy: string;
}

export interface HealthCheckResponse {
  status: string;
  service: string;
  tools: {
    ruff: { configured_path: string; available: boolean };
    bandit: { configured_path: string; available: boolean };
  };
}

export interface VerifyFixRequest {
  original_rule_id: string;
  original_line?: number | null;
  prior_score?: number;
  prior_finding_count?: number;
  updated_code: string;
  enable_ruff?: boolean;
  enable_bandit?: boolean;
}

export interface VerifyFixResponse {
  status: VerificationStatus;
  rule_id: string;
  message: string;
  health_score_delta: number;
  prior_score: number;
  new_score: number;
  prior_finding_count: number;
  new_finding_count: number;
  subsequent_analysis: CodeAnalysisResponse;
  disclaimer: string;
}

export interface ScanComparisonRequest {
  base_scan_id: number;
  subsequent_scan_id: number;
}

export interface ScanComparisonResponse {
  base_scan_id?: number | null;
  subsequent_scan_id?: number | null;
  resolved_count: number;
  remaining_count: number;
  new_count: number;
  score_delta: number;
  disclaimer: string;
}

export interface FindingExplanationResponse {
  rule_id: string;
  explanation: string;
  is_ai_generated: boolean;
  disclaimer: string;
}

export type ThemeMode = 'light' | 'dark' | 'system';

export interface User {
  id: number;
  email: string;
  full_name: string;
  created_at: string;
  theme_preference?: ThemeMode;
  role?: 'user' | 'admin';
  two_factor_enabled?: boolean;
  two_factor_confirmed_at?: string | null;
}

export interface AuthSuccessResponse {
  user?: User | null;
  message: string;
  status?: 'authenticated' | '2fa_required' | '2fa_setup_required';
  requires_2fa?: boolean;
  requires_2fa_setup?: boolean;
  role?: 'user' | 'admin';
  expires_in_seconds?: number | null;
}

export interface TwoFactorSetupResponse {
  qr_code_data_url: string;
  manual_entry_key: string;
  issuer: string;
  account_name: string;
  message: string;
}

export interface TwoFactorVerifySetupResponse {
  user: User;
  backup_codes: string[];
  message: string;
}

export interface TwoFactorBackupCodesResponse {
  backup_codes: string[];
  remaining_count: number;
  message: string;
}

export interface SecurityActivityItem {
  id: number;
  action: string;
  ip_address?: string | null;
  details: Record<string, unknown>;
  timestamp: string;
}

export interface TwoFactorStatusResponse {
  enabled: boolean;
  mandatory: boolean;
  can_disable: boolean;
  role: 'user' | 'admin' | string;
  confirmed_at?: string | null;
  backup_codes_remaining: number;
  locked_until?: string | null;
  failed_attempts: number;
  recent_activity: SecurityActivityItem[];
}

export interface FindingContext {
  rule_id: string;
  tool: string;
  severity: FindingSeverity;
  message: string;
  line?: number | null;
  code_snippet?: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  sender: 'user' | 'assistant';
  content: string;
  created_at: string;
  finding_context?: FindingContext | null;
  is_ai?: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ConversationDetail {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
}

export interface AIStatus {
  available: boolean;
  model: string;
  message: string;
  provider?: 'lm_studio';
  base_url?: string;
}


// ---------------------------------------------------------------------------
// CODEGUARD TEAMS TYPES
// ---------------------------------------------------------------------------
export type PermissionAction =
  | 'view'
  | 'edit'
  | 'create'
  | 'delete'
  | 'upload'
  | 'download'
  | 'scan'
  | 'view_findings'
  | 'apply_fixes'
  | 'approve_changes'
  | 'export'
  | 'manage_members'
  | 'manage_permissions';

export interface TeamMember {
  id: number;
  team_id: number;
  user_id: number;
  email: string;
  full_name: string;
  role_id: number;
  role_name: string;
  joined_at: string;
  status: string;
}

export interface Role {
  id: number;
  team_id?: number | null;
  name: string;
  description: string;
  is_system: boolean;
  permissions: PermissionAction[];
  created_at: string;
}

export interface Team {
  id: number;
  name: string;
  slug: string;
  description: string;
  created_by: number;
  created_at: string;
  updated_at: string;
  member_count: number;
  project_count: number;
  current_user_role?: string | null;
  members?: TeamMember[];
  roles?: Role[];
}

export interface TeamInvitation {
  id: string;
  team_id: number;
  team_name: string;
  email: string;
  role_id: number;
  role_name: string;
  invited_by: number;
  inviter_name: string;
  status: string;
  created_at: string;
  expires_at: string;
}

export interface Project {
  id: number;
  team_id: number;
  name: string;
  description: string;
  is_public_in_team: boolean;
  created_by: number;
  created_at: string;
  updated_at: string;
  file_count: number;
}

export interface ResourcePermission {
  id: number;
  team_id: number;
  project_id: number;
  resource_type: 'project' | 'folder' | 'file';
  resource_id: string;
  subject_type: 'role' | 'user';
  subject_id: number;
  subject_label?: string | null;
  action: PermissionAction;
  effect: 'allow' | 'deny';
  created_by: number;
  created_at: string;
}

export interface ProjectFile {
  id: number;
  project_id: number;
  path: string;
  name: string;
  is_directory: boolean;
  is_private: boolean;
  size_bytes: number;
  current_version_id?: number | null;
  created_by: number;
  created_at: string;
  updated_at: string;
  content?: string | null;
}

export interface FileVersion {
  id: number;
  file_id: number;
  version_number: number;
  content: string;
  author_id: number;
  author_name?: string | null;
  commit_message: string;
  size_bytes: number;
  created_at: string;
}

export interface Branch {
  id: number;
  project_id: number;
  name: string;
  user_id: number;
  creator_name?: string | null;
  is_default: boolean;
  created_at: string;
}

export interface Review {
  id: number;
  change_request_id: number;
  reviewer_id: number;
  reviewer_name: string;
  status: 'pending' | 'approved' | 'rejected' | 'changes_requested';
  comments: Array<{
    line?: number | null;
    file_path?: string | null;
    comment: string;
    author_id: number;
    author_name: string;
  }>;
  created_at: string;
}

export interface ChangeRequest {
  id: number;
  project_id: number;
  title: string;
  description: string;
  source_branch_id: number;
  source_branch_name: string;
  target_branch_id: number;
  target_branch_name: string;
  author_id: number;
  author_name: string;
  status: 'open' | 'approved' | 'rejected' | 'merged' | 'closed';
  created_at: string;
  updated_at: string;
  reviews: Review[];
}

export interface AuditLogItem {
  id: number;
  team_id?: number | null;
  project_id?: number | null;
  user_id?: number | null;
  user_email: string;
  action: string;
  resource_type: string;
  resource_id: string;
  ip_address?: string | null;
  details: Record<string, any>;
  timestamp: string;
}

export interface CollabUser {
  session_id: string;
  user_id: number;
  user_name: string;
  email: string;
  read_only: boolean;
  color?: string;
}
