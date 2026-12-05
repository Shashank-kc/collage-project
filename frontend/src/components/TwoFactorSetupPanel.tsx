import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  QrCode,
  KeyRound,
  Copy,
  Check,
  Download,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { motion } from 'motion/react';
import { setupTwoFactor, verifyTwoFactorSetup, ApiError } from '../services/api';
import type { TwoFactorSetupResponse, User } from '../types';

interface TwoFactorSetupPanelProps {
  isMandatoryAdmin?: boolean;
  onComplete: (user: User) => void;
  onCancel?: () => void;
}

export const TwoFactorSetupPanel: React.FC<TwoFactorSetupPanelProps> = ({
  isMandatoryAdmin = false,
  onComplete,
  onCancel,
}) => {
  const [setupData, setSetupData] = useState<TwoFactorSetupResponse | null>(null);
  const [loadingSetup, setLoadingSetup] = useState<boolean>(true);
  const [otpCode, setOtpCode] = useState<string>('');
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<boolean>(false);

  // Recovery step state (shown once after verification succeeds)
  const [verifiedUser, setVerifiedUser] = useState<User | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [copiedCodes, setCopiedCodes] = useState<boolean>(false);
  const [savedConfirmed, setSavedConfirmed] = useState<boolean>(false);

  const loadSetup = useCallback(async () => {
    setLoadingSetup(true);
    setErrorMessage(null);
    try {
      const data = await setupTwoFactor();
      setSetupData(data);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Unable to initialize Two-Factor Authentication setup.');
      }
    } finally {
      setLoadingSetup(false);
    }
  }, []);

  useEffect(() => {
    loadSetup();
  }, [loadSetup]);

  const handleCopyManualKey = async () => {
    if (!setupData?.manual_entry_key) return;
    try {
      await navigator.clipboard.writeText(setupData.manual_entry_key);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      setErrorMessage('Unable to copy key to clipboard. Please copy it manually.');
    }
  };

  const handleCopyBackupCodes = async () => {
    if (!backupCodes) return;
    try {
      await navigator.clipboard.writeText(backupCodes.join('\n'));
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    } catch {
      setErrorMessage('Unable to copy recovery codes to clipboard.');
    }
  };

  const handleDownloadBackupCodes = () => {
    if (!backupCodes) return;
    const content = [
      'CodeGuard AI v3.0 — Two-Factor Authentication Recovery Codes',
      `Account: ${verifiedUser?.email || setupData?.account_name || 'User'}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'Each recovery code can be used ONCE if you lose access to your authenticator app.',
      'Store this file in a secure password manager or offline vault.',
      '',
      ...backupCodes.map((c, idx) => `${String(idx + 1).padStart(2, '0')}. ${c}`),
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
    setSavedConfirmed(true);
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = otpCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setErrorMessage('Enter the 6-digit verification code from your authenticator app.');
      return;
    }

    setIsVerifying(true);
    setErrorMessage(null);
    try {
      const res = await verifyTwoFactorSetup(cleaned);
      setVerifiedUser(res.user);
      setBackupCodes(res.backup_codes);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Verification failed. Please check the 6-digit code and try again.');
      }
    } finally {
      setIsVerifying(false);
    }
  };

  // Step 2: Recovery codes display after successful activation
  if (backupCodes && verifiedUser) {
    return (
      <motion.div
        className="twofa-setup-panel"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
      >
        <div className="alert-banner alert-success" role="status">
          <CheckCircle2 size={18} className="alert-icon" />
          <span>Two-Factor Authentication is now active on {verifiedUser.email}.</span>
        </div>

        <div className="twofa-recovery-box">
          <div className="twofa-recovery-header">
            <KeyRound size={16} style={{ color: 'var(--color-warning)' }} />
            <span>Save Your One-Time Recovery Codes</span>
          </div>
          <p className="twofa-helper-text">
            Each code works <strong>once</strong> if you lose access to Google or Microsoft Authenticator. These codes will not be shown again.
          </p>

          <div className="twofa-codes-grid" role="list" aria-label="Recovery codes">
            {backupCodes.map((code) => (
              <div key={code} className="twofa-code-pill" role="listitem">
                {code}
              </div>
            ))}
          </div>

          <div className="twofa-recovery-actions">
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={handleCopyBackupCodes}
            >
              {copiedCodes ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedCodes ? 'Copied' : 'Copy All'}</span>
            </button>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={handleDownloadBackupCodes}
            >
              <Download size={14} />
              <span>Download .txt</span>
            </button>
          </div>
        </div>

        <label className="checkbox-label" style={{ marginTop: '4px' }}>
          <input
            type="checkbox"
            className="custom-checkbox"
            checked={savedConfirmed}
            onChange={(e) => setSavedConfirmed(e.target.checked)}
          />
          <span>I have safely stored these recovery codes</span>
        </label>

        <button
          type="button"
          className="btn-primary auth-submit-btn"
          disabled={!savedConfirmed}
          onClick={() => onComplete(verifiedUser)}
        >
          <span>{isMandatoryAdmin ? 'Continue to Dashboard' : 'Finish Setup'}</span>
          <ArrowRight size={16} />
        </button>
      </motion.div>
    );
  }

  // Step 1: QR code + manual key + 6-digit OTP verification
  return (
    <motion.div
      className="twofa-setup-panel"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
    >
      {isMandatoryAdmin && (
        <div className="twofa-policy-banner">
          <ShieldCheck size={16} style={{ color: 'var(--color-primary)', flexShrink: 0 }} />
          <span>
            <strong>Mandatory Admin Security Policy:</strong> Enroll Google or Microsoft Authenticator to unlock dashboard access.
          </span>
        </div>
      )}

      {errorMessage && (
        <div className="alert-banner alert-error" role="alert">
          <AlertTriangle size={18} className="alert-icon" />
          <span>{errorMessage}</span>
        </div>
      )}

      {loadingSetup ? (
        <div className="twofa-loading-box">
          <div className="spinner" />
          <span>Generating encrypted TOTP secret and QR code...</span>
        </div>
      ) : setupData ? (
        <>
          <div className="twofa-qr-section">
            <div className="twofa-qr-frame">
              <img
                src={setupData.qr_code_data_url}
                alt="Two-Factor Authentication QR Code"
                className="twofa-qr-image"
              />
            </div>

            <div className="twofa-instructions">
              <div className="twofa-step-label">
                <QrCode size={14} />
                <span>1. Scan QR Code</span>
              </div>
              <p className="twofa-helper-text">
                Open <strong>Google Authenticator</strong> or <strong>Microsoft Authenticator</strong> and scan this QR code for <strong>{setupData.issuer}</strong>.
              </p>

              <div className="twofa-manual-key-wrap">
                <div className="twofa-manual-label">Manual Setup Key</div>
                <div className="twofa-manual-row">
                  <code className="twofa-manual-code">{setupData.manual_entry_key}</code>
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onClick={handleCopyManualKey}
                    title="Copy manual setup key"
                    aria-label="Copy manual setup key"
                  >
                    {copiedKey ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedKey ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <form onSubmit={handleVerifySubmit} className="auth-form" noValidate>
            <div className="form-group">
              <label htmlFor="twofa-setup-otp" className="form-label">
                2. Enter 6-Digit Verification Code
              </label>
              <input
                id="twofa-setup-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className="form-input twofa-otp-input"
                placeholder="000000"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                disabled={isVerifying}
                autoFocus
                required
              />
            </div>

            <div className="twofa-btn-row">
              {onCancel && (
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={onCancel}
                  disabled={isVerifying}
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={loadSetup}
                disabled={isVerifying}
                title="Generate a fresh QR code"
              >
                <RefreshCw size={13} />
                <span>New Key</span>
              </button>
              <button
                type="submit"
                className="btn-primary auth-submit-btn"
                disabled={isVerifying || otpCode.length !== 6}
                style={{ flex: 1 }}
              >
                {isVerifying ? (
                  <>
                    <div className="spinner auth-spinner" />
                    <span>Activating 2FA...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck size={16} />
                    <span>Verify &amp; Activate</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </>
      ) : (
        <div className="twofa-btn-row">
          <button type="button" className="btn-primary auth-submit-btn" onClick={loadSetup}>
            Retry Setup
          </button>
        </div>
      )}
    </motion.div>
  );
};
