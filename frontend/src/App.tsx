import React, { useState, useEffect, useCallback } from 'react';
import { Header, type ActiveTab } from './components/Header';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { CodeEditor } from './components/CodeEditor';
import { FindingsSummary } from './components/FindingsSummary';
import { FindingsList } from './components/FindingsList';
import { FixVerificationPanel } from './components/FixVerificationPanel';
import { ScanComparisonModal } from './components/ScanComparisonModal';
import { DashboardView } from './components/DashboardView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { AssistantView } from './components/AssistantView';
import { AuthView } from './components/AuthView';
import { motion, AnimatePresence } from 'motion/react';
import {
  analyzeCode,
  checkBackendHealth,
  ensureCsrfToken,
  fetchCurrentUser,
  fetchMetrics,
  fetchSampleCodes,
  fetchScanHistory,
  fetchSettings,
  logoutUser,
  verifyFix,
  ApiError,
} from './services/api';
import {
  applyTheme,
  getStoredThemePreference,
  resolveEffectiveTheme,
  syncThemeWithUser,
} from './services/theme';
import type {
  CodeAnalysisResponse,
  DashboardMetrics,
  Finding,
  FindingContext,
  HealthCheckResponse,
  ScanHistoryItem,
  SettingsInfo,
  ThemeMode,
  User,
  VerifyFixResponse,
} from './types';
import {
  AlertTriangle,
  Info,
  Wrench,
  ListFilter,
  X,
  PanelRightClose,
  RotateCcw,
  Code2,
  FolderGit2,
} from 'lucide-react';

