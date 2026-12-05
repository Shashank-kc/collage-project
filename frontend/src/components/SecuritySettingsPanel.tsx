import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  KeyRound,
  RefreshCw,
  Copy,
  Check,
  Download,
  AlertTriangle,
  CheckCircle2,
  Activity,
  LogIn,
  ShieldOff,
} from 'lucide-react';
import {
  fetchTwoFactorStatus,
  disableTwoFactor,
  regenerateBackupCodes,
  ApiError,
} from '../services/api';
import { TwoFactorSetupPanel } from './TwoFactorSetupPanel';
import type { TwoFactorStatusResponse, User } from '../types';

interface SecuritySettingsPanelProps {
  currentUser: User | null;
  onUserUpdated: (user: User) => void;
  onRequireAuth: () => void;
}

const ACTION_LABELS: Record<string, string> = {
  user_registered: 'Account Registered',
  login_succeeded: 'Password Sign-In Completed',
  login_failed: 'Failed Password Sign-In',
  admin_2fa_enrollment_required: 'Admin Mandatory 2FA Enrollment Prompted',
  '2fa_challenge_issued': '2FA Login Challenge Issued',
  '2fa_setup_initiated': '2FA Setup Initiated',
  '2fa_enabled': 'Two-Factor Authentication Enabled',
  '2fa_login_verified': '2FA Login Verified (TOTP)',
  '2fa_backup_code_used': 'Recovery Backup Code Used',
  '2fa_verification_failed': 'Failed 2FA Verification Attempt',
  '2fa_lockout_triggered': '2FA Temporary Lockout Triggered',
  '2fa_backup_codes_regenerated': 'Recovery Backup Codes Regenerated',
  '2fa_disabled': 'Two-Factor Authentication Disabled',
  '2fa_disable_blocked_admin': 'Blocked Attempt to Disable Admin 2FA',
  '2fa_disable_failed_password': 'Failed Password Check on 2FA Disable',
  '2fa_backup_regenerate_failed_password': 'Failed Password Check on Code Regeneration',
  admin_created_cli: 'Admin Account Provisioned (CLI)',
  user_promoted_admin_cli: 'Promoted to Administrator (CLI)',
  admin_2fa_emergency_reset_cli: 'Admin 2FA Emergency Recovery Reset (CLI)',
};

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export const SecuritySettingsPanel: React.FC<SecuritySettingsPanelProps> = ({
  currentUser,
  onUserUpdated,
  onRequireAuth,
}) => {
  const [statusData, setStatusData] = useState<TwoFactorStatusResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [showSetup, setShowSetup] = useState<boolean>(false);

  // Disable / Regenerate flows
  const [showDisableForm, setShowDisableForm] = useState<boolean>(false);
  const [disablePassword, setDisablePassword] = useState<string>('');
  const [showRegenerateForm, setShowRegenerateForm] = useState<boolean>(false);
  const [regenPassword, setRegenPassword] = useState<string>('');
  const [newBackupCodes, setNewBackupCodes] = useState<string[] | null>(null);
  const [copiedCodes, setCopiedCodes] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!currentUser) {
      setStatusData(null);
      return;
    }
    setLoading(true);
    try {
      const data = await fetchTwoFactorStatus();
      setStatusData(data);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status !== 401) {
        setErrorMessage(err.message);
      }
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleDisable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disablePassword) {
      setErrorMessage('Enter your current password to disable Two-Factor Authentication.');
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await disableTwoFactor(disablePassword);
      setSuccessMessage(res.message);
      setDisablePassword('');
      setShowDisableForm(false);
      setNewBackupCodes(null);
      if (currentUser) {
        onUserUpdated({
          ...currentUser,
          two_factor_enabled: false,
          two_factor_confirmed_at: null,
        });
      }
      await loadStatus();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to disable 2FA.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regenPassword) {
      setErrorMessage('Confirm your current password to regenerate recovery codes.');
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await regenerateBackupCodes(regenPassword);
      setNewBackupCodes(res.backup_codes);
      setRegenPassword('');
      setShowRegenerateForm(false);
      setSuccessMessage(res.message);
      await loadStatus();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to regenerate recovery codes.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyCodes = async () => {
    if (!newBackupCodes) return;
    try {
      await navigator.clipboard.writeText(newBackupCodes.join('\n'));
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    } catch {
      setErrorMessage('Failed to copy recovery codes.');
    }
  };

  const handleDownloadCodes = () => {
    if (!newBackupCodes) return;
    const content = [
      'CodeGuard AI v3.0 — Regenerated Recovery Codes',
      `Account: ${currentUser?.email || 'User'}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      ...newBackupCodes.map((c, idx) => `${String(idx + 1).padStart(2, '0')}. ${c}`),
      '',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'codeguard-recovery-codes.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (!currentUser) {
    return (
      <div className="settings-card" style={{ gridColumn: 'span 2' }}>
        <div className="security-card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={18} style={{ color: 'var(--color-primary)' }} />
            <h2 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
              Security Settings &amp; Two-Factor Authentication
            </h2>
          </div>
          <span className="badge">Guest Session</span>
        </div>
        <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.6 }}>
          Sign in to configure Two-Factor Authentication (TOTP), manage single-use recovery codes, and inspect your account security activity log.
        </p>
        <div style={{ marginTop: '8px' }}>
          <button type="button" className="btn-primary" onClick={onRequireAuth}>
            <LogIn size={15} />
            <span>Sign In to Manage Security</span>
          </button>
        </div>
      </div>
    );
  }

  const isEnabled = statusData?.enabled ?? Boolean(currentUser.two_factor_enabled);
  const isMandatory = statusData?.mandatory ?? currentUser.role === 'admin';
  const canDisable = statusData?.can_disable ?? currentUser.role !== 'admin';

  return (
    <div className="settings-card security-settings-card" style={{ gridColumn: 'span 2' }}>
      {/* Header Row */}
      <div className="security-card-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <ShieldCheck size={18} style={{ color: isEnabled ? 'var(--color-success)' : 'var(--color-primary)' }} />
          <h2 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
            Security Settings &amp; Two-Factor Authentication
          </h2>
          <span className={`badge ${isEnabled ? 'badge-success' : 'badge-warning'}`}>
            {isEnabled ? '2FA Enabled' : '2FA Disabled'}
          </span>
          <span className={`badge ${isMandatory ? 'badge-primary' : ''}`}>
            {isMandatory ? 'Administrator Policy: Mandatory' : 'Standard Policy: Optional'}
          </span>
        </div>

        <button
          type="button"
          className="btn-ghost-sm"
          onClick={loadStatus}
          disabled={loading}
          title="Refresh security status"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Feedback Banners */}
      {errorMessage && (
        <div className="alert-banner alert-error" role="alert">
          <AlertTriangle size={18} className="alert-icon" />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div className="alert-banner alert-success" role="status">
          <CheckCircle2 size={18} className="alert-icon" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Status & Controls Grid */}
      <div className="security-sections-grid">
        {/* Left: 2FA Enrollment & Policy Controls */}
        <div className="security-subpanel">
          <div className="security-subpanel-title">
            <Lock size={15} style={{ color: 'var(--color-primary)' }} />
            <span>Authenticator Status &amp; Policy</span>
          </div>

          <div className="settings-row">
            <div className="settings-label-group">
              <span className="settings-label">Account Role</span>
              <span className="settings-desc">
                {isMandatory
                  ? 'Administrators require mandatory 2FA and cannot disable it in settings.'
                  : 'Standard users may enable or disable TOTP 2FA at any time.'}
              </span>
            </div>
            <span className={`badge ${isMandatory ? 'badge-primary' : ''}`}>
              {isMandatory ? 'Administrator' : 'Standard User'}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-label-group">
              <span className="settings-label">TOTP Authenticator (Google / Microsoft)</span>
              <span className="settings-desc">
                {isEnabled
                  ? statusData?.confirmed_at
                    ? `Active since ${formatTimestamp(statusData.confirmed_at)}`
                    : 'Active and protecting account sign-in'
                  : 'Not enrolled — add an authenticator app for stronger account protection.'}
              </span>
            </div>
            <span className={`badge ${isEnabled ? 'badge-success' : 'badge-warning'}`}>
              {isEnabled ? 'Active' : 'Inactive'}
            </span>
          </div>

          {/* Enable Control */}
          {!isEnabled && !showSetup && (
            <div style={{ marginTop: '8px' }}>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setErrorMessage(null);
                  setSuccessMessage(null);
                  setShowSetup(true);
                }}
              >
                <ShieldCheck size={15} />
                <span>Enable Two-Factor Authentication</span>
              </button>
            </div>
          )}

          {/* Inline 2FA Setup Wizard */}
          {!isEnabled && showSetup && (
            <div className="security-inline-box">
              <TwoFactorSetupPanel
                isMandatoryAdmin={false}
                onComplete={async (updatedUser) => {
                  setShowSetup(false);
                  onUserUpdated(updatedUser);
                  setSuccessMessage('Two-Factor Authentication enabled successfully.');
                  await loadStatus();
                }}
                onCancel={() => setShowSetup(false)}
              />
            </div>
          )}

          {/* Mandatory Admin Lock Notice */}
          {isEnabled && !canDisable && (
            <div className="twofa-policy-banner" style={{ marginTop: '6px' }}>
              <ShieldAlert size={16} style={{ color: 'var(--color-primary)', flexShrink: 0 }} />
              <span>
                Mandatory 2FA cannot be disabled for Administrator accounts. If your authenticator device is lost, use a recovery code or run server-side CLI recovery (`python -m scripts.manage_admin reset-2fa`).
              </span>
            </div>
          )}

          {/* Optional Disable Control for Normal Users */}
          {isEnabled && canDisable && (
            <div style={{ marginTop: '8px' }}>
              {!showDisableForm ? (
                <button
                  type="button"
                  className="btn-ghost-sm security-danger-btn"
                  onClick={() => {
                    setShowDisableForm(true);
                    setErrorMessage(null);
                  }}
                >
                  <ShieldOff size={14} />
                  <span>Disable Two-Factor Authentication</span>
                </button>
              ) : (
                <form onSubmit={handleDisable2FA} className="security-inline-form">
                  <div className="form-group">
                    <label htmlFor="disable-2fa-pwd" className="form-label">
                      Confirm Current Password to Disable 2FA
                    </label>
                    <input
                      id="disable-2fa-pwd"
                      type="password"
                      className="form-input"
                      placeholder="Enter current password"
                      value={disablePassword}
                      onChange={(e) => setDisablePassword(e.target.value)}
                      disabled={submitting}
                      required
                    />
                  </div>
                  <div className="twofa-btn-row">
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      onClick={() => {
                        setShowDisableForm(false);
                        setDisablePassword('');
                      }}
                      disabled={submitting}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="btn-ghost-sm security-danger-btn"
                      disabled={submitting}
                    >
                      {submitting ? 'Disabling...' : 'Confirm Disable 2FA'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Right: Recovery Information & Backup Code Regeneration */}
        <div className="security-subpanel">
          <div className="security-subpanel-title">
            <KeyRound size={15} style={{ color: 'var(--color-warning)' }} />
            <span>Recovery &amp; Backup Codes</span>
          </div>

          <div className="settings-row">
            <div className="settings-label-group">
              <span className="settings-label">Unused Recovery Codes</span>
              <span className="settings-desc">
                Single-use Argon2id-hashed backup codes for device loss recovery.
              </span>
            </div>
            <span
              className={`badge ${
                !isEnabled
                  ? ''
                  : (statusData?.backup_codes_remaining ?? 0) <= 3
                  ? 'badge-warning'
                  : 'badge-success'
              }`}
            >
              {isEnabled ? `${statusData?.backup_codes_remaining ?? 0} remaining` : 'N/A'}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-label-group">
              <span className="settings-label">Recovery Procedure</span>
              <span className="settings-desc">
                {isMandatory
                  ? 'Use a single-use backup code at login, or contact an operator with server CLI access (`manage_admin.py reset-2fa`) to force re-enrollment.'
                  : 'Keep at least one unused recovery code offline. Regenerating codes immediately invalidates all previous unused codes.'}
              </span>
            </div>
          </div>

          {isEnabled && (
            <div style={{ marginTop: '8px' }}>
              {!showRegenerateForm ? (
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => {
                    setShowRegenerateForm(true);
                    setErrorMessage(null);
                    setSuccessMessage(null);
                  }}
                >
                  <RefreshCw size={14} />
                  <span>Regenerate Recovery Codes</span>
                </button>
              ) : (
                <form onSubmit={handleRegenerateCodes} className="security-inline-form">
                  <div className="form-group">
                    <label htmlFor="regen-codes-pwd" className="form-label">
                      Confirm Password to Replace Existing Recovery Codes
                    </label>
                    <input
                      id="regen-codes-pwd"
                      type="password"
                      className="form-input"
                      placeholder="Enter current password"
                      value={regenPassword}
                      onChange={(e) => setRegenPassword(e.target.value)}
                      disabled={submitting}
                      required
                    />
                  </div>
                  <div className="twofa-btn-row">
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      onClick={() => {
                        setShowRegenerateForm(false);
                        setRegenPassword('');
                      }}
                      disabled={submitting}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn-primary" disabled={submitting}>
                      {submitting ? 'Generating...' : 'Generate New Codes'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {newBackupCodes && (
            <div className="twofa-recovery-box" style={{ marginTop: '10px' }}>
              <div className="twofa-recovery-header">
                <KeyRound size={15} style={{ color: 'var(--color-warning)' }} />
                <span>New Single-Use Recovery Codes (Save Now)</span>
              </div>
              <div className="twofa-codes-grid">
                {newBackupCodes.map((code) => (
                  <div key={code} className="twofa-code-pill">
                    {code}
                  </div>
                ))}
              </div>
              <div className="twofa-recovery-actions">
                <button type="button" className="btn-ghost-sm" onClick={handleCopyCodes}>
                  {copiedCodes ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedCodes ? 'Copied' : 'Copy All'}</span>
                </button>
                <button type="button" className="btn-ghost-sm" onClick={handleDownloadCodes}>
                  <Download size={13} />
                  <span>Download .txt</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Security Activity Log */}
      <div className="security-activity-section">
        <div className="security-subpanel-title" style={{ marginBottom: '10px' }}>
          <Activity size={15} style={{ color: 'var(--color-primary)' }} />
          <span>Recent Security Activity</span>
        </div>

        {loading && !statusData ? (
          <div className="twofa-loading-box">
            <div className="spinner" />
            <span>Loading security activity...</span>
          </div>
        ) : statusData?.recent_activity && statusData.recent_activity.length > 0 ? (
          <div className="data-table-container">
            <table className="data-table security-activity-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Source IP</th>
                  <th>Details</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {statusData.recent_activity.map((item) => {
                  const isWarning =
                    item.action.includes('failed') ||
                    item.action.includes('lockout') ||
                    item.action.includes('blocked');
                  return (
                    <tr key={item.id}>
                      <td>
                        <span className={`badge ${isWarning ? 'badge-danger' : 'badge-primary'}`}>
                          {ACTION_LABELS[item.action] || item.action}
                        </span>
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
                        {item.ip_address || 'local'}
                      </td>
                      <td style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        {Object.keys(item.details || {}).length > 0
                          ? Object.entries(item.details)
                              .map(([k, v]) => `${k}: ${String(v)}`)
                              .join(' · ')
                          : '—'}
                      </td>
                      <td style={{ fontSize: '0.75rem', color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>
                        {formatTimestamp(item.timestamp)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
            No authentication or 2FA security events recorded yet.
          </p>
        )}
      </div>
    </div>
  );
};
