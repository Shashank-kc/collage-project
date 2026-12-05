import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Eye,
  EyeOff,
  Lock,
  Mail,
  User as UserIcon,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  Smartphone,
} from 'lucide-react';
import {
  loginUser,
  registerUser,
  verifyTwoFactorLogin,
  logoutUser,
  ensureCsrfToken,
  ApiError,
} from '../services/api';
import { TwoFactorSetupPanel } from './TwoFactorSetupPanel';
import type { User } from '../types';

interface AuthViewProps {
  onAuthSuccess: (user: User) => void;
  onCancel?: () => void;
  initialMode?: 'login' | 'register';
}

type AuthStep = 'login' | 'register' | '2fa-verify' | '2fa-setup';

export const AuthView: React.FC<AuthViewProps> = ({
  onAuthSuccess,
  onCancel,
  initialMode = 'login',
}) => {
  const [step, setStep] = useState<AuthStep>(initialMode);

  // Form fields
  const [fullName, setFullName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [rememberMe, setRememberMe] = useState<boolean>(false);

  // 2FA challenge fields
  const [otpCode, setOtpCode] = useState<string>('');
  const [backupCode, setBackupCode] = useState<string>('');
  const [useBackupCode, setUseBackupCode] = useState<boolean>(false);
  const [challengeRole, setChallengeRole] = useState<'user' | 'admin'>('user');
  const [sessionExpiresIn, setSessionExpiresIn] = useState<number>(300);

  // Visibility toggles
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState<boolean>(false);

  // State
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    ensureCsrfToken().catch(() => {});
  }, []);

  const calculatePasswordStrength = (pwd: string): { score: number; label: string; color: string } => {
    if (!pwd) return { score: 0, label: 'None', color: 'var(--border-subtle)' };
    let score = 0;
    if (pwd.length >= 8) score += 1;
    if (pwd.length >= 12) score += 1;
    if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
    if (/[0-9]/.test(pwd)) score += 1;
    if (/[^A-Za-z0-9]/.test(pwd)) score += 1;

    if (score <= 2) return { score: 25, label: 'Weak (needs numbers & symbols)', color: 'var(--color-danger)' };
    if (score <= 3) return { score: 60, label: 'Moderate', color: 'var(--color-warning)' };
    return { score: 100, label: 'Strong', color: 'var(--color-success)' };
  };

  const strength = calculatePasswordStrength(password);

  const validateForm = (): boolean => {
    setErrorMessage(null);

    const emailTrimmed = email.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailTrimmed) {
      setErrorMessage('Email address is required.');
      return false;
    }
    if (!emailRegex.test(emailTrimmed)) {
      setErrorMessage('Please provide a valid email address (e.g., name@domain.com).');
      return false;
    }

    if (!password) {
      setErrorMessage('Password is required.');
      return false;
    }

    if (step === 'register') {
      if (!fullName.trim()) {
        setErrorMessage('Full name is required.');
        return false;
      }
      if (password.length < 8) {
        setErrorMessage('Password must be at least 8 characters long.');
        return false;
      }
      if (password === password.toLowerCase() && password === password.toUpperCase()) {
        setErrorMessage('Password must contain letters and numbers or symbols.');
        return false;
      }
      if (password !== confirmPassword) {
        setErrorMessage('Passwords do not match. Please re-enter your password.');
        return false;
      }
    }

    return true;
  };

  const handleSubmitCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;

    setIsLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      if (step === 'login') {
        const response = await loginUser(email.trim(), password, rememberMe);

        if (response.requires_2fa_setup || response.status === '2fa_setup_required') {
          setChallengeRole(response.role || 'admin');
          setSessionExpiresIn(response.expires_in_seconds || 300);
          setStep('2fa-setup');
          return;
        }

        if (response.requires_2fa || response.status === '2fa_required') {
          setChallengeRole(response.role || 'user');
          setSessionExpiresIn(response.expires_in_seconds || 300);
          setOtpCode('');
          setBackupCode('');
          setUseBackupCode(false);
          setStep('2fa-verify');
          return;
        }

        if (response.user) {
          setSuccessMessage('Sign in successful.');
          setTimeout(() => {
            if (response.user) onAuthSuccess(response.user);
          }, 300);
        }
      } else if (step === 'register') {
        const response = await registerUser(fullName.trim(), email.trim(), password);
        if (response.user) {
          setSuccessMessage('Account created successfully! Welcome to CodeGuard AI.');
          setTimeout(() => {
            if (response.user) onAuthSuccess(response.user);
          }, 400);
        }
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setErrorMessage('Invalid email or password. Please verify your credentials.');
        } else if (err.status === 409) {
          setErrorMessage('An account with this email address already exists. Please sign in instead.');
        } else if (err.status === 429) {
          setErrorMessage(err.message || 'Too many authentication attempts. Please wait before trying again.');
        } else {
          setErrorMessage(err.message || 'Authentication failed.');
        }
      } else if (err instanceof TypeError && err.message.includes('fetch')) {
        setErrorMessage('Backend service is unreachable. Please ensure the CodeGuard server is running on port 8001.');
      } else if (err instanceof Error) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('An unexpected error occurred during authentication.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyTwoFactorLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (useBackupCode) {
      const cleaned = backupCode.trim().toUpperCase();
      if (cleaned.replace(/[\s-]+/g, '').length < 6) {
        setErrorMessage('Enter a valid recovery backup code (e.g., XXXXX-XXXXX).');
        return;
      }
    } else {
      const cleanedOtp = otpCode.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanedOtp)) {
        setErrorMessage('Enter the 6-digit verification code from your authenticator app.');
        return;
      }
    }

    setIsLoading(true);
    try {
      const response = await verifyTwoFactorLogin(
        useBackupCode
          ? { backup_code: backupCode.trim().toUpperCase() }
          : { otp_code: otpCode.replace(/\s+/g, '') }
      );
      if (response.user) {
        setSuccessMessage('Two-factor verification successful.');
        setTimeout(() => {
          if (response.user) onAuthSuccess(response.user);
        }, 300);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else if (err instanceof Error) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Verification failed. Please try again.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetToLogin = async () => {
    try {
      await logoutUser();
    } catch {
      // ignore cleanup failure
    }
    setOtpCode('');
    setBackupCode('');
    setUseBackupCode(false);
    setErrorMessage(null);
    setSuccessMessage(null);
    setStep('login');
  };

  // Mandatory Admin 2FA Setup Screen
  if (step === '2fa-setup') {
    return (
      <div className="auth-container">
        <div className="auth-card">
          <div className="auth-header">
            <div className="auth-shield-icon">
              <ShieldCheck size={24} />
            </div>
            <h1 className="auth-title">Administrator 2FA Setup</h1>
            <p className="auth-subtitle">
              {email} · <span className="badge badge-primary">Administrator</span>
            </p>
          </div>

          <TwoFactorSetupPanel
            isMandatoryAdmin={true}
            onComplete={(user) => onAuthSuccess(user)}
            onCancel={handleResetToLogin}
          />
        </div>
      </div>
    );
  }

  // 2FA Login Verification Screen
  if (step === '2fa-verify') {
    const expiryMinutes = Math.max(1, Math.round(sessionExpiresIn / 60));
    return (
      <div className="auth-container">
        <div className="auth-card">
          <div className="auth-header">
            <div className="auth-shield-icon">
              {useBackupCode ? <KeyRound size={24} /> : <Smartphone size={24} />}
            </div>
            <h1 className="auth-title">Two-Factor Verification</h1>
            <p className="auth-subtitle">
              {email}{' '}
              {challengeRole === 'admin' && (
                <span className="badge badge-primary" style={{ marginLeft: '4px' }}>
                  Administrator
                </span>
              )}
            </p>
            <div className="auth-edition-tag">
              Pre-auth session expires in {expiryMinutes} min
            </div>
          </div>

          {errorMessage && (
            <div className="alert-banner alert-error auth-alert" role="alert">
              <AlertTriangle size={18} className="alert-icon" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div className="alert-banner alert-success auth-alert" role="status">
              <CheckCircle2 size={18} className="alert-icon" />
              <span>{successMessage}</span>
            </div>
          )}

          <form onSubmit={handleVerifyTwoFactorLogin} className="auth-form" noValidate>
            {!useBackupCode ? (
              <div className="form-group">
                <label htmlFor="login-otp-code" className="form-label">
                  6-Digit Authenticator Code
                </label>
                <input
                  id="login-otp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="form-input twofa-otp-input"
                  placeholder="000000"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  disabled={isLoading}
                  autoFocus
                  required
                />
                <span className="settings-desc" style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                  Open Google or Microsoft Authenticator to retrieve your current 30-second code.
                </span>
              </div>
            ) : (
              <div className="form-group">
                <label htmlFor="login-backup-code" className="form-label">
                  Single-Use Recovery Backup Code
                </label>
                <input
                  id="login-backup-code"
                  type="text"
                  autoComplete="off"
                  maxLength={20}
                  className="form-input twofa-otp-input"
                  placeholder="XXXXX-XXXXX"
                  value={backupCode}
                  onChange={(e) => setBackupCode(e.target.value.toUpperCase())}
                  disabled={isLoading}
                  autoFocus
                  required
                />
                <span className="settings-desc" style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                  Each recovery code is invalidated immediately after a single use.
                </span>
              </div>
            )}

            <button
              type="submit"
              className="btn-primary auth-submit-btn"
              disabled={isLoading || (!useBackupCode && otpCode.length !== 6)}
            >
              {isLoading ? (
                <>
                  <div className="spinner auth-spinner" />
                  <span>Verifying Second Factor...</span>
                </>
              ) : (
                <>
                  <span>Verify &amp; Access Dashboard</span>
                  <ArrowRight size={16} />
                </>
              )}
            </button>
          </form>

          <div className="auth-footer" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setUseBackupCode((prev) => !prev);
                setErrorMessage(null);
              }}
              disabled={isLoading}
            >
              {useBackupCode ? 'Use 6-digit authenticator code instead' : 'Lost your device? Use a backup code'}
            </button>

            <button
              type="button"
              className="btn-ghost-sm"
              onClick={handleResetToLogin}
              disabled={isLoading}
              style={{ alignSelf: 'center' }}
            >
              <ArrowLeft size={13} />
              <span>Back to Sign In</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Standard Sign In / Registration Screen
  return (
    <div className="auth-container">
      <div className="auth-card">
        {/* Brand Header */}
        <div className="auth-header">
          <div className="auth-brand-badge">
            <ShieldCheck size={16} />
            <span>SecureAuth v3.0</span>
          </div>
          <h1 className="auth-title">CODEGUARD AI 3.0</h1>
          <p className="auth-subtitle">EXPLAIN · FIX · VERIFY</p>
          <div className="auth-edition-tag">ROLE-AWARE 2FA &amp; STATIC ANALYSIS ENGINE</div>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="auth-tabs" role="tablist" aria-label="Authentication Mode">
          <button
            type="button"
            role="tab"
            aria-selected={step === 'login'}
            className={`auth-tab-btn ${step === 'login' ? 'active' : ''}`}
            onClick={() => {
              setStep('login');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={step === 'register'}
            className={`auth-tab-btn ${step === 'register' ? 'active' : ''}`}
            onClick={() => {
              setStep('register');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
          >
            Create Account
          </button>
        </div>

        {/* Feedback Banners */}
        {errorMessage && (
          <div className="alert-banner alert-error auth-alert" role="alert">
            <AlertTriangle size={18} className="alert-icon" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div className="alert-banner alert-success auth-alert" role="status">
            <CheckCircle2 size={18} className="alert-icon" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Main Auth Form */}
        <form onSubmit={handleSubmitCredentials} className="auth-form" noValidate>
          {step === 'register' && (
            <div className="form-group">
              <label htmlFor="reg-fullname" className="form-label">
                Full Name
              </label>
              <div className="input-with-icon">
                <UserIcon size={16} className="input-icon" />
                <input
                  id="reg-fullname"
                  type="text"
                  className="form-input"
                  placeholder="e.g. Elena Rostova"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  disabled={isLoading}
                  autoComplete="name"
                  required
                />
              </div>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="auth-email" className="form-label">
              Email Address
            </label>
            <div className="input-with-icon">
              <Mail size={16} className="input-icon" />
              <input
                id="auth-email"
                type="email"
                className="form-input"
                placeholder="developer@codeguard.local"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                autoComplete="email"
                required
              />
            </div>
          </div>

          <div className="form-group">
            <div className="label-row">
              <label htmlFor="auth-password" className="form-label">
                Password
              </label>
            </div>
            <div className="input-with-icon">
              <Lock size={16} className="input-icon" />
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                className="form-input"
                placeholder={step === 'register' ? 'At least 8 characters' : 'Enter your password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                autoComplete={step === 'login' ? 'current-password' : 'new-password'}
                required
              />
              <button
                type="button"
                className="input-action-btn"
                onClick={() => setShowPassword((prev) => !prev)}
                title={showPassword ? 'Hide password' : 'Show password'}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>

            {step === 'register' && password.length > 0 && (
              <div className="strength-meter-container">
                <div className="strength-meter-bar-bg">
                  <div
                    className="strength-meter-bar-fill"
                    style={{ width: `${strength.score}%`, backgroundColor: strength.color }}
                  />
                </div>
                <div className="strength-label" style={{ color: strength.color }}>
                  Strength: {strength.label}
                </div>
              </div>
            )}
          </div>

          {step === 'register' && (
            <div className="form-group">
              <label htmlFor="reg-confirm-password" className="form-label">
                Confirm Password
              </label>
              <div className="input-with-icon">
                <KeyRound size={16} className="input-icon" />
                <input
                  id="reg-confirm-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  className="form-input"
                  placeholder="Re-enter your password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={isLoading}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="input-action-btn"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  title={showConfirmPassword ? 'Hide password' : 'Show password'}
                  aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                >
                  {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
          )}

          {step === 'login' && (
            <div className="auth-options-row">
              <label className="checkbox-label" htmlFor="remember-me-check">
                <input
                  id="remember-me-check"
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  disabled={isLoading}
                  className="custom-checkbox"
                />
                <span>Remember me for 30 days</span>
              </label>
            </div>
          )}

          <button
            type="submit"
            className="btn-primary auth-submit-btn"
            disabled={isLoading}
          >
            {isLoading ? (
              <>
                <div className="spinner auth-spinner" />
                <span>{step === 'login' ? 'Verifying Credentials...' : 'Securing Account with Argon2id...'}</span>
              </>
            ) : (
              <>
                <span>{step === 'login' ? 'Authenticate & Enter' : 'Create Protected Account'}</span>
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>

        {/* Footer Toggle */}
        <div className="auth-footer">
          {step === 'login' ? (
            <p>
              New to CodeGuard AI?{' '}
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setStep('register');
                  setErrorMessage(null);
                }}
              >
                Register developer account
              </button>
            </p>
          ) : (
            <p>
              Already registered?{' '}
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setStep('login');
                  setErrorMessage(null);
                }}
              >
                Sign in to existing account
              </button>
            </p>
          )}

          {onCancel && (
            <div style={{ marginTop: '12px' }}>
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={onCancel}
              >
                Continue in Guest Workspace
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