export const App: React.FC = () => {
  // Theme state
  const [themePreference, setThemePreference] = useState<ThemeMode>(getStoredThemePreference);
  const [effectiveTheme, setEffectiveTheme] = useState<'light' | 'dark'>(() =>
    resolveEffectiveTheme(getStoredThemePreference())
  );

  // Authentication state
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');

  // Navigation & View state
  const [activeTab, setActiveTab] = useState<ActiveTab>('workspace');

  // AI Assistant Context state
  const [pendingFindingContext, setPendingFindingContext] = useState<FindingContext | null>(null);

  // 3-Panel Adjustable Workspace state
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = localStorage.getItem('codeguard_sidebar_w');
    return saved ? Math.max(180, Math.min(420, parseInt(saved, 10))) : 240;
  });
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(() => {
    const saved = localStorage.getItem('codeguard_rightpanel_w');
    return saved ? Math.max(260, Math.min(550, parseInt(saved, 10))) : 340;
  });
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem('codeguard_sidebar_open');
    return saved !== null ? saved === 'true' : true;
  });
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem('codeguard_rightpanel_open');
    return saved !== null ? saved === 'true' : true;
  });
  const [isDistractionFree, setIsDistractionFree] = useState<boolean>(false);
  const [mobileTab, setMobileTab] = useState<'editor' | 'explorer' | 'findings'>('editor');
  const [rightPanelTab, setRightPanelTab] = useState<'findings' | 'inspector'>('findings');
  const [selectedFinding, setSelectedFinding] = useState<Finding | null>(null);

  // Code & Analysis state
  const [fileName, setFileName] = useState<string>('submission.py');
  const [code, setCode] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [result, setResult] = useState<CodeAnalysisResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedLine, setSelectedLine] = useState<number | null>(null);

  // Fix Verification Engine state
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [lastVerificationResult, setLastVerificationResult] = useState<VerifyFixResponse | null>(null);

  // Scan Comparison state
  const [showComparisonModal, setShowComparisonModal] = useState<boolean>(false);

  // Scanner options
  const [enableRuff, setEnableRuff] = useState<boolean>(true);
  const [enableBandit, setEnableBandit] = useState<boolean>(true);

  // Telemetry & Data state
  const [health, setHealth] = useState<HealthCheckResponse | null>(null);
  const [loadingHealth, setLoadingHealth] = useState<boolean>(true);
  const [samples, setSamples] = useState<{ vulnerable: string; clean: string } | null>(null);
  const [history, setHistory] = useState<ScanHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loadingMetrics, setLoadingMetrics] = useState<boolean>(false);
  const [settings, setSettings] = useState<SettingsInfo | null>(null);
  const [loadingSettings, setLoadingSettings] = useState<boolean>(false);

  // Toast notification state
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Synchronize theme changes to document & handle OS media query changes
  useEffect(() => {
    const eff = applyTheme(themePreference);
    setEffectiveTheme(eff);

    if (themePreference === 'system' && typeof window !== 'undefined' && window.matchMedia) {
      const mql = window.matchMedia('(prefers-color-scheme: light)');
      const handler = (e: MediaQueryListEvent) => {
        const nextEff = e.matches ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', nextEff);
        setEffectiveTheme(nextEff);
      };
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
  }, [themePreference]);

  // Body scroll lock when auth modal is open
  useEffect(() => {
    if (showAuthModal) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [showAuthModal]);

  // Escape key to close auth modal
  useEffect(() => {
    if (!showAuthModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAuthModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showAuthModal]);

  // Toast helper — auto-dismisses after 3 seconds
  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  }, []);

  const handleThemeChange = (newTheme: ThemeMode) => {
    setThemePreference(newTheme);
    syncThemeWithUser(newTheme, currentUser !== null);
  };

  // Splitter Resizing Handlers
  const handleStartLeftResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const newWidth = Math.max(180, Math.min(420, startW + delta));
      setSidebarWidth(newWidth);
      localStorage.setItem('codeguard_sidebar_w', newWidth.toString());
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, [sidebarWidth]);

  const handleStartRightResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = rightPanelWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = startX - moveEvent.clientX;
      const newWidth = Math.max(260, Math.min(550, startW + delta));
      setRightPanelWidth(newWidth);
      localStorage.setItem('codeguard_rightpanel_w', newWidth.toString());
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, [rightPanelWidth]);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      localStorage.setItem('codeguard_sidebar_open', String(next));
      return next;
    });
  }, []);

  const toggleRightPanel = useCallback(() => {
    setRightPanelOpen((prev) => {
      const next = !prev;
      localStorage.setItem('codeguard_rightpanel_open', String(next));
      return next;
    });
  }, []);

  const handleResetLayout = useCallback(() => {
    setSidebarWidth(240);
    setRightPanelWidth(340);
    setSidebarOpen(true);
    setRightPanelOpen(true);
    setIsDistractionFree(false);
    localStorage.setItem('codeguard_sidebar_w', '240');
    localStorage.setItem('codeguard_rightpanel_w', '340');
    localStorage.setItem('codeguard_sidebar_open', 'true');
    localStorage.setItem('codeguard_rightpanel_open', 'true');
    showToast('Default 3-panel workspace layout restored', 'info');
  }, [showToast]);

  // Initial load: resolve current session, check health, and fetch samples
  useEffect(() => {
    async function init() {
      try {
        // Resolve authenticated user session and synchronize CSRF token
        await ensureCsrfToken();
        const user = await fetchCurrentUser();
        setCurrentUser(user);
        if (user?.theme_preference) {
          setThemePreference(user.theme_preference);
          applyTheme(user.theme_preference);
        }

        const healthData = await checkBackendHealth();
        setHealth(healthData);

        const samplesData = await fetchSampleCodes();
        setSamples(samplesData);
        if (samplesData?.vulnerable) {
          setCode(samplesData.vulnerable);
        }

        const historyData = await fetchScanHistory(10);
        setHistory(historyData);
      } catch (err) {
        console.warn('Initial backend fetch warning:', err);
      } finally {
        setLoadingHealth(false);
      }
    }
    init();
  }, []);

  const loadMetrics = useCallback(async () => {
    setLoadingMetrics(true);
    const data = await fetchMetrics();
    setMetrics(data);
    setLoadingMetrics(false);
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    const data = await fetchScanHistory(25);
    setHistory(data);
    setLoadingHistory(false);
  }, []);

  const loadSettings = useCallback(async () => {
    setLoadingSettings(true);
    const data = await fetchSettings();
    setSettings(data);
    setLoadingSettings(false);
  }, []);

  // Refresh tab-specific data when tab changes
  useEffect(() => {
    if (activeTab === 'dashboard') {
      loadMetrics();
    } else if (activeTab === 'history') {
      loadHistory();
    } else if (activeTab === 'settings') {
      loadSettings();
    }
  }, [activeTab, loadMetrics, loadHistory, loadSettings]);

  // Auth Handlers
  const handleAuthSuccess = (user: User) => {
    setCurrentUser(user);
    if (user.theme_preference) {
      setThemePreference(user.theme_preference);
      applyTheme(user.theme_preference);
    }
    setShowAuthModal(false);
    // Reload isolated history and metrics for the logged-in user
    loadHistory();
    loadMetrics();
    showToast('Welcome back!', 'success');
  };

  const handleLogout = async () => {
    try {
      await logoutUser();
    } catch (err) {
      console.warn('Logout warning:', err);
    } finally {
      setCurrentUser(null);
      loadHistory();
      loadMetrics();
    }
  };

  // Open AI Assistant with finding context ("Ask AI about this finding")
  const handleAskAIAboutFinding = (finding: Finding) => {
    setPendingFindingContext({
      rule_id: finding.rule_id,
      tool: finding.tool,
      severity: finding.severity,
      message: finding.message,
      line: finding.line,
      code_snippet: finding.code_snippet,
    });
    setActiveTab('assistant');
  };

  // Sample loader
  const handleLoadSample = (type: 'vulnerable' | 'clean') => {
    setError(null);
    setSelectedLine(null);
    setSelectedFinding(null);
    setLastVerificationResult(null);
    setRightPanelTab('findings');
    setFileName(type === 'vulnerable' ? 'vulnerable_sample.py' : 'clean_sample.py');

    if (samples && samples[type]) {
      setCode(samples[type]);
    } else {
      if (type === 'vulnerable') {
        setCode(
          'import os\n' +
          'import sys\n' +
          'import hashlib\n\n' +
          'def get_user_profile(user_input_id):\n' +
          '    # WARNING: SQL Injection vulnerability\n' +
          '    query = f"SELECT * FROM users WHERE id = {user_input_id}"\n' +
          '    print("Executing:", query)\n\n' +
          'DATABASE_PASSWORD = "super_secret_admin_password_123"\n\n' +
          'def verify_token(token):\n' +
          '    assert token is not None, "Token must exist"\n' +
          '    return hashlib.md5(token.encode()).hexdigest()\n\n' +
          'def run_calc(expr):\n' +
          '    return eval(expr)\n'
        );
      } else {
        setCode(
          'import hashlib\n' +
          'import os\n' +
          'from typing import Optional\n\n' +
          'def get_user_profile(user_id: int) -> dict:\n' +
          '    # Clean function with typed arguments\n' +
          '    return {"user_id": user_id, "status": "active"}\n\n' +
          'def verify_token(token: str) -> str:\n' +
          '    if not token:\n' +
          '        raise ValueError("Token must not be empty")\n' +
          '    return hashlib.sha256(token.encode()).hexdigest()\n'
        );
      }
    }
  };

  // Start fresh analysis
  const handleNewAnalysis = () => {
    setCode('');
    setResult(null);
    setError(null);
    setSelectedLine(null);
    setSelectedFinding(null);
    setLastVerificationResult(null);
    setRightPanelTab('findings');
    setFileName('submission.py');
    setActiveTab('workspace');
  };

  // Select past scan code from Dashboard or History
  const handleSelectPastScan = (codePreview: string) => {
    setCode(codePreview);
    setResult(null);
    setSelectedLine(null);
    setSelectedFinding(null);
    setLastVerificationResult(null);
    setRightPanelTab('findings');
    setFileName('persisted_scan.py');
    setActiveTab('workspace');
  };

  // Run full static analysis
  const handleAnalyze = async () => {
    if (!code.trim()) {
      setError('Please provide Python source code to analyze.');
      return;
    }

    if (!enableRuff && !enableBandit) {
      setError('Please enable at least one static analysis engine (Ruff or Bandit).');
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setSelectedLine(null);
    setSelectedFinding(null);
    setLastVerificationResult(null);

    try {
      const response = await analyzeCode(code, fileName, enableRuff, enableBandit);
      setResult(response);
      setRightPanelTab('findings');
      // Refresh history silently
      fetchScanHistory(10).then((h) => setHistory(h));
      const count = response.findings?.length ?? 0;
      showToast(
        count === 0
          ? 'Analysis complete — no issues found!'
          : `Analysis complete: ${count} finding${count !== 1 ? 's' : ''} detected.`,
        count === 0 ? 'success' : 'info'
      );
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        let msg = `Analysis failed (${err.status}): ${err.message}`;
        if (err.status === 413) {
          const limitDesc = settings?.max_code_size_kb ? `${(settings.max_code_size_kb / 1024).toFixed(0)} MB` : '10 MB';
          msg = `Code size exceeds server processing limit (${limitDesc}). Please select or split specific modules.`;
        } else if (err.status === 504 || (typeof err.message === 'string' && err.message.toLowerCase().includes('timeout'))) {
          msg = 'Static analysis timed out (15s safeguard). The file may contain complex structures; try running with a single scanner engine.';
        }
        setError(msg);
        showToast(msg, 'error');
      } else if (err instanceof Error) {
        setError(err.message);
        showToast(err.message, 'error');
      } else {
        const msg = 'An unexpected error occurred while communicating with the analysis server.';
        setError(msg);
        showToast(msg, 'error');
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Select a finding to inspect in Fix Verification Panel
  const handleSelectFinding = (finding: Finding) => {
    setSelectedFinding(finding);
    setRightPanelTab('inspector');
    setRightPanelOpen(true);
    setActiveTab('workspace');
    if (finding.line) {
      setSelectedLine(finding.line);
    }
  };

  // Apply proposed safer code snippet to editor
  const handleApplyFixSnippet = (saferSnippet: string) => {
    if (selectedFinding?.code_snippet && code.includes(selectedFinding.code_snippet)) {
      const updated = code.replace(selectedFinding.code_snippet, saferSnippet.trim());
      setCode(updated);
    } else {
      setCode((prev) => `${prev.trim()}\n\n# Verified Remediation Applied:\n${saferSnippet.trim()}\n`);
    }
  };

  // Re-Scan & Verify Fix
  const handleVerifyFix = async (ruleId: string, line?: number | null) => {
    setIsVerifying(true);
    try {
      const verifyRes = await verifyFix({
        original_rule_id: ruleId,
        original_line: line,
        prior_score: result?.summary.health_score || 100,
        prior_finding_count: result?.findings.length || 1,
        updated_code: code,
        enable_ruff: enableRuff,
        enable_bandit: enableBandit,
      });

      setLastVerificationResult(verifyRes);

      if (verifyRes.subsequent_analysis) {
        setResult(verifyRes.subsequent_analysis);
      }

      return verifyRes;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Fix verification failed.';
      setError(`Verification error: ${msg}`);
      return null;
    } finally {
      setIsVerifying(false);
    }
  };

  const lines = code.split('\n');
  const lineCount = Math.max(lines.length, 1);
  const byteSize = new Blob([code]).size;

  return (
    <div className="app-container">
      {/* Top Header with AI Assistant Tab and User Auth Controls */}
      <Header
        health={health}
        loadingHealth={loadingHealth}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onNewAnalysis={handleNewAnalysis}
        onOpenComparison={() => setShowComparisonModal(true)}
        currentUser={currentUser}
        onOpenAuth={() => {
          setAuthModalMode('login');
          setShowAuthModal(true);
        }}
        onLogout={handleLogout}
        themePreference={themePreference}
        effectiveTheme={effectiveTheme}
        onThemeChange={handleThemeChange}
      />

      {/* Main Views with Motion Transition */}
      <AnimatePresence mode="wait">
        {activeTab === 'workspace' && (
          <motion.main
            key="workspace"
            className={`workspace-3panel-layout ${isDistractionFree ? 'distraction-free-mode' : ''} mobile-view-${mobileTab}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            {/* Mobile / Tablet Segmented Workspace View Switcher */}
            <div className="mobile-workspace-nav">
              <button
                type="button"
                className={`mobile-tab-btn ${mobileTab === 'editor' ? 'active' : ''}`}
                onClick={() => setMobileTab('editor')}
              >
                <Code2 size={14} />
                <span>Editor</span>
              </button>
              <button
                type="button"
                className={`mobile-tab-btn ${mobileTab === 'explorer' ? 'active' : ''}`}
                onClick={() => setMobileTab('explorer')}
              >
                <FolderGit2 size={14} />
                <span>Explorer</span>
              </button>
              <button
                type="button"
                className={`mobile-tab-btn ${mobileTab === 'findings' ? 'active' : ''}`}
                onClick={() => setMobileTab('findings')}
              >
                <ListFilter size={14} />
                <span>Findings {result ? `(${result.findings.length})` : ''}</span>
              </button>
            </div>

            {/* Panel 1: Left Navigation & File Tree Sidebar */}
            {!isDistractionFree && (
              <div className="workspace-panel-sidebar-wrap">
                <WorkspaceSidebar
                  isOpen={sidebarOpen}
                  onToggle={toggleSidebar}
                  fileName={fileName}
                  lineCount={lineCount}
                  byteSize={byteSize}
                  onLoadSample={handleLoadSample}
                  recentScans={history}
                  onSelectScan={(preview) => {
                    handleSelectPastScan(preview);
                    setMobileTab('editor');
                  }}
                  onNewAnalysis={handleNewAnalysis}
                  enableRuff={enableRuff}
                  enableBandit={enableBandit}
                  width={sidebarWidth}
                />
              </div>
            )}

            {/* Left Splitter Resizer Handle */}
            {!isDistractionFree && sidebarOpen && (
              <div
                className="workspace-splitter left-splitter"
                onMouseDown={handleStartLeftResize}
                onDoubleClick={() => {
                  setSidebarWidth(240);
                  localStorage.setItem('codeguard_sidebar_w', '240');
                }}
                title="Drag to resize sidebar (Double click to reset to 240px)"
              />
            )}

            {/* Panel 2: Center Code Editor (Receives largest share of space) */}
            <div className="workspace-center-panel">
              {error && (
                <div className="alert-banner alert-error" role="alert">
                  <AlertTriangle size={18} />
                  <span>{error}</span>
                </div>
              )}

              <CodeEditor
                code={code}
                setCode={setCode}
                onAnalyze={handleAnalyze}
                isAnalyzing={isAnalyzing}
                onLoadSample={handleLoadSample}
                enableRuff={enableRuff}
                setEnableRuff={setEnableRuff}
                enableBandit={enableBandit}
                setEnableBandit={setEnableBandit}
                fileName={fileName}
                onFileNameChange={setFileName}
                findings={result?.findings || []}
                selectedLine={selectedLine}
                onSelectLineFinding={(line) => {
                  setSelectedLine(line === selectedLine ? null : line);
                  const matching = result?.findings.find((f) => f.line === line);
                  if (matching) {
                    setSelectedFinding(matching);
                    setRightPanelTab('inspector');
                    setRightPanelOpen(true);
                  }
                }}
                isDistractionFree={isDistractionFree}
                onToggleDistractionFree={() => setIsDistractionFree((prev) => !prev)}
                maxCodeSizeBytes={settings?.max_code_size_kb ? settings.max_code_size_kb * 1024 : 10 * 1024 * 1024}
              />
            </div>

            {/* Right Splitter Resizer Handle */}
            {!isDistractionFree && rightPanelOpen && (
              <div
                className="workspace-splitter right-splitter"
                onMouseDown={handleStartRightResize}
                onDoubleClick={() => {
                  setRightPanelWidth(340);
                  localStorage.setItem('codeguard_rightpanel_w', '340');
                }}
                title="Drag to resize findings panel (Double click to reset to 340px)"
              />
            )}

            {/* Panel 3: Right Findings & Fix Verification Panel */}
            {!isDistractionFree && rightPanelOpen && (
              <div
                className="workspace-right-panel panel-card"
                style={{ width: `${rightPanelWidth}px`, minWidth: `${rightPanelWidth}px` }}
              >
                {/* Right Panel Header Tabs & Controls */}
                <div className="panel-header" style={{ padding: '8px 12px' }}>
                  <div className="right-panel-tab-group">
                    <button
                      type="button"
                      className={`right-tab-btn ${rightPanelTab === 'findings' ? 'active' : ''}`}
                      onClick={() => setRightPanelTab('findings')}
                    >
                      <ListFilter size={14} />
                      <span>Findings</span>
                      {result && (
                        <span className="tab-count-badge">
                          {result.findings.length}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      className={`right-tab-btn ${rightPanelTab === 'inspector' ? 'active' : ''}`}
                      onClick={() => setRightPanelTab('inspector')}
                    >
                      <Wrench size={14} />
                      <span>Explain · Fix · Verify</span>
                      {selectedFinding && (
                        <span className="tab-active-dot" />
                      )}
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    {selectedLine && (
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={() => {
                          setSelectedLine(null);
                          setSelectedFinding(null);
                        }}
                        title="Clear line filter"
                      >
                        Clear Ln {selectedLine}
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn-icon-sm"
                      onClick={handleResetLayout}
                      title="Reset default 3-panel workspace layout"
                      aria-label="Reset Layout"
                    >
                      <RotateCcw size={13} />
                    </button>

                    <button
                      type="button"
                      className="btn-icon-sm"
                      onClick={toggleRightPanel}
                      title="Collapse Findings Panel"
                      aria-label="Collapse Findings Panel"
                    >
                      <PanelRightClose size={14} />
                    </button>
                  </div>
                </div>

                {/* Content View Based on Tab */}
                {rightPanelTab === 'findings' ? (
                  <>
                    {result && (
                      <FindingsSummary
                        summary={result.summary}
                        executionTimeMs={result.execution_time_ms}
                      />
                    )}
                    <FindingsList
                      findings={result?.findings || []}
                      scanners={result?.scanners || []}
                      hasScanned={result !== null}
                      selectedLine={selectedLine}
                      onSelectFinding={handleSelectFinding}
                      selectedFindingId={selectedFinding?.id}
                      onAskAIAboutFinding={handleAskAIAboutFinding}
                    />
                  </>
                ) : (
                  <FixVerificationPanel
                    finding={selectedFinding}
                    onClose={() => setRightPanelTab('findings')}
                    onApplyFixSnippet={handleApplyFixSnippet}
                    onVerifyFix={handleVerifyFix}
                    isVerifying={isVerifying}
                    lastVerificationResult={lastVerificationResult}
                    onClearVerificationResult={() => setLastVerificationResult(null)}
                    onAskAIAboutFinding={handleAskAIAboutFinding}
                  />
                )}
              </div>
            )}

            {/* Collapsed Findings Rail Pill (When Right Panel is collapsed) */}
            {!isDistractionFree && !rightPanelOpen && (
              <button
                type="button"
                className="right-panel-expand-pill"
                onClick={toggleRightPanel}
                title="Expand Findings & Verification Panel"
                aria-label="Expand Findings Panel"
              >
                <ListFilter size={15} />
                <span className="expand-pill-text">FINDINGS</span>
                {result && (
                  <span className="expand-pill-badge">{result.findings.length}</span>
                )}
              </button>
            )}
          </motion.main>
        )}

        {/* AI Assistant Tab View */}
        {activeTab === 'assistant' && (
          <motion.div
            key="assistant"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            style={{ flex: 1, display: 'flex', flexDirection: 'column' }}
          >
            <AssistantView
              currentUser={currentUser}
              onRequireAuth={() => {
                setAuthModalMode('login');
                setShowAuthModal(true);
              }}
              pendingFindingContext={pendingFindingContext}
              onClearPendingFinding={() => setPendingFindingContext(null)}
            />
          </motion.div>
        )}

        {/* Developer Analytics Dashboard */}
        {activeTab === 'dashboard' && (
          <motion.div
            key="dashboard"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            style={{ flex: 1 }}
          >
            <DashboardView
              metrics={metrics}
              loadingMetrics={loadingMetrics}
              onSelectScan={handleSelectPastScan}
              onGoToWorkspace={() => setActiveTab('workspace')}
              onNewAnalysis={handleNewAnalysis}
              onOpenComparison={() => setShowComparisonModal(true)}
              currentUser={currentUser}
              currentFindings={result?.findings || []}
              onSelectFinding={handleSelectFinding}
              onAskAIAboutFinding={handleAskAIAboutFinding}
              health={health}
            />
          </motion.div>
        )}

        {/* Isolated Scan History */}
        {activeTab === 'history' && (
          <motion.div
            key="history"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            style={{ flex: 1 }}
          >
            <HistoryView
              history={history}
              loadingHistory={loadingHistory}
              onSelectScan={handleSelectPastScan}
              onRefresh={loadHistory}
            />
          </motion.div>
        )}

        {/* System Settings & Telemetry */}
        {activeTab === 'settings' && (
          <motion.div
            key="settings"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            style={{ flex: 1 }}
          >
            <SettingsView
              settings={settings}
              loadingSettings={loadingSettings}
              enableRuff={enableRuff}
              setEnableRuff={setEnableRuff}
              enableBandit={enableBandit}
              setEnableBandit={setEnableBandit}
              themePreference={themePreference}
              onThemeChange={handleThemeChange}
              currentUser={currentUser}
              onUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
              onRequireAuth={() => {
                setAuthModalMode('login');
                setShowAuthModal(true);
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Scan Comparison Modal */}
      <ScanComparisonModal
        isOpen={showComparisonModal}
        onClose={() => setShowComparisonModal(false)}
        history={history}
      />

      {/* Auth Modal Overlay — animated with motion + AnimatePresence */}
      <AnimatePresence>
        {showAuthModal && (
          <motion.div
            className="modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setShowAuthModal(false)}
          >
            <motion.div
              className="modal-content auth-modal-box"
              initial={{ opacity: 0, scale: 0.95, y: -20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -20 }}
              transition={{ duration: 0.2, type: 'spring', damping: 25, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="auth-modal-close-row">
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => setShowAuthModal(false)}
                  title="Close"
                >
                  <X size={18} />
                </button>
              </div>
              <AuthView
                onAuthSuccess={handleAuthSuccess}
                onCancel={() => setShowAuthModal(false)}
                initialMode={authModalMode}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Persistent Status / Disclaimer Bar */}
      <footer className="disclaimer-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Info size={14} style={{ color: 'var(--color-amber)', flexShrink: 0 }} />
          <span>
            {result?.disclaimer ||
              'Static AST inspection analyzes code structure without execution. It aids defect detection but cannot guarantee 100% bug-free software.'}
          </span>
        </div>
        <div style={{ whiteSpace: 'nowrap', color: 'var(--text-dim)', fontSize: '0.73rem' }}>
          CodeGuard AI 3.0 · SecureAuth 2FA · Explain. Fix. Verify. · Ruff &amp; Bandit AST
        </div>
      </footer>

      {/* Toast Notification */}
      {toast && (
        <div className={`toast-container toast-${toast.type}`}>
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
};

export default App;
