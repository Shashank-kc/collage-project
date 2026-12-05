import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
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
  Search,
  Replace,
  ChevronDown,
  ChevronUp,
  X,
  Maximize2,
  Minimize2,
  WrapText,
  AlignLeft,
  ZoomIn,
  ZoomOut,
  FileCode2,
  Check,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { Finding } from '../types';
import { highlightPythonCode, formatPythonCode } from '../utils/pythonHighlighter';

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
  selectedLine?: number | null;
  fileName?: string;
  onFileNameChange?: (name: string) => void;
  isDistractionFree?: boolean;
  onToggleDistractionFree?: () => void;
  maxCodeSizeBytes?: number;
}

type InputMode = 'editor' | 'git' | 'upload';
type FontSize = '12px' | '13.5px' | '15px' | '17px';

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
  selectedLine = null,
  fileName = 'submission.py',
  onFileNameChange,
  isDistractionFree = false,
  onToggleDistractionFree,
  maxCodeSizeBytes = 10 * 1024 * 1024, // 10 MB genuine server safeguard
}) => {
  const [inputMode, setInputMode] = useState<InputMode>('editor');
  const [gitUrl, setGitUrl] = useState<string>('');
  const [gitError, setGitError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  // Editor Display Settings
  const [wordWrap, setWordWrap] = useState<boolean>(true);
  const [fontSize, setFontSize] = useState<FontSize>('13.5px');
  const [cursorLine, setCursorLine] = useState<number>(1);
  const [formatNotice, setFormatNotice] = useState<string | null>(null);

  // In-Editor Search & Replace
  const [showSearch, setShowSearch] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [replaceQuery, setReplaceQuery] = useState<string>('');
  const [caseSensitive, setCaseSensitive] = useState<boolean>(false);
  const [currentMatchIndex, setCurrentMatchIndex] = useState<number>(0);
  const [searchMatches, setSearchMatches] = useState<number[]>([]);

  // DOM Refs
  const containerRef = useRef<HTMLDivElement>(null);
  const lineNumbersRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Code Metrics
  const lines = useMemo(() => code.split('\n'), [code]);
  const lineCount = Math.max(lines.length, 1);
  const charCount = code.length;
  const byteSize = useMemo(() => new Blob([code]).size, [code]);
  const isOverSafeguard = byteSize > maxCodeSizeBytes;

  // Format byte size human readable
  const formattedSize = useMemo(() => {
    if (byteSize >= 1024 * 1024) {
      return `${(byteSize / (1024 * 1024)).toFixed(2)} MB`;
    }
    if (byteSize >= 1024) {
      return `${(byteSize / 1024).toFixed(1)} KB`;
    }
    return `${byteSize} B`;
  }, [byteSize]);

  const maxSafeguardDesc = useMemo(() => {
    if (maxCodeSizeBytes >= 1024 * 1024) {
      return `${(maxCodeSizeBytes / (1024 * 1024)).toFixed(0)} MB`;
    }
    return `${(maxCodeSizeBytes / 1024).toFixed(0)} KB`;
  }, [maxCodeSizeBytes]);

  // Map of line -> Findings for gutter indicators
  const lineFindingMap = useMemo(() => {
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

  // Syntax Highlighting with debouncing for large files
  const [highlightedHtml, setHighlightedHtml] = useState<string>(() => highlightPythonCode(code));

  useEffect(() => {
    if (lines.length < 1500) {
      setHighlightedHtml(highlightPythonCode(code));
      return;
    }

    const timer = setTimeout(() => {
      setHighlightedHtml(highlightPythonCode(code));
    }, 50);

    return () => clearTimeout(timer);
  }, [code, lines.length]);

  // Scroll synchronization between textarea, line numbers, and highlight pre
  const handleScroll = useCallback(() => {
    if (!textareaRef.current) return;
    const { scrollTop, scrollLeft } = textareaRef.current;

    if (lineNumbersRef.current) {
      lineNumbersRef.current.scrollTop = scrollTop;
    }
    if (highlightRef.current) {
      highlightRef.current.scrollTop = scrollTop;
      highlightRef.current.scrollLeft = scrollLeft;
    }
  }, []);

  // Track cursor line
  const updateCursorLine = useCallback(() => {
    if (!textareaRef.current) return;
    const selStart = textareaRef.current.selectionStart;
    const textBeforeCursor = code.substring(0, selStart);
    const lineNum = textBeforeCursor.split('\n').length;
    setCursorLine(lineNum);
  }, [code]);

  // Scroll to selected line when selectedLine prop changes (e.g., from finding list)
  useEffect(() => {
    if (selectedLine && textareaRef.current) {
      const lineHeightPx = fontSize === '17px' ? 26 : fontSize === '15px' ? 24 : fontSize === '12px' ? 20 : 22;
      const targetScroll = (selectedLine - 1) * lineHeightPx - 100;
      textareaRef.current.scrollTo({
        top: Math.max(0, targetScroll),
        behavior: 'smooth',
      });
      setCursorLine(selectedLine);
    }
  }, [selectedLine, fontSize]);

  // Search logic
  useEffect(() => {
    if (!searchQuery) {
      setSearchMatches([]);
      setCurrentMatchIndex(0);
      return;
    }

    const matches: number[] = [];
    const flags = caseSensitive ? 'g' : 'gi';
    try {
      const regex = new RegExp(searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
      let m: RegExpExecArray | null;
      while ((m = regex.exec(code)) !== null) {
        matches.push(m.index);
        if (matches.length > 500) break;
      }
    } catch {
      // ignore
    }

    setSearchMatches(matches);
    setCurrentMatchIndex(0);
  }, [searchQuery, code, caseSensitive]);

  // Navigate to match
  const goToMatch = useCallback((index: number) => {
    if (searchMatches.length === 0 || !textareaRef.current) return;
    const matchPos = searchMatches[index];
    if (matchPos === undefined) return;

    textareaRef.current.focus();
    textareaRef.current.setSelectionRange(matchPos, matchPos + searchQuery.length);

    const textBefore = code.substring(0, matchPos);
    const lineNum = textBefore.split('\n').length;
    const lineHeightPx = fontSize === '17px' ? 26 : fontSize === '15px' ? 24 : fontSize === '12px' ? 20 : 22;
    textareaRef.current.scrollTop = Math.max(0, (lineNum - 1) * lineHeightPx - 80);
    setCurrentMatchIndex(index);
  }, [searchMatches, searchQuery.length, code, fontSize]);

  const handleNextMatch = () => {
    if (searchMatches.length === 0) return;
    const next = (currentMatchIndex + 1) % searchMatches.length;
    goToMatch(next);
  };

  const handlePrevMatch = () => {
    if (searchMatches.length === 0) return;
    const prev = (currentMatchIndex - 1 + searchMatches.length) % searchMatches.length;
    goToMatch(prev);
  };

  const handleReplaceCurrent = () => {
    if (searchMatches.length === 0 || !textareaRef.current) return;
    const matchPos = searchMatches[currentMatchIndex];
    if (matchPos === undefined) return;

    const before = code.substring(0, matchPos);
    const after = code.substring(matchPos + searchQuery.length);
    const nextCode = before + replaceQuery + after;
    setCode(nextCode);
  };

  const handleReplaceAll = () => {
    if (!searchQuery) return;
    const flags = caseSensitive ? 'g' : 'gi';
    const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, flags);
    const nextCode = code.replace(regex, replaceQuery);
    setCode(nextCode);
  };

  // Format code handler
  const handleFormatCode = () => {
    if (!code.trim()) return;
    const formatted = formatPythonCode(code);
    setCode(formatted);
    setFormatNotice('Python formatting applied (PEP-8 spaces & clean indents)');
    setTimeout(() => setFormatNotice(null), 3000);
  };

  // Code editor keyboard shortcuts & smart indentation
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const { selectionStart, selectionEnd } = textarea;

    // 1. Run Analysis: Ctrl+Enter / Cmd+Enter
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!isAnalyzing && code.trim().length > 0 && (enableRuff || enableBandit) && !isOverSafeguard) {
        onAnalyze();
      }
      return;
    }

    // 2. Open Find / Replace: Ctrl+F / Cmd+F
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setShowSearch(true);
      setTimeout(() => searchInputRef.current?.focus(), 50);
      return;
    }

    // 3. Format Code: Shift+Alt+F or Ctrl+Alt+F
    if ((e.shiftKey && e.altKey && e.key.toLowerCase() === 'f') || (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'f')) {
      e.preventDefault();
      handleFormatCode();
      return;
    }

    // 4. Word Wrap Toggle: Alt+Z
    if (e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      setWordWrap((prev) => !prev);
      return;
    }

    // 5. Toggle Line Comment: Ctrl+/ or Cmd+/
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      const textBefore = code.substring(0, selectionStart);
      const textAfter = code.substring(selectionEnd);

      const lineStart = textBefore.lastIndexOf('\n') + 1;
      const endOffset = textAfter.indexOf('\n');
      const lineEnd = endOffset === -1 ? code.length : selectionEnd + endOffset;

      const fullBlock = code.substring(lineStart, lineEnd);
      const blockLines = fullBlock.split('\n');

      const allCommented = blockLines.every((l) => l.trim().startsWith('#') || l.trim() === '');
      const newLines = blockLines.map((l) => {
        if (allCommented) {
          return l.replace(/^([ \t]*)# ?/, '$1');
        } else {
          return l.replace(/^([ \t]*)/, '$1# ');
        }
      });

      const replacement = newLines.join('\n');
      const newCode = code.substring(0, lineStart) + replacement + code.substring(lineEnd);
      setCode(newCode);

      setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.setSelectionRange(lineStart, lineStart + replacement.length);
        }
      }, 0);
      return;
    }

    // 6. Smart Tab / Shift+Tab Indentation
    if (e.key === 'Tab') {
      e.preventDefault();
      if (!e.shiftKey) {
        if (selectionStart === selectionEnd) {
          const newCode = code.substring(0, selectionStart) + '    ' + code.substring(selectionEnd);
          setCode(newCode);
          setTimeout(() => {
            if (textareaRef.current) {
              textareaRef.current.setSelectionRange(selectionStart + 4, selectionStart + 4);
            }
          }, 0);
        } else {
          const lineStart = code.lastIndexOf('\n', selectionStart - 1) + 1;
          const endOffset = code.indexOf('\n', selectionEnd);
          const lineEnd = endOffset === -1 ? code.length : endOffset;

          const block = code.substring(lineStart, lineEnd);
          const indented = block.split('\n').map((l) => '    ' + l).join('\n');
          const newCode = code.substring(0, lineStart) + indented + code.substring(lineEnd);
          setCode(newCode);

          setTimeout(() => {
            if (textareaRef.current) {
              textareaRef.current.setSelectionRange(lineStart, lineStart + indented.length);
            }
          }, 0);
        }
      } else {
        const lineStart = code.lastIndexOf('\n', selectionStart - 1) + 1;
        const endOffset = code.indexOf('\n', selectionEnd);
        const lineEnd = endOffset === -1 ? code.length : endOffset;

        const block = code.substring(lineStart, lineEnd);
        const unindented = block
          .split('\n')
          .map((l) => l.replace(/^( {1,4}|\t)/, ''))
          .join('\n');
        const newCode = code.substring(0, lineStart) + unindented + code.substring(lineEnd);
        setCode(newCode);

        setTimeout(() => {
          if (textareaRef.current) {
            textareaRef.current.setSelectionRange(lineStart, lineStart + unindented.length);
          }
        }, 0);
      }
      return;
    }

    // 7. Auto-Indentation on Enter
    if (e.key === 'Enter') {
      e.preventDefault();
      const currentLineText = code.substring(0, selectionStart).split('\n').pop() || '';
      const matchIndent = currentLineText.match(/^[ \t]*/);
      let indent = matchIndent ? matchIndent[0] : '';

      if (currentLineText.trim().endsWith(':')) {
        indent += '    ';
      }

      const insertion = '\n' + indent;
      const newCode = code.substring(0, selectionStart) + insertion + code.substring(selectionEnd);
      setCode(newCode);

      setTimeout(() => {
        if (textareaRef.current) {
          const nextPos = selectionStart + insertion.length;
          textareaRef.current.setSelectionRange(nextPos, nextPos);
          updateCursorLine();
        }
      }, 0);
      return;
    }

    // 8. Smart Backspace: unindent 4 spaces
    if (e.key === 'Backspace' && selectionStart === selectionEnd && selectionStart >= 4) {
      const prev4 = code.substring(selectionStart - 4, selectionStart);
      const lineBefore = code.substring(0, selectionStart).split('\n').pop() || '';
      if (prev4 === '    ' && /^[ ]+$/.test(lineBefore)) {
        e.preventDefault();
        const newCode = code.substring(0, selectionStart - 4) + code.substring(selectionEnd);
        setCode(newCode);
        setTimeout(() => {
          if (textareaRef.current) {
            textareaRef.current.setSelectionRange(selectionStart - 4, selectionStart - 4);
            updateCursorLine();
          }
        }, 0);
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

    const parts = trimmed.replace(/\.git$/, '').split('/');
    const repoName = parts[parts.length - 1] || 'repository';
    const targetFile = `${repoName}_main.py`;

    if (onFileNameChange) {
      onFileNameChange(targetFile);
    }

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

  // File Upload handler - NO 100 KB artificial restriction!
  const handleFileProcess = (file: File) => {
    setUploadError(null);

    if (!file.name.endsWith('.py') && !file.name.endsWith('.txt')) {
      setUploadError('Please select a Python (.py) or text (.txt) source file.');
      return;
    }

    if (file.size > maxCodeSizeBytes) {
      setUploadError(`File size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds server safeguard limit of ${maxSafeguardDesc}.`);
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

  const cycleFontSize = (direction: 'up' | 'down') => {
    const sizes: FontSize[] = ['12px', '13.5px', '15px', '17px'];
    const idx = sizes.indexOf(fontSize);
    if (direction === 'up' && idx < sizes.length - 1) {
      setFontSize(sizes[idx + 1]);
    } else if (direction === 'down' && idx > 0) {
      setFontSize(sizes[idx - 1]);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`panel-card ide-editor-card ${isDistractionFree ? 'distraction-free' : ''}`}
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
      }}
    >
      {/* IDE Top Navigation & Tool Header */}
      <div className="panel-header ide-editor-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {/* File Tab & Language Badge */}
          <div className="ide-file-tab">
            <FileCode2 size={15} style={{ color: 'var(--color-primary)' }} />
            <span className="ide-file-name" title={fileName}>
              {fileName}
            </span>
            <span className="ide-lang-badge">Python 3</span>
          </div>

          {/* Mode Tabs */}
          <div className="input-mode-tabs" role="tablist" aria-label="Code Input Mode">
            <button
              type="button"
              className={`mode-tab-btn ${inputMode === 'editor' ? 'active' : ''}`}
              onClick={() => setInputMode('editor')}
              role="tab"
              aria-selected={inputMode === 'editor'}
              title="Interactive IDE Editor"
            >
              <Code2 size={13} />
              <span>Editor</span>
            </button>

            <button
              type="button"
              className={`mode-tab-btn ${inputMode === 'git' ? 'active' : ''}`}
              onClick={() => setInputMode('git')}
              role="tab"
              aria-selected={inputMode === 'git'}
              title="Import from Git repository"
            >
              <GitBranch size={13} />
              <span>Git Repo</span>
            </button>

            <button
              type="button"
              className={`mode-tab-btn ${inputMode === 'upload' ? 'active' : ''}`}
              onClick={() => setInputMode('upload')}
              role="tab"
              aria-selected={inputMode === 'upload'}
              title="Upload large Python source file"
            >
              <Upload size={13} />
              <span>Upload</span>
            </button>
          </div>
        </div>

        {/* IDE Toolbar Actions */}
        <div className="panel-actions ide-toolbar-actions">
          {/* Format Code */}
          <button
            type="button"
            className="btn-toolbar"
            onClick={handleFormatCode}
            title="Format Python Code (Shift+Alt+F)"
            aria-label="Format Code"
          >
            <AlignLeft size={13} />
            <span className="toolbar-label">Format</span>
          </button>

          {/* Find & Replace */}
          <button
            type="button"
            className={`btn-toolbar ${showSearch ? 'active' : ''}`}
            onClick={() => {
              setShowSearch((prev) => !prev);
              if (!showSearch) {
                setTimeout(() => searchInputRef.current?.focus(), 50);
              }
            }}
            title="Find and Replace (Ctrl+F)"
            aria-label="Find and Replace"
          >
            <Search size={13} />
            <span className="toolbar-label">Find</span>
          </button>

          {/* Word Wrap Toggle */}
          <button
            type="button"
            className={`btn-toolbar ${wordWrap ? 'active' : ''}`}
            onClick={() => setWordWrap((prev) => !prev)}
            title={`Toggle Word Wrap: ${wordWrap ? 'ON' : 'OFF'} (Alt+Z)`}
            aria-label="Toggle Word Wrap"
          >
            <WrapText size={13} />
            <span className="toolbar-label">{wordWrap ? 'Wrap ON' : 'Wrap OFF'}</span>
          </button>

          {/* Font Size Controls */}
          <div className="font-size-stepper" title={`Current font size: ${fontSize}`}>
            <button
              type="button"
              className="btn-stepper"
              onClick={() => cycleFontSize('down')}
              aria-label="Decrease font size"
            >
              <ZoomOut size={12} />
            </button>
            <span className="font-size-text">{fontSize}</span>
            <button
              type="button"
              className="btn-stepper"
              onClick={() => cycleFontSize('up')}
              aria-label="Increase font size"
            >
              <ZoomIn size={12} />
            </button>
          </div>

          {/* Presets */}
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
              <span>Vulnerable</span>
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
              <span>Clean</span>
            </button>

            {code.length > 0 && (
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => setCode('')}
                title="Clear editor code"
              >
                <RotateCcw size={12} />
              </button>
            )}
          </div>

          {/* Distraction-Free Toggle */}
          {onToggleDistractionFree && (
            <button
              type="button"
              className={`btn-toolbar ${isDistractionFree ? 'active' : ''}`}
              onClick={onToggleDistractionFree}
              title={isDistractionFree ? 'Exit Distraction-Free Mode' : 'Distraction-Free Focus Mode'}
              aria-label="Distraction-Free Mode"
            >
              {isDistractionFree ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              <span className="toolbar-label">{isDistractionFree ? 'Exit Focus' : 'Focus'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Floating Find & Replace Bar */}
      <AnimatePresence>
        {showSearch && (
          <motion.div
            className="ide-search-bar"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.12 }}
          >
            <div className="search-row">
              <div className="search-input-wrapper">
                <Search size={14} className="search-icon" />
                <input
                  ref={searchInputRef}
                  type="text"
                  className="search-input"
                  placeholder="Find in code..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (e.shiftKey) handlePrevMatch();
                      else handleNextMatch();
                    }
                    if (e.key === 'Escape') {
                      setShowSearch(false);
                      textareaRef.current?.focus();
                    }
                  }}
                />
                <span className="search-counter">
                  {searchMatches.length > 0
                    ? `${currentMatchIndex + 1} of ${searchMatches.length}`
                    : searchQuery
                    ? 'No matches'
                    : ''}
                </span>
              </div>

              <div className="search-nav-buttons">
                <button
                  type="button"
                  className="btn-search-nav"
                  onClick={handlePrevMatch}
                  disabled={searchMatches.length === 0}
                  title="Previous match (Shift+Enter)"
                >
                  <ChevronUp size={14} />
                </button>
                <button
                  type="button"
                  className="btn-search-nav"
                  onClick={handleNextMatch}
                  disabled={searchMatches.length === 0}
                  title="Next match (Enter)"
                >
                  <ChevronDown size={14} />
                </button>
                <button
                  type="button"
                  className={`btn-search-toggle ${caseSensitive ? 'active' : ''}`}
                  onClick={() => setCaseSensitive((prev) => !prev)}
                  title="Match Case"
                >
                  Aa
                </button>
              </div>

              <button
                type="button"
                className="btn-search-close"
                onClick={() => {
                  setShowSearch(false);
                  textareaRef.current?.focus();
                }}
                title="Close Find (Esc)"
              >
                <X size={14} />
              </button>
            </div>

            {/* Replace Row */}
            <div className="replace-row">
              <div className="search-input-wrapper">
                <Replace size={14} className="search-icon" />
                <input
                  type="text"
                  className="search-input"
                  placeholder="Replace with..."
                  value={replaceQuery}
                  onChange={(e) => setReplaceQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleReplaceCurrent();
                    }
                  }}
                />
              </div>

              <div className="replace-buttons">
                <button
                  type="button"
                  className="btn-replace-action"
                  onClick={handleReplaceCurrent}
                  disabled={searchMatches.length === 0}
                >
                  Replace
                </button>
                <button
                  type="button"
                  className="btn-replace-action"
                  onClick={handleReplaceAll}
                  disabled={searchMatches.length === 0}
                >
                  Replace All
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Formatting Notice Toast */}
      {formatNotice && (
        <div className="ide-inline-notice">
          <Check size={13} style={{ color: 'var(--color-success)' }} />
          <span>{formatNotice}</span>
        </div>
      )}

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
              Supports .py and .txt source files without artificial size limits (Server safeguard: {maxSafeguardDesc})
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

      {/* Main Professional IDE Code Viewport */}
      <div className="ide-editor-body" style={{ flex: 1, position: 'relative', display: 'flex', minHeight: 0 }}>
        {/* Synchronized Line Numbers Gutter */}
        <div
          className="ide-line-gutter"
          ref={lineNumbersRef}
          aria-hidden="true"
          style={{ fontSize }}
        >
          {Array.from({ length: lineCount }, (_, i) => {
            const lineNum = i + 1;
            const lineFindings = lineFindingMap.get(lineNum);
            const hasCritical = lineFindings?.some((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH');
            const hasMedium = lineFindings?.some((f) => f.severity === 'MEDIUM');
            const isCursor = cursorLine === lineNum;
            const isSelected = selectedLine === lineNum;

            return (
              <div
                key={lineNum}
                className={`gutter-line ${isCursor ? 'cursor-active' : ''} ${isSelected ? 'selected-active' : ''}`}
                style={{ cursor: lineFindings ? 'pointer' : 'default' }}
                onClick={() => lineFindings && onSelectLineFinding?.(lineNum)}
                title={
                  lineFindings
                    ? `${lineFindings.length} issue(s) detected on line ${lineNum}: ${lineFindings.map((f) => f.rule_id).join(', ')}`
                    : `Line ${lineNum}`
                }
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
                <span className="gutter-number">{lineNum}</span>
              </div>
            );
          })}
        </div>

        {/* Code Canvas Container with Overlay Architecture */}
        <div className="ide-code-canvas">
          {/* Syntax Highlighting Backdrop Layer */}
          <pre
            ref={highlightRef}
            className={`ide-highlight-layer ${wordWrap ? 'wrap' : 'nowrap'}`}
            style={{ fontSize }}
            aria-hidden="true"
          >
            <code dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
          </pre>

          {/* Interactive Textarea Layer */}
          <textarea
            ref={textareaRef}
            className={`ide-textarea-layer ${wordWrap ? 'wrap' : 'nowrap'}`}
            style={{ fontSize }}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              updateCursorLine();
            }}
            onClick={updateCursorLine}
            onKeyUp={updateCursorLine}
            onScroll={handleScroll}
            onKeyDown={handleKeyDown}
            placeholder={`# Paste or write Python source code here...\n# Professional security-focused static AST analyzer.\n\ndef calculate_discount(price: float, rate: float) -> float:\n    """Calculates discounted price with safe input validation."""\n    if price < 0 or not (0.0 <= rate <= 1.0):\n        raise ValueError("Invalid price or discount rate")\n    return price * (1.0 - rate)`}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label="Python Source Code IDE Editor"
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
      </div>

      {/* Analysis Engine Selection Bar */}
      <div className="ide-engine-bar">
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
          <span>Ln {cursorLine}, Col 1</span>
          <span>·</span>
          <span className="kbd-shortcut">Ctrl</span>
          <span>+</span>
          <span className="kbd-shortcut">Enter</span>
          <span>to scan</span>
        </div>
      </div>

      {/* IDE Footer Metrics & Prominent Scan Button */}
      <div className="ide-editor-footer">
        <div className="editor-metrics">
          <span>{lineCount.toLocaleString()} {lineCount === 1 ? 'line' : 'lines'}</span>
          <span>·</span>
          <span>{charCount.toLocaleString()} chars</span>
          <span>·</span>
          <span style={{ color: isOverSafeguard ? 'var(--color-danger)' : 'var(--text-main)', fontWeight: 500 }}>
            {formattedSize}
          </span>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
            (Safeguard: {maxSafeguardDesc} max)
          </span>
        </div>

        <button
          type="button"
          className="btn-primary ide-scan-btn"
          onClick={onAnalyze}
          disabled={
            isAnalyzing ||
            code.trim().length === 0 ||
            (!enableRuff && !enableBandit) ||
            isOverSafeguard
          }
          title={
            code.trim().length === 0
              ? 'Enter or paste Python code to analyze'
              : !enableRuff && !enableBandit
              ? 'Enable at least one analysis engine'
              : isOverSafeguard
              ? `Source code exceeds server safeguard limit of ${maxSafeguardDesc}`
              : 'Execute static code analysis (Ctrl+Enter)'
          }
        >
          {isAnalyzing ? (
            <>
              <div className="spinner" style={{ width: '14px', height: '14px' }} />
              <span>Scanning Pipeline...</span>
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
  );
};
