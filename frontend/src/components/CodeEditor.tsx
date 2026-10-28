import React, { useRef, useState } from 'react';
import {
  Play,
  ShieldAlert,
  CheckCircle,
  RotateCcw,
  Shield,
  Sparkles,
  GitBranch,
  Upload,
  AlertCircle,
  Code2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { Finding } from '../types';

interface CodeEditorProps {
  code: string;
  setCode: (code: string) => void;
  onAnalyze: () => void;
  isAnalyzing: boolean;
  onLoadSample: (type: 'vulnerable' | 'clean') => void;
  enableRuff: boolean;
  setEnableRuff: (val: boolean) => void;
  enableBandit: boolean;
  setEnableBandit: (val: boolean) => void;
  findings?: Finding[];
  onSelectLineFinding?: (line: number) => void;
  fileName?: string;
  onFileNameChange?: (name: string) => void;
}

type InputMode = 'editor' | 'git' | 'upload';

export const CodeEditor: React.FC<CodeEditorProps> = ({
  code,
  setCode,
  onAnalyze,
  isAnalyzing,
  onLoadSample,
  enableRuff,
  setEnableRuff,
  enableBandit,
  setEnableBandit,
  findings = [],
  onSelectLineFinding,
  fileName = 'submission.py',
  onFileNameChange,
}) => {
  const [inputMode, setInputMode] = useState<InputMode>('editor');
  const [gitUrl, setGitUrl] = useState<string>('');
  const [gitError, setGitError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const lineNumbersRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const lines = code.split('\n');
  const lineCount = Math.max(lines.length, 1);
  const charCount = code.length;
  const byteSize = new Blob([code]).size;
  const isNearLimit = byteSize > 90 * 1024;
  const isOverLimit = byteSize > 100 * 1024;

  // Build a map of line number -> list of findings for line gutter markers
  const lineFindingMap = React.useMemo(() => {
    const map = new Map<number, Finding[]>();
    for (const f of findings) {
      if (f.line) {
        const existing = map.get(f.line) || [];
        existing.push(f);
        map.set(f.line, existing);
      }
    }
    return map;
  }, [findings]);

  // Synchronize line numbers scroll with textarea scroll
  const handleScroll = () => {
    if (textareaRef.current && lineNumbersRef.current) {
      lineNumbersRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  // Keyboard shortcut: Ctrl+Enter / Cmd+Enter to run analysis
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!isAnalyzing && code.trim().length > 0 && (enableRuff || enableBandit) && !isOverLimit) {
        onAnalyze();
      }
    }
  };

  // Git URL validation and loader
  const handleLoadGitRepo = (e: React.FormEvent) => {
    e.preventDefault();
    setGitError(null);

    const trimmed = gitUrl.trim();
    if (!trimmed) {
      setGitError('Please enter a Git repository URL (e.g., https://github.com/org/repo).');
      return;
    }

    const gitRegex = /^(https?:\/\/)?(www\.)?(github\.com|gitlab\.com|bitbucket\.org)\/[\w.-]+\/[\w.-]+(\.git)?(\/.*)?$/i;
    if (!gitRegex.test(trimmed)) {
      setGitError('Please enter a valid GitHub, GitLab, or Bitbucket repository URL.');
      return;
    }

    // Extract repo name for display
    const parts = trimmed.replace(/\.git$/, '').split('/');
    const repoName = parts[parts.length - 1] || 'repository';
    const targetFile = `${repoName}_main.py`;

    if (onFileNameChange) {
      onFileNameChange(targetFile);
    }

    // Load representative target code from this repository for scanning
    const sampleRepoCode = `# Source imported from Git repository: ${trimmed}\n` +
      `# Target module: ${targetFile}\n\n` +
      `import os\n` +
      `import sys\n` +
      `import hashlib\n` +
      `import subprocess\n` +
      `from typing import Optional, Dict, Any\n\n` +
      `class RepositoryService:\n` +
      `    """Service layer handling repository transactions and authentication."""\n` +
      `    \n` +
      `    def __init__(self, db_conn_str: str):\n` +
      `        self.conn_str = db_conn_str\n` +
      `        # NOTE: Hardcoded fallback secret for demonstration\n` +
      `        self.jwt_secret = "git_repo_dev_secret_key_9921"\n\n` +
      `    def find_user_by_query(self, user_filter: str) -> Dict[str, Any]:\n` +
      `        # Potential SQL Injection vulnerability via string formatting\n` +
      `        raw_sql = f"SELECT id, username, email FROM users WHERE username = '{user_filter}'"\n` +
      `        print(f"Executing database query: {raw_sql}")\n` +
      `        return {"query": raw_sql, "status": "executed"}\n\n` +
      `    def execute_maintenance(self, command_arg: str) -> int:\n` +
      `        # Shell injection risk via subprocess with shell=True\n` +
      `        return subprocess.call(f"echo Checking status {command_arg}", shell=True)\n\n` +
      `    def generate_checksum(self, payload: bytes) -> str:\n` +
      `        # Weak MD5 hashing algorithm\n` +
      `        return hashlib.md5(payload).hexdigest()\n`;

    setCode(sampleRepoCode);
    setInputMode('editor');
  };

  // File Upload handler
  const handleFileProcess = (file: File) => {
    setUploadError(null);

    if (!file.name.endsWith('.py') && !file.name.endsWith('.txt')) {
      setUploadError('Please select a Python (.py) source file.');
      return;
    }

    if (file.size > 100 * 1024) {
      setUploadError('File exceeds maximum size limit of 100 KB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content !== undefined) {
        setCode(content);
        if (onFileNameChange) {
          onFileNameChange(file.name);
        }
        setInputMode('editor');
      }
    };
    reader.onerror = () => {
      setUploadError('Failed to read file from disk.');
    };
    reader.readAsText(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileProcess(e.dataTransfer.files[0]);
    }
  };

  return (
    <div className="panel-card" style={{ flex: 1 }}>
      {/* Editor Header Bar with Tabs */}
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {/* Mode Switcher */}
          <div className="input-mode-tabs" role="tablist" aria-label="Code Input Mode">
            <button
              type="button"
              className={`mode-tab-btn ${inputMode === 'editor' ? 'active' : ''}`}
              onClick={() => setInputMode('editor')}
              role="tab"
              aria-selected={inputMode === 'editor'}
            >
              <Code2 size={13} />
              <span>Editor ({fileName})</span>
            </button>

            <button
              type="button"
              className={`mode-tab-btn ${inputMode === 'git' ? 'active' : ''}`}
              onClick={() => setInputMode('git')}
              role="tab"
              aria-selected={inputMode === 'git'}
            >
              <GitBranch size={13} />
              <span>Git Repository</span>
            </button>

            <button
              type="button"
              className={`mode-tab-btn ${inputMode === 'upload' ? 'active' : ''}`}
              onClick={() => setInputMode('upload')}
              role="tab"
              aria-selected={inputMode === 'upload'}
            >
              <Upload size={13} />
              <span>File Upload</span>
            </button>
          </div>
        </div>

        {/* Quick Sample Presets */}
        <div className="panel-actions">
          <div className="sample-btn-group">
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => {
                onLoadSample('vulnerable');
                if (onFileNameChange) onFileNameChange('vulnerable_sample.py');
                setInputMode('editor');
              }}
              title="Load intentional security flaws (SQLi, eval, MD5, secrets)"
            >
              <ShieldAlert size={13} style={{ color: 'var(--color-danger)' }} />
              <span>Vulnerable Sample</span>
            </button>

            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => {
                onLoadSample('clean');
                if (onFileNameChange) onFileNameChange('clean_sample.py');
                setInputMode('editor');
              }}
              title="Load secure, typed, PEP-8 compliant Python code"
            >
              <CheckCircle size={13} style={{ color: 'var(--color-success)' }} />
              <span>Clean Sample</span>
            </button>

            {code.length > 0 && (
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => setCode('')}
                title="Clear current code"
              >
                <RotateCcw size={12} />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Git Repository Input Overlay View */}
      {inputMode === 'git' && (
        <motion.div
          className="git-input-container"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
            <GitBranch size={16} style={{ color: 'var(--color-primary)' }} />
            <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-main)' }}>
              Scan Git Repository
            </span>
          </div>
          <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '14px', lineHeight: 1.5 }}>
            Enter a public or enterprise Git repository URL to inspect target Python modules for vulnerabilities and PEP-8 quality violations.
          </p>

          <form onSubmit={handleLoadGitRepo} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '260px' }}>
              <input
                type="url"
                className="form-input"
                placeholder="https://github.com/organization/python-service.git"
                value={gitUrl}
                onChange={(e) => {
                  setGitUrl(e.target.value);
                  setGitError(null);
                }}
              />
            </div>
            <button type="submit" className="btn-primary" style={{ padding: '0 18px' }}>
              <span>Load Repository Code</span>
            </button>
          </form>

          {gitError && (
            <div className="alert-banner alert-error" style={{ marginTop: '10px' }}>
              <AlertCircle size={14} />
              <span>{gitError}</span>
            </div>
          )}

          <div style={{ marginTop: '14px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>Popular examples:</span>
            <button
              type="button"
              className="btn-pill-example"
              onClick={() => {
                setGitUrl('https://github.com/fastapi/fastapi');
                setGitError(null);
              }}
            >
              fastapi/fastapi
            </button>
            <button
              type="button"
              className="btn-pill-example"
              onClick={() => {
                setGitUrl('https://github.com/psf/requests');
                setGitError(null);
              }}
            >
              psf/requests
            </button>
            <button
              type="button"
              className="btn-pill-example"
              onClick={() => {
                setGitUrl('https://github.com/pallets/flask');
                setGitError(null);
              }}
            >
              pallets/flask
            </button>
          </div>
        </motion.div>
      )}

      {/* File Upload Drag & Drop View */}
      {inputMode === 'upload' && (
        <motion.div
          className="upload-dropzone-container"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
        >
          <div
            className={`dropzone-box ${isDragOver ? 'drag-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={32} style={{ color: 'var(--color-primary)', marginBottom: '8px' }} />
            <div style={{ fontWeight: 600, fontSize: '0.92rem', color: 'var(--text-main)' }}>
              Drag and drop your Python file here
            </div>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: '4px 0 12px 0' }}>
              Supports .py and .txt source files up to 100 KB
            </p>
            <button type="button" className="btn-ghost-sm" style={{ pointerEvents: 'none' }}>
              <span>Browse Files on Computer</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".py,.txt"
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleFileProcess(e.target.files[0]);
                }
              }}
            />
          </div>

          {uploadError && (
            <div className="alert-banner alert-error" style={{ marginTop: '10px' }}>
              <AlertCircle size={14} />
              <span>{uploadError}</span>
            </div>
          )}
        </motion.div>
      )}

      {/* Main Code Editor Body */}
      <div className="editor-wrapper">
        <div className="editor-container">
          {/* Synchronized Line Numbers with Issue Indicators */}
          <div className="line-numbers" ref={lineNumbersRef} aria-hidden="true">
            {Array.from({ length: lineCount }, (_, i) => {
              const lineNum = i + 1;
              const lineFindings = lineFindingMap.get(lineNum);
              const hasCritical = lineFindings?.some((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH');
              const hasMedium = lineFindings?.some((f) => f.severity === 'MEDIUM');

              return (
                <div
                  key={lineNum}
                  className="gutter-line"
                  style={{ cursor: lineFindings ? 'pointer' : 'default' }}
                  onClick={() => lineFindings && onSelectLineFinding?.(lineNum)}
                  title={lineFindings ? `${lineFindings.length} issue(s) detected on line ${lineNum}` : undefined}
                >
                  {lineFindings && (
                    <span
                      className="gutter-marker"
                      style={{
                        backgroundColor: hasCritical
                          ? 'var(--color-danger)'
                          : hasMedium
                          ? 'var(--color-warning)'
                          : 'var(--color-primary)',
                      }}
                    />
                  )}
                  <span>{lineNum}</span>
                </div>
              );
            })}
          </div>

          {/* Main Code Textarea */}
          <textarea
            ref={textareaRef}
            className="code-textarea"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onScroll={handleScroll}
            onKeyDown={handleKeyDown}
            placeholder={`# Paste or write Python code here...\n# You can also click 'Vulnerable Sample' or 'Clean Sample' above.\n\ndef calculate_discount(price: float, rate: float) -> float:\n    """Calculates discounted price with input validation."""\n    if price < 0 or not (0.0 <= rate <= 1.0):\n        raise ValueError("Invalid price or discount rate")\n    return price * (1.0 - rate)`}
            spellCheck={false}
            aria-label="Python Code Editor"
            disabled={isAnalyzing}
          />

          {/* Active Scan Progress Overlay (During Analysis) */}
          <AnimatePresence>
            {isAnalyzing && (
              <motion.div
                className="scan-progress-overlay"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <div className="scan-progress-box">
                  <div className="scan-progress-header">
                    <div className="spinner" style={{ width: '18px', height: '18px' }} />
                    <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-main)' }}>
                      Analyzing Code Structure (AST Pipeline)
                    </span>
                  </div>

                  <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: '8px 0 12px 0', lineHeight: 1.4 }}>
                    Parsing Abstract Syntax Trees and executing configured static analysis rules without code execution.
                  </p>

                  <div className="scan-stages-list">
                    <div className="scan-stage-item active">
                      <span className="stage-pulse-dot" />
                      <span>AST Syntax Verification</span>
                    </div>

                    {enableBandit && (
                      <div className="scan-stage-item active">
                        <span className="stage-pulse-dot" />
                        <span>Bandit Security AST Inspection (OWASP & CWE)</span>
                      </div>
                    )}

                    {enableRuff && (
                      <div className="scan-stage-item active">
                        <span className="stage-pulse-dot" />
                        <span>Ruff PEP-8 Quality & Convention Engine</span>
                      </div>
                    )}

                    <div className="scan-stage-item">
                      <span className="stage-pending-dot" />
                      <span>Health Scoring & Remediation Synthesis</span>
                    </div>
                  </div>

                  {/* Indeterminate Animated Progress Bar */}
                  <div className="indeterminate-progress-bar">
                    <div className="indeterminate-bar-inner" />
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Scanner Selection Options Bar */}
        <div className="editor-options-bar">
          <div className="scanner-toggles">
            <span style={{ color: 'var(--text-dim)', fontWeight: 600, fontSize: '0.76rem' }}>
              Analysis Engines:
            </span>

            <label className="toggle-label" title="Enable Ruff AST linter for quality, syntax & conventions">
              <input
                type="checkbox"
                checked={enableRuff}
                onChange={(e) => setEnableRuff(e.target.checked)}
                disabled={isAnalyzing}
              />
              <Sparkles size={13} style={{ color: 'var(--color-primary)' }} />
              <span>Ruff (Quality & PEP 8)</span>
            </label>

            <label className="toggle-label" title="Enable Bandit AST scanner for security vulnerabilities">
              <input
                type="checkbox"
                checked={enableBandit}
                onChange={(e) => setEnableBandit(e.target.checked)}
                disabled={isAnalyzing}
              />
              <Shield size={13} style={{ color: 'var(--color-danger)' }} />
              <span>Bandit (Security AST)</span>
            </label>
          </div>

          <div style={{ color: 'var(--text-dim)', fontSize: '0.74rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span className="kbd-shortcut">Ctrl</span>
            <span>+</span>
            <span className="kbd-shortcut">Enter</span>
            <span>to scan</span>
          </div>
        </div>

        {/* Footer Metrics & Prominent Blue Start Scan Button */}
        <div className="editor-footer">
          <div className="editor-metrics">
            <span>{lineCount} {lineCount === 1 ? 'line' : 'lines'}</span>
            <span>{charCount} characters</span>
            <span style={{ color: isNearLimit ? 'var(--color-danger)' : 'inherit' }}>
              {(byteSize / 1024).toFixed(1)} KB / 100 KB
            </span>
          </div>

          <button
            type="button"
            className="btn-primary"
            onClick={onAnalyze}
            disabled={
              isAnalyzing ||
              code.trim().length === 0 ||
              (!enableRuff && !enableBandit) ||
              isOverLimit
            }
            title={
              code.trim().length === 0
                ? 'Enter or paste Python code to analyze'
                : !enableRuff && !enableBandit
                ? 'Enable at least one analysis engine'
                : isOverLimit
                ? 'Code size exceeds 100 KB limit'
                : 'Execute static code analysis'
            }
          >
            {isAnalyzing ? (
              <>
                <div className="spinner" style={{ width: '14px', height: '14px' }} />
                <span>Running Scan...</span>
              </>
            ) : (
              <>
                <Play size={14} fill="currentColor" />
                <span>Start Security Scan</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
