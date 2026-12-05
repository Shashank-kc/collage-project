import React, { useState, useRef, useEffect } from 'react';
import {
  ShieldCheck,
  PlusCircle,
  LayoutDashboard,
  Code2,
  History,
  Settings,
  GitCompare,
  Bot,
  User as UserIcon,
  LogOut,
  LogIn,
  Sun,
  Moon,
  Monitor,
  ChevronDown,
  Users,
} from 'lucide-react';
import type { HealthCheckResponse, ThemeMode, User } from '../types';

export type ActiveTab = 'workspace' | 'teams' | 'dashboard' | 'history' | 'assistant' | 'settings';

interface HeaderProps {
  health: HealthCheckResponse | null;
  loadingHealth: boolean;
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  onNewAnalysis: () => void;
  onOpenComparison?: () => void;
  currentUser: User | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  themePreference: ThemeMode;
  effectiveTheme: 'light' | 'dark';
  onThemeChange: (theme: ThemeMode) => void;
}

export const Header: React.FC<HeaderProps> = ({
  health,
  loadingHealth,
  activeTab,
  setActiveTab,
  onNewAnalysis,
  onOpenComparison,
  currentUser,
  onOpenAuth,
  onLogout,
  themePreference,
  effectiveTheme,
  onThemeChange,
}) => {
  const isHealthy = health?.status === 'healthy';
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    if (dropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [dropdownOpen]);

  return (
    <header className="top-header" role="banner">
      {/* ── Brand ───────────────────────────────────────────── */}
      <div
        className="brand-wrapper"
        onClick={() => setActiveTab('workspace')}
        role="button"
        tabIndex={0}
        aria-label="Go to Workspace"
        onKeyDown={(e) => e.key === 'Enter' && setActiveTab('workspace')}
        style={{ cursor: 'pointer' }}
      >
        <div className="brand-icon" aria-hidden="true">
          <ShieldCheck size={20} />
        </div>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="brand-title">CodeGuard AI</span>
            <span className="brand-badge" title="Version 3.0 SecureAuth">v3.0</span>
          </div>
          <div className="brand-tagline">EXPLAIN. FIX. VERIFY.</div>
        </div>
      </div>

      {/* ── Primary Navigation ──────────────────────────────── */}
      <nav className="nav-tab-group" aria-label="Main Navigation">
        <button
          type="button"
          className={`nav-tab-btn ${activeTab === 'dashboard' ? 'active' : ''}`}
          onClick={() => setActiveTab('dashboard')}
          title="Security Dashboard"
          aria-label="Dashboard"
          aria-current={activeTab === 'dashboard' ? 'page' : undefined}
        >
          <LayoutDashboard size={15} aria-hidden="true" />
          <span>Dashboard</span>
        </button>

        <button
          type="button"
          className={`nav-tab-btn ${activeTab === 'workspace' ? 'active' : ''}`}
          onClick={() => setActiveTab('workspace')}
          title="Scan and analyse code"
          aria-label="Workspace — Scan Code"
          aria-current={activeTab === 'workspace' ? 'page' : undefined}
        >
          <Code2 size={15} aria-hidden="true" />
          <span>Workspace</span>
        </button>

        <button
          type="button"
          className={`nav-tab-btn ${activeTab === 'teams' ? 'active' : ''}`}
          onClick={() => setActiveTab('teams')}
          title="CodeGuard Teams — Collaborative projects and security"
          aria-label="CodeGuard Teams"
          aria-current={activeTab === 'teams' ? 'page' : undefined}
        >
          <Users size={15} aria-hidden="true" />
          <span>Teams</span>
        </button>

        <button
          type="button"
          className={`nav-tab-btn ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => setActiveTab('history')}
          title="View scan history"
          aria-label="Scan History"
          aria-current={activeTab === 'history' ? 'page' : undefined}
        >
          <History size={15} aria-hidden="true" />
          <span>History</span>
        </button>

        <button
          type="button"
          className={`nav-tab-btn ${activeTab === 'assistant' ? 'active' : ''}`}
          onClick={() => setActiveTab('assistant')}
          title="AI security assistant"
          aria-label="AI Assistant"
          aria-current={activeTab === 'assistant' ? 'page' : undefined}
        >
          <Bot size={15} aria-hidden="true" />
          <span>AI Assistant</span>
        </button>

        <button
          type="button"
          className={`nav-tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
          title="Application settings"
          aria-label="Settings"
          aria-current={activeTab === 'settings' ? 'page' : undefined}
        >
          <Settings size={15} aria-hidden="true" />
          <span>Settings</span>
        </button>
      </nav>

      {/* ── Header Right Cluster ─────────────────────────────── */}
      <div className="header-meta">
        {/* Quick Action: Compare */}
        {onOpenComparison && (
          <button
            type="button"
            className="btn-ghost-sm"
            onClick={onOpenComparison}
            title="Compare two scan runs"
            aria-label="Compare scans"
          >
            <GitCompare size={14} aria-hidden="true" />
            <span>Compare</span>
          </button>
        )}

        {/* Quick Action: New Analysis */}
        <button
          type="button"
          className="btn-ghost-sm"
          onClick={onNewAnalysis}
          title="Start fresh code analysis"
          aria-label="New analysis"
        >
          <PlusCircle size={14} aria-hidden="true" />
          <span>New Analysis</span>
        </button>

        {/* ── Theme Toggle Group ─────────────────────────────── */}
        <div
          className="theme-toggle-group"
          role="group"
          aria-label="Theme switcher"
        >
          <button
            type="button"
            className={`theme-toggle-btn ${themePreference === 'light' ? 'active' : ''}`}
            onClick={() => onThemeChange('light')}
            title="Light Theme"
            aria-label="Switch to light theme"
            aria-pressed={themePreference === 'light'}
          >
            <Sun size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`theme-toggle-btn ${themePreference === 'dark' ? 'active' : ''}`}
            onClick={() => onThemeChange('dark')}
            title="Dark Theme"
            aria-label="Switch to dark theme"
            aria-pressed={themePreference === 'dark'}
          >
            <Moon size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`theme-toggle-btn ${themePreference === 'system' ? 'active' : ''}`}
            onClick={() => onThemeChange('system')}
            title={`System Preference (currently ${effectiveTheme})`}
            aria-label="Use system color scheme"
            aria-pressed={themePreference === 'system'}
          >
            <Monitor size={13} aria-hidden="true" />
          </button>
        </div>

        {/* ── User Account / Auth Section ────────────────────── */}
        {currentUser ? (
          <div className="user-profile-badge" ref={dropdownRef}>
            <button
              type="button"
              className="user-profile-trigger"
              onClick={() => setDropdownOpen((prev) => !prev)}
              title={`Signed in as ${currentUser.email}`}
              aria-label={`User menu for ${currentUser.full_name || currentUser.email}`}
              aria-expanded={dropdownOpen}
              aria-haspopup="menu"
            >
              <div className="user-avatar-circle" aria-hidden="true">
                <UserIcon size={13} />
              </div>
              <span className="user-display-name truncate">
                {currentUser.full_name || currentUser.email}
              </span>
              <ChevronDown
                size={12}
                aria-hidden="true"
                style={{
                  transform: dropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 0.15s ease',
                  opacity: 0.6,
                }}
              />
            </button>

            {dropdownOpen && (
              <div
                className="user-dropdown-menu"
                role="menu"
                aria-label="User account options"
              >
                <div className="user-dropdown-email" role="presentation">
                  <UserIcon size={12} aria-hidden="true" />
                  <span>{currentUser.email}</span>
                </div>
                <div style={{ display: 'flex', gap: '6px', padding: '4px 10px 6px', flexWrap: 'wrap' }}>
                  <span className={`badge ${currentUser.role === 'admin' ? 'badge-primary' : ''}`}>
                    {currentUser.role === 'admin' ? 'Admin' : 'User'}
                  </span>
                  <span className={`badge ${currentUser.two_factor_enabled ? 'badge-success' : 'badge-warning'}`}>
                    {currentUser.two_factor_enabled ? '2FA Active' : '2FA Off'}
                  </span>
                </div>
                <hr className="dropdown-divider" />
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setDropdownOpen(false);
                    setActiveTab('settings');
                  }}
                  role="menuitem"
                  title="Manage Two-Factor Authentication & Security Settings"
                >
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>Security &amp; 2FA</span>
                </button>
                <hr className="dropdown-divider" />
                <button
                  type="button"
                  className="dropdown-item logout-item"
                  onClick={() => {
                    setDropdownOpen(false);
                    onLogout();
                  }}
                  role="menuitem"
                  title="Sign out of your account"
                  aria-label="Sign out"
                >
                  <LogOut size={13} aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="btn-auth-trigger"
            onClick={onOpenAuth}
            title="Sign in or create account"
            aria-label="Sign in or create account"
          >
            <LogIn size={13} aria-hidden="true" />
            <span>Sign In</span>
          </button>
        )}

        {/* ── System Status Indicator ────────────────────────── */}
        <div
          className="system-status"
          title={
            loadingHealth
              ? 'Connecting to backend API…'
              : isHealthy
              ? 'Backend API connected — Ruff & Bandit online'
              : 'Backend API offline'
          }
          aria-live="polite"
          aria-label={
            loadingHealth
              ? 'Connecting'
              : isHealthy
              ? 'API online'
              : 'API offline'
          }
        >
          <div
            className={`status-dot ${isHealthy ? '' : 'offline'}`}
            aria-hidden="true"
          />
          {loadingHealth ? (
            <span>Connecting...</span>
          ) : isHealthy ? (
            <span>Ruff &amp; Bandit Online</span>
          ) : (
            <span>Backend Offline</span>
          )}
        </div>
      </div>
    </header>
  );
};
