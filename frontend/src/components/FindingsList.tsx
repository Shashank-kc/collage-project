import React, { useState, useMemo } from 'react';
import type { Finding, FindingSeverity, ScannerTelemetry } from '../types';
import {
  Shield,
  Sparkles,
  CheckCircle2,
  Code2,
  AlertCircle,
  AlertTriangle,
  Search,
  ArrowUpDown,
  Wrench,
  ChevronRight,
  Bot,
  ShieldAlert,
  Info,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';

interface FindingsListProps {
  findings: Finding[];
  scanners?: ScannerTelemetry[];
  hasScanned: boolean;
  selectedLine?: number | null;
  onSelectFinding?: (finding: Finding) => void;
  selectedFindingId?: string | null;
  onAskAIAboutFinding?: (finding: Finding) => void;
}

type FilterCategory = 'all' | 'security' | 'quality' | 'high_critical' | 'medium' | 'low';
type SortOption = 'line' | 'severity' | 'tool';

const SEVERITY_WEIGHT: Record<FindingSeverity, number> = {
  CRITICAL: 5,
  HIGH: 4,
  MEDIUM: 3,
  LOW: 2,
  INFO: 1,
};

// Render accessible severity indicator combining icon + text
export const renderSeverityBadge = (severity: FindingSeverity) => {
  switch (severity) {
    case 'CRITICAL':
      return (
        <span className="severity-badge sev-CRITICAL" title="Critical Security Vulnerability">
          <ShieldAlert size={12} aria-hidden="true" />
          <span>CRITICAL</span>
        </span>
      );
    case 'HIGH':
      return (
        <span className="severity-badge sev-HIGH" title="High Severity Defect">
          <AlertTriangle size={12} aria-hidden="true" />
          <span>HIGH</span>
        </span>
      );
    case 'MEDIUM':
      return (
        <span className="severity-badge sev-MEDIUM" title="Medium Severity Finding">
          <AlertCircle size={12} aria-hidden="true" />
          <span>MEDIUM</span>
        </span>
      );
    case 'LOW':
      return (
        <span className="severity-badge sev-LOW" title="Low Severity Finding">
          <CheckCircle2 size={12} aria-hidden="true" />
          <span>LOW</span>
        </span>
      );
    case 'INFO':
    default:
      return (
        <span className="severity-badge sev-INFO" title="Informational Finding">
          <Info size={12} aria-hidden="true" />
          <span>INFO</span>
        </span>
      );
  }
};

export const FindingsList: React.FC<FindingsListProps> = ({
  findings,
  scanners = [],
  hasScanned,
  selectedLine,
  onSelectFinding,
  selectedFindingId,
  onAskAIAboutFinding,
}) => {
  const [activeFilter, setActiveFilter] = useState<FilterCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortOption>('line');

  const securityCount = findings.filter((f) => f.category === 'security').length;
  const qualityCount = findings.filter(
    (f) => f.category === 'quality' || f.category === 'style' || f.category === 'syntax'
  ).length;
  const highCriticalCount = findings.filter(
    (f) => f.severity === 'CRITICAL' || f.severity === 'HIGH'
  ).length;
  const mediumCount = findings.filter((f) => f.severity === 'MEDIUM').length;
  const lowCount = findings.filter((f) => f.severity === 'LOW' || f.severity === 'INFO').length;

  const filteredAndSortedFindings = useMemo(() => {
    let result = findings.filter((f) => {
      // Line filter from gutter
      if (selectedLine && f.line !== selectedLine) {
        return false;
      }

      // Category / Severity filter
      if (activeFilter === 'security' && f.category !== 'security') return false;
      if (
        activeFilter === 'quality' &&
        f.category !== 'quality' &&
        f.category !== 'style' &&
        f.category !== 'syntax'
      ) {
        return false;
      }
      if (activeFilter === 'high_critical' && f.severity !== 'CRITICAL' && f.severity !== 'HIGH') {
        return false;
      }
      if (activeFilter === 'medium' && f.severity !== 'MEDIUM') {
        return false;
      }
      if (activeFilter === 'low' && f.severity !== 'LOW' && f.severity !== 'INFO') {
        return false;
      }

      // Text search
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchRule = f.rule_id.toLowerCase().includes(query);
        const matchMsg = f.message.toLowerCase().includes(query);
        const matchSnippet = f.code_snippet?.toLowerCase().includes(query) || false;
        if (!matchRule && !matchMsg && !matchSnippet) {
          return false;
        }
      }

      return true;
    });

    // Sorting
    result.sort((a, b) => {
      if (sortBy === 'severity') {
        const weightA = SEVERITY_WEIGHT[a.severity] || 0;
        const weightB = SEVERITY_WEIGHT[b.severity] || 0;
        return weightB - weightA;
      }
      if (sortBy === 'tool') {
        return a.tool.localeCompare(b.tool);
      }
      // Default: line number ascending
      const lineA = a.line ?? 999999;
      const lineB = b.line ?? 999999;
      return lineA - lineB;
    });

    return result;
  }, [findings, selectedLine, activeFilter, searchQuery, sortBy]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Scanner Telemetry Chips */}
      {hasScanned && scanners.length > 0 && (
        <div className="telemetry-bar">
          <span style={{ fontWeight: 600, color: 'var(--text-muted)' }}>Engines:</span>
          {scanners.map((s) => (
            <div key={s.name} className="telemetry-chip">
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  backgroundColor:
                    s.status === 'completed'
                      ? 'var(--color-success)'
                      : s.status === 'timed_out' || s.status === 'failed'
                      ? 'var(--color-danger)'
                      : 'var(--text-dim)',
                }}
              />
              <strong style={{ textTransform: 'capitalize' }}>{s.name}</strong>
              <span>
                {s.status === 'disabled'
                  ? 'Disabled'
                  : s.status === 'timed_out'
                  ? 'Timed Out'
                  : s.status === 'failed'
                  ? 'Failed'
                  : `${s.duration_ms}ms (${s.findings_count} found)`}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Filter & Search Bar */}
      {hasScanned && findings.length > 0 && (
        <div className="findings-filter-header">
          {/* Top Row: Search input & Sort dropdown */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search
                size={13}
                style={{
                  position: 'absolute',
                  left: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-dim)',
                }}
              />
              <input
                type="text"
                placeholder="Filter by rule ID, message, or keyword..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="search-input"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="btn-icon"
                  style={{ position: 'absolute', right: '6px', top: '50%', transform: 'translateY(-50%)', padding: '2px' }}
                  onClick={() => setSearchQuery('')}
                  title="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ArrowUpDown size={12} style={{ color: 'var(--text-dim)' }} />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="select-sort"
                aria-label="Sort findings"
              >
                <option value="line">Line (Asc)</option>
                <option value="severity">Severity (High to Low)</option>
                <option value="tool">Analysis Engine</option>
              </select>
            </div>
          </div>

          {/* Bottom Row: Category Pills */}
          <div className="filter-bar" style={{ padding: '6px 0 0 0', border: 'none' }}>
            {selectedLine && (
              <button
                type="button"
                className="filter-pill active"
                onClick={() => {}}
                title="Filtering by selected line marker"
              >
                <span>Line {selectedLine}</span>
                <span className="pill-count">{filteredAndSortedFindings.length}</span>
              </button>
            )}

            <button
              type="button"
              className={`filter-pill ${activeFilter === 'all' && !selectedLine ? 'active' : ''}`}
              onClick={() => setActiveFilter('all')}
            >
              <span>All</span>
              <span className="pill-count">{findings.length}</span>
            </button>

            <button
              type="button"
              className={`filter-pill ${activeFilter === 'security' && !selectedLine ? 'active' : ''}`}
              onClick={() => setActiveFilter('security')}
            >
              <Shield size={12} />
              <span>Security</span>
              <span className="pill-count">{securityCount}</span>
            </button>

            <button
              type="button"
              className={`filter-pill ${activeFilter === 'quality' && !selectedLine ? 'active' : ''}`}
              onClick={() => setActiveFilter('quality')}
            >
              <Sparkles size={12} />
              <span>Quality</span>
              <span className="pill-count">{qualityCount}</span>
            </button>

            {highCriticalCount > 0 && (
              <button
                type="button"
                className={`filter-pill ${activeFilter === 'high_critical' && !selectedLine ? 'active' : ''}`}
                onClick={() => setActiveFilter('high_critical')}
              >
                <ShieldAlert size={12} style={{ color: 'var(--color-danger)' }} />
                <span>Critical / High</span>
                <span className="pill-count">{highCriticalCount}</span>
              </button>
            )}

            {mediumCount > 0 && (
              <button
                type="button"
                className={`filter-pill ${activeFilter === 'medium' && !selectedLine ? 'active' : ''}`}
                onClick={() => setActiveFilter('medium')}
              >
                <AlertCircle size={12} style={{ color: 'var(--color-warning)' }} />
                <span>Medium</span>
                <span className="pill-count">{mediumCount}</span>
              </button>
            )}

            {lowCount > 0 && (
              <button
                type="button"
                className={`filter-pill ${activeFilter === 'low' && !selectedLine ? 'active' : ''}`}
                onClick={() => setActiveFilter('low')}
              >
                <CheckCircle2 size={12} style={{ color: 'var(--color-success)' }} />
                <span>Low / Info</span>
                <span className="pill-count">{lowCount}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Findings Cards List */}
      <div className="findings-container">
        {!hasScanned ? (
          <div className="empty-state">
            <Code2 size={44} style={{ color: 'var(--text-dim)' }} />
            <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.96rem' }}>
              Workspace Ready
            </div>
            <p style={{ fontSize: '0.82rem', maxWidth: '340px', color: 'var(--text-muted)' }}>
              Write or paste Python code in the center editor and click <strong>Start Security Scan</strong> to inspect AST structures with Ruff and Bandit.
            </p>
          </div>
        ) : findings.length === 0 ? (
          <div className="empty-state">
            <CheckCircle2 size={44} style={{ color: 'var(--color-success)' }} />
            <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '1rem' }}>
              No Issues Detected!
            </div>
            <p style={{ fontSize: '0.82rem', maxWidth: '340px', color: 'var(--text-muted)' }}>
              Both Ruff and Bandit scanned this code submission without discovering any security flaws or PEP-8 quality defects.
            </p>
          </div>
        ) : filteredAndSortedFindings.length === 0 ? (
          <div className="empty-state">
            <AlertCircle size={36} style={{ color: 'var(--text-dim)' }} />
            <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>No matching findings</div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Adjust your search query or reset the filter pill to view all results.
            </p>
            <button
              type="button"
              className="btn-ghost-sm"
              style={{ marginTop: '10px' }}
              onClick={() => {
                setActiveFilter('all');
                setSearchQuery('');
              }}
            >
              Reset Filters
            </button>
          </div>
        ) : (
          filteredAndSortedFindings.map((finding) => {
            const isSelected = selectedFindingId === finding.id;

            return (
              <motion.div
                key={finding.id}
                className={`finding-card ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelectFinding?.(finding)}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.15 }}
              >
                {/* Finding Header */}
                <div className="finding-card-header">
                  <div className="finding-title-group">
                    <span className={`tool-tag ${finding.tool}`}>{finding.tool}</span>
                    <span className="rule-code">{finding.rule_id}</span>
                    {renderSeverityBadge(finding.severity)}
                  </div>

                  {finding.line !== null && finding.line !== undefined && (
                    <span className="line-indicator">
                      Line {finding.line}
                      {finding.column !== null && finding.column !== undefined ? `:${finding.column}` : ''}
                    </span>
                  )}
                </div>

                {/* Finding Message */}
                <div className="finding-message">{finding.message}</div>

                {/* Code Snippet Box */}
                {finding.code_snippet && (
                  <pre className="snippet-box">
                    <code>{finding.code_snippet}</code>
                  </pre>
                )}

                {/* Educational Preview (Why this matters) */}
                {finding.why_it_matters && (
                  <div className="detail-section-box why" style={{ padding: '8px 10px', fontSize: '0.78rem' }}>
                    <div className="detail-box-title">
                      <AlertTriangle size={12} />
                      <span>Security & Quality Impact</span>
                    </div>
                    <div
                      className="detail-box-text"
                      style={{
                        WebkitLineClamp: 2,
                        display: '-webkit-box',
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {finding.why_it_matters}
                    </div>
                  </div>
                )}

                {/* Card Action Footer */}
                <div className="finding-card-footer">
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                    {finding.safer_example ? 'Fix template ready' : 'Security advisory'}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {onAskAIAboutFinding && (
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAskAIAboutFinding(finding);
                        }}
                        title="Open AI Security Assistant with this finding's context"
                        style={{ fontSize: '0.72rem', padding: '4px 8px' }}
                      >
                        <Bot size={12} style={{ color: 'var(--color-primary)' }} />
                        <span>Ask AI</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn-inspect-fix"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectFinding?.(finding);
                      }}
                      title="Inspect root cause, review remediation diff, and verify fix"
                    >
                      <Wrench size={12} />
                      <span>Explain · Fix · Verify</span>
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>
              </motion.div>
            );
          })
        )}
      </div>
    </div>
  );
};
