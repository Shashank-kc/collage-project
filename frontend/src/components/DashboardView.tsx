import React, { useState, useMemo } from 'react';
import type { DashboardMetrics, Finding, HealthCheckResponse, User } from '../types';
import {
  ShieldAlert,
  ShieldCheck,
  Shield,
  Sparkles,
  BarChart3,
  CheckCircle2,
  Clock,
  ArrowRight,
  TrendingUp,
  Activity,
  Layers,
  FileCode,
  Search,
  Bot,
  PlusCircle,
  GitCompare,
  ArrowUpRight,
  HelpCircle,
  User as UserIcon,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';

// ─── Types ───────────────────────────────────────────────────────────────────

interface DashboardViewProps {
  metrics: DashboardMetrics | null;
  loadingMetrics: boolean;
  onSelectScan: (codePreview: string) => void;
  onGoToWorkspace: () => void;
  onNewAnalysis?: () => void;
  onOpenComparison?: () => void;
  currentUser?: User | null;
  currentFindings?: Finding[];
  onSelectFinding?: (finding: Finding) => void;
  onAskAIAboutFinding?: (finding: Finding) => void;
  health?: HealthCheckResponse | null;
}

type SeverityFilter = 'ALL' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

// ─── Inline severity badge renderer ──────────────────────────────────────────

function renderSeverityBadgeInline(severity: string): React.ReactElement {
  return (
    <span className={`severity-badge sev-${severity}`} aria-label={`Severity: ${severity}`}>
      {severity}
    </span>
  );
}

// ─── Grade badge renderer ─────────────────────────────────────────────────────

function renderGradeBadge(grade: string, small = false): React.ReactElement {
  const size = small
    ? { width: '22px', height: '22px', fontSize: '0.72rem' }
    : { width: '28px', height: '28px', fontSize: '0.8rem' };
  return (
    <span className={`grade-badge grade-${grade}`} style={size} aria-label={`Grade ${grade}`}>
      {grade}
    </span>
  );
}

// ─── Loading Skeleton ─────────────────────────────────────────────────────────

const DashboardSkeleton: React.FC = () => (
  <div
    className="dashboard-view-container"
    role="status"
    aria-label="Loading security dashboard"
    aria-busy="true"
  >
    <div className="dashboard-loading-skeleton">
      <div className="skeleton-card shimmer" style={{ height: '48px', marginBottom: '24px', borderRadius: '8px' }} />
      <div className="skeleton-grid">
        <div className="skeleton-card shimmer" />
        <div className="skeleton-card shimmer" />
        <div className="skeleton-card shimmer" />
        <div className="skeleton-card shimmer" />
      </div>
      <div className="dash-chart-grid" style={{ marginTop: '20px' }}>
        <div className="skeleton-card shimmer" style={{ height: '260px' }} />
        <div className="skeleton-card shimmer" style={{ height: '260px' }} />
      </div>
    </div>
  </div>
);

// ─── Empty State ──────────────────────────────────────────────────────────────

interface EmptyStateProps {
  onNewAnalysis?: () => void;
  onGoToWorkspace: () => void;
}

const DashboardEmptyState: React.FC<EmptyStateProps> = ({ onNewAnalysis, onGoToWorkspace }) => (
  <div className="dashboard-view-container">
    <div className="dashboard-empty-banner panel-card">
      <div className="empty-state-icon-wrapper" aria-hidden="true">
        <ShieldCheck size={44} style={{ color: 'var(--color-primary)' }} />
      </div>
      <h2 className="empty-state-title">No Scan Data Yet</h2>
      <p className="empty-state-desc">
        CodeGuard AI's continuous AST security engine is ready. Submit or paste Python code in the{' '}
        <strong>Workspace</strong> to establish your baseline security score and vulnerability inventory.
      </p>
      <div style={{ display: 'flex', gap: '10px', marginTop: '20px', flexWrap: 'wrap', justifyContent: 'center' }}>
        <button
          type="button"
          className="btn-primary"
          onClick={onNewAnalysis ?? onGoToWorkspace}
          aria-label="Launch first analysis"
        >
          <PlusCircle size={15} aria-hidden="true" />
          <span>Launch First Analysis</span>
        </button>
        <button
          type="button"
          className="btn-ghost-sm"
          onClick={onGoToWorkspace}
          aria-label="Explore workspace"
        >
          <FileCode size={14} aria-hidden="true" />
          <span>Explore Workspace</span>
        </button>
      </div>
    </div>
  </div>
);

// ─── Main Component ───────────────────────────────────────────────────────────

export const DashboardView: React.FC<DashboardViewProps> = ({
  metrics,
  loadingMetrics,
  onSelectScan,
  onGoToWorkspace,
  onNewAnalysis,
  onOpenComparison,
  currentUser,
  currentFindings = [],
  onSelectFinding,
  onAskAIAboutFinding,
  health,
}) => {
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('ALL');
  const [selectedScanFilter, setSelectedScanFilter] = useState<'all' | 'completed' | 'failed'>('all');
  const [expandedFindingId, setExpandedFindingId] = useState<string | null>(null);

  // ── Loading state ──────────────────────────────────────────────────────────
  if (loadingMetrics) {
    return <DashboardSkeleton />;
  }

  // ── Empty state ────────────────────────────────────────────────────────────
  if (!metrics || metrics.total_scans === 0) {
    return <DashboardEmptyState onNewAnalysis={onNewAnalysis} onGoToWorkspace={onGoToWorkspace} />;
  }

  // ── Derived metrics ────────────────────────────────────────────────────────
  const grades = metrics.grade_distribution ?? { A: 0, B: 0, C: 0, D: 0, F: 0 };
  const totalGraded = Math.max(1, metrics.completed_scans);
  const successRate =
    metrics.total_scans > 0
      ? Math.round((metrics.completed_scans / metrics.total_scans) * 100)
      : 100;
  const openFindings = metrics.total_security_issues + metrics.total_quality_issues;
  const securityScore = Number(metrics.average_health_score.toFixed(1));

  const avgDurationMs =
    metrics.recent_scans.length > 0
      ? Math.round(
          metrics.recent_scans.reduce((acc, s) => acc + s.execution_time_ms, 0) /
            metrics.recent_scans.length,
        )
      : 0;

  // Score delta from two most recent scans
  const recentTwo = metrics.recent_scans.slice(0, 2);
  const scoreDelta =
    recentTwo.length >= 2 ? recentTwo[0].health_score - recentTwo[1].health_score : 0;

  // ── Chart data ─────────────────────────────────────────────────────────────
  const scoreTrendData = metrics.recent_scans
    .slice(0, 10)
    .reverse()
    .map((scan) => ({
      name: `#${scan.id}`,
      score: scan.health_score,
      time: new Date(scan.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      grade: scan.health_grade,
      security: scan.security_findings,
      quality: scan.quality_findings,
    }));

  const gradeDistData = (['A', 'B', 'C', 'D', 'F'] as const).map((g) => ({
    grade: g,
    count: grades[g] ?? 0,
  }));

  // ── Filtered scans ─────────────────────────────────────────────────────────
  const filteredScans = useMemo(() => {
    return metrics.recent_scans.filter((scan) => {
      if (selectedScanFilter === 'completed' && scan.status !== 'completed') return false;
      if (selectedScanFilter === 'failed' && scan.status === 'completed') return false;
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        return (
          scan.id.toString().includes(term) ||
          scan.code_preview.toLowerCase().includes(term) ||
          scan.health_grade.toLowerCase() === term
        );
      }
      return true;
    });
  }, [metrics.recent_scans, selectedScanFilter, searchTerm]);

  // ── Findings ───────────────────────────────────────────────────────────────
  const displayFindings: Finding[] = useMemo(
    () => (currentFindings && currentFindings.length > 0 ? currentFindings : []),
    [currentFindings],
  );

  const filteredFindings = useMemo(() => {
    return displayFindings.filter((f) => {
      if (severityFilter !== 'ALL' && f.severity !== severityFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        return (
          f.rule_id.toLowerCase().includes(q) ||
          f.message.toLowerCase().includes(q) ||
          (f.what_detected ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [displayFindings, severityFilter, searchTerm]);

  // ── AI Recommendations ─────────────────────────────────────────────────────
  const aiRecommendations = useMemo(() => {
    const recs: Array<{
      priority: 'P1' | 'P2' | 'P3';
      title: string;
      advice: string;
      ruleId?: string;
      scoreImpact: string;
    }> = [];

    const criticalFinding = displayFindings.find((f) => f.severity === 'CRITICAL');
    const highFinding = displayFindings.find((f) => f.severity === 'HIGH');
    const b608 = displayFindings.find((f) => f.rule_id.toUpperCase() === 'B608');
    const b101 = displayFindings.find((f) => f.rule_id.toUpperCase() === 'B101');
    const f401 = displayFindings.find((f) => f.rule_id.toUpperCase() === 'F401');

    if (b608 ?? criticalFinding) {
      const target = b608 ?? criticalFinding!;
      recs.push({
        priority: 'P1',
        title: `Remediate ${target.rule_id}: SQL Injection Vector`,
        advice:
          'Construct database queries strictly using parameterized driver tuples instead of f-strings or concatenation.',
        ruleId: target.rule_id,
        scoreImpact: '+25 Health Pts',
      });
    }

    if (b101 ?? highFinding) {
      const target = b101 ?? highFinding!;
      recs.push({
        priority: 'P2',
        title: `Replace ${target.rule_id}: Assert in Production Logic`,
        advice:
          'Python assert statements are stripped under python -O. Replace with explicit conditional checks raising ValueError.',
        ruleId: target.rule_id,
        scoreImpact: '+15 Health Pts',
      });
    }

    if (f401) {
      recs.push({
        priority: 'P3',
        title: 'Optimize F401: Unused Module Imports',
        advice:
          'Purge dead imports to reduce module initialization overhead and maintain clean architectural dependencies.',
        ruleId: 'F401',
        scoreImpact: '+3 Health Pts',
      });
    }

    if (recs.length === 0) {
      recs.push(
        metrics.average_health_score >= 90
          ? {
              priority: 'P3',
              title: 'Security Posture Optimal (Grade A)',
              advice:
                'Zero critical vulnerabilities detected. Continuous integration baseline is clean and verified against Bandit & Ruff rules.',
              scoreImpact: 'Max Grade',
            }
          : {
              priority: 'P2',
              title: 'Review Recent Scan Findings',
              advice:
                'Load the latest scan snippet in Workspace to execute targeted remediation and automated fix verification.',
              scoreImpact: 'Score Target 90+',
            },
      );
    }

    return recs;
  }, [displayFindings, metrics.average_health_score]);

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="dashboard-view-container">
      {/* ── 1. Page Header ──────────────────────────────────────────────────── */}
      <section className="dash-section" aria-label="Dashboard Overview Controls">
        <div className="dashboard-title-block">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <h1 className="dashboard-heading">Security Overview</h1>
            {/* Live status pill */}
            <span
              className="status-chip"
              title="Continuous telemetry synchronized"
              aria-label="Continuous engine synchronized"
            >
              <span className="posture-live-dot" aria-hidden="true" />
              Continuous Engine Active
            </span>
            {health?.status === 'healthy' && (
              <span className="status-chip" aria-label="Ruff and Bandit AST active">
                Ruff &amp; Bandit AST Active
              </span>
            )}
          </div>
          <p className="dashboard-subheading">
            Enterprise static security posture, vulnerability exposure trends, and automated fix
            verification telemetry.
          </p>
        </div>

        {/* Header action bar */}
        <div className="dashboard-header-actions">
          {/* Search */}
          <div className="dashboard-search-wrapper">
            <Search size={14} className="search-icon-inside" aria-hidden="true" />
            <input
              type="text"
              className="dashboard-search-input"
              placeholder="Search rules, files, scans…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-label="Search security telemetry"
            />
            {searchTerm && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => setSearchTerm('')}
                title="Clear search"
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>

          {onOpenComparison && (
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={onOpenComparison}
              title="Compare discrete scan runs"
              aria-label="Compare scans"
            >
              <GitCompare size={14} aria-hidden="true" />
              <span>Compare Scans</span>
            </button>
          )}

          <button
            type="button"
            className="btn-primary"
            onClick={onNewAnalysis ?? onGoToWorkspace}
            title="Start new code inspection"
            aria-label="New scan"
          >
            <PlusCircle size={14} aria-hidden="true" />
            <span>New Scan</span>
          </button>

          {currentUser && (
            <div
              className="status-chip"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              title={`Authenticated as ${currentUser.email}`}
              aria-label={`Signed in as ${currentUser.email}`}
            >
              <UserIcon size={12} aria-hidden="true" />
              <span
                style={{
                  maxWidth: '140px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {currentUser.full_name || currentUser.email}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* ── 2. KPI Cards ────────────────────────────────────────────────────── */}
      <section className="dash-kpi-grid" aria-label="Key Performance Indicators">
        {/* Security Score */}
        <div className="dash-kpi-card panel-card" aria-label="Security Score KPI">
          <div className="kpi-top-row">
            <span className="dash-kpi-label">Security Score</span>
            <span
              className="info-tooltip-trigger"
              title="Health Score: 100 base. Deductions: Critical -25, High -15, Medium -8, Low -3, Info -1"
              aria-label="Score formula info"
            >
              <HelpCircle size={13} aria-hidden="true" />
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '10px' }}>
            {renderGradeBadge(metrics.recent_scans[0]?.health_grade ?? 'A')}
            <div>
              <div className="dash-kpi-value">
                {securityScore}
                <span style={{ fontSize: '0.75rem', fontWeight: 400, color: 'var(--text-dim)' }}>
                  {' '}
                  / 100
                </span>
              </div>
              <div style={{ fontSize: '0.75rem', marginTop: '2px' }}>
                {scoreDelta > 0 ? (
                  <span style={{ color: 'var(--color-success)' }}>
                    <TrendingUp size={11} style={{ display: 'inline', marginRight: 2 }} />+
                    {scoreDelta} pts vs prior
                  </span>
                ) : scoreDelta < 0 ? (
                  <span style={{ color: 'var(--color-danger)' }}>
                    <TrendingUp
                      size={11}
                      style={{ display: 'inline', transform: 'rotate(180deg)', marginRight: 2 }}
                    />
                    {scoreDelta} pts vs prior
                  </span>
                ) : (
                  <span style={{ color: 'var(--text-dim)' }}>Stable vs prior run</span>
                )}
              </div>
            </div>
          </div>
          <div className="dash-kpi-label" style={{ marginTop: '8px' }}>
            {metrics.average_health_score >= 80 ? '✓ Within Quality Gate' : '⚠ Action Required'}
          </div>
        </div>

        {/* Open Findings */}
        <div className="dash-kpi-card panel-card" aria-label="Open Findings KPI">
          <div className="kpi-top-row">
            <span className="dash-kpi-label">Open Findings</span>
            <ShieldAlert
              size={16}
              style={{ color: openFindings > 0 ? 'var(--color-danger)' : 'var(--color-success)' }}
              aria-hidden="true"
            />
          </div>
          <div
            className="dash-kpi-value"
            style={{ color: openFindings > 0 ? 'var(--color-danger)' : 'var(--text-main)' }}
          >
            {openFindings}
          </div>
          <div className="dash-kpi-label">
            {metrics.total_security_issues} security · {metrics.total_quality_issues} quality
          </div>
        </div>

        {/* Total Scans */}
        <div className="dash-kpi-card panel-card" aria-label="Total Scans KPI">
          <div className="kpi-top-row">
            <span className="dash-kpi-label">Total Scans</span>
            <BarChart3 size={16} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
          </div>
          <div className="dash-kpi-value">{metrics.total_scans}</div>
          <div className="dash-kpi-label">
            {metrics.completed_scans} completed · {metrics.failed_scans} failed
          </div>
        </div>

        {/* Success Rate */}
        <div className="dash-kpi-card panel-card" aria-label="Success Rate KPI">
          <div className="kpi-top-row">
            <span className="dash-kpi-label">Success Rate</span>
            <Sparkles size={16} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
          </div>
          <div
            className="dash-kpi-value"
            style={{ color: successRate >= 80 ? 'var(--color-success)' : 'var(--color-warning)' }}
          >
            {successRate}%
          </div>
          <div className="dash-kpi-label">~{avgDurationMs}ms avg latency</div>
        </div>
      </section>

      {/* ── 3. Charts ───────────────────────────────────────────────────────── */}
      <section className="dash-chart-grid" aria-label="Visual Analytics Charts">
        {/* Score trend */}
        <div className="dash-chart-panel panel-card">
          <div className="panel-header">
            <div className="panel-title-group">
              <TrendingUp size={15} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
              <span>Security Score Trend</span>
            </div>
            <span className="chart-meta-badge">Last {scoreTrendData.length} scans (0-100 index)</span>
          </div>
          <div className="chart-canvas-wrapper">
            <ResponsiveContainer width="100%" height={230}>
              <AreaChart data={scoreTrendData} margin={{ top: 12, right: 16, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="scoreTrendGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--color-primary)" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="var(--color-primary)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="name" stroke="var(--text-dim)" fontSize={11} tickLine={false} />
                <YAxis domain={[0, 100]} stroke="var(--text-dim)" fontSize={11} tickLine={false} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload as (typeof scoreTrendData)[0];
                      return (
                        <div className="chart-tooltip-box">
                          <div className="tooltip-header">
                            <span>Scan {d.name}</span>
                            <span className="tooltip-time">{d.time}</span>
                          </div>
                          <div className="tooltip-body-row">
                            <span>Score:</span>
                            <strong style={{ color: 'var(--text-bright)' }}>{d.score} / 100</strong>
                            {renderGradeBadge(d.grade, true)}
                          </div>
                          <div className="tooltip-sub">
                            {d.security} security · {d.quality} quality
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="score"
                  name="Health Score"
                  stroke="var(--color-primary)"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#scoreTrendGrad)"
                  dot={{ r: 3, fill: 'var(--color-primary)', strokeWidth: 1 }}
                  activeDot={{ r: 5, fill: 'var(--color-primary)', stroke: 'var(--bg-panel)' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Grade distribution */}
        <div className="dash-chart-panel panel-card">
          <div className="panel-header">
            <div className="panel-title-group">
              <Layers size={15} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
              <span>Grade Distribution</span>
            </div>
            <span className="chart-meta-badge">{metrics.completed_scans} completed scans</span>
          </div>
          <div className="chart-canvas-wrapper">
            <ResponsiveContainer width="100%" height={230}>
              <BarChart
                data={gradeDistData}
                margin={{ top: 12, right: 16, left: -20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="grade" stroke="var(--text-dim)" fontSize={11} tickLine={false} />
                <YAxis stroke="var(--text-dim)" fontSize={11} tickLine={false} allowDecimals={false} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload as (typeof gradeDistData)[0];
                      return (
                        <div className="chart-tooltip-box">
                          <div className="tooltip-header">
                            {renderGradeBadge(d.grade, true)}
                            <span style={{ marginLeft: 6 }}>Grade {d.grade}</span>
                          </div>
                          <div className="tooltip-body-row">
                            <span>Scans:</span>
                            <strong>{d.count}</strong>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '0.74rem', paddingTop: '6px' }} iconSize={9} />
                <Bar dataKey="count" name="Scans" fill="var(--color-primary)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {/* Grade breakdown bars */}
          <div className="grade-breakdown-body" style={{ marginTop: '12px' }}>
            {(['A', 'B', 'C', 'D', 'F'] as const).map((grade) => {
              const count = grades[grade] ?? 0;
              const percentage = Math.round((count / totalGraded) * 100);
              const gradeColor =
                grade === 'A'
                  ? 'var(--color-success)'
                  : grade === 'B'
                    ? 'var(--color-primary)'
                    : grade === 'C'
                      ? 'var(--color-warning)'
                      : 'var(--color-danger)';

              return (
                <div key={grade} className="grade-meter-row">
                  {renderGradeBadge(grade, true)}
                  <div className="grade-meter-track" aria-label={`${grade}: ${percentage}%`}>
                    <div
                      className="grade-meter-fill"
                      style={{ width: `${percentage}%`, backgroundColor: gradeColor }}
                    />
                  </div>
                  <span className="grade-meter-count">
                    {count} ({percentage}%)
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── 4. Security Findings + AI Advisory ──────────────────────────────── */}
      <section className="dashboard-content-split" aria-label="Security findings and AI advisory">
        {/* Findings panel */}
        <div className="panel-card findings-console-panel">
          {/* Panel header */}
          <div className="panel-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
            <div className="panel-title-group">
              <Shield size={16} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
              <span>Active Security &amp; Quality Findings</span>
              <span className="badge-counter" aria-label={`${filteredFindings.length} findings`}>
                {filteredFindings.length}
              </span>
            </div>

            {/* Severity filter tabs */}
            <div
              className="dash-findings-row severity-filter-group"
              role="tablist"
              aria-label="Filter findings by severity"
            >
              {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((sev) => {
                const count =
                  sev === 'ALL'
                    ? displayFindings.length
                    : displayFindings.filter((f) => f.severity === sev).length;
                return (
                  <button
                    key={sev}
                    type="button"
                    className={`sev-filter-btn ${severityFilter === sev ? 'active' : ''}`}
                    onClick={() => setSeverityFilter(sev)}
                    role="tab"
                    aria-selected={severityFilter === sev}
                    aria-label={`Filter by ${sev} (${count})`}
                  >
                    <span>{sev}</span>
                    <span className="btn-count-pill">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Findings list */}
          <div className="findings-table-scroll">
            {filteredFindings.length === 0 ? (
              <div className="findings-clean-state" aria-live="polite">
                <CheckCircle2 size={32} style={{ color: 'var(--color-success)' }} aria-hidden="true" />
                <div
                  style={{
                    fontWeight: 600,
                    fontSize: '0.95rem',
                    color: 'var(--text-main)',
                    marginTop: '8px',
                  }}
                >
                  {displayFindings.length === 0
                    ? 'No Open Findings in Workspace'
                    : `No ${severityFilter} Findings Detected`}
                </div>
                <p
                  style={{
                    fontSize: '0.78rem',
                    color: 'var(--text-muted)',
                    margin: '4px 0 12px 0',
                    maxWidth: '360px',
                  }}
                >
                  {displayFindings.length === 0
                    ? 'Execute a scan in the Workspace to analyze code and inspect line-by-line vulnerabilities.'
                    : `All active findings are outside the ${severityFilter} filter threshold.`}
                </p>
                <button type="button" className="btn-ghost-sm" onClick={onGoToWorkspace}>
                  <FileCode size={13} aria-hidden="true" />
                  <span>Open Code Workspace</span>
                </button>
              </div>
            ) : (
              <div className="data-table-wrapper">
                <table className="data-table" aria-label="Security findings">
                  <thead>
                    <tr>
                      <th scope="col">Severity</th>
                      <th scope="col">Rule / Engine</th>
                      <th scope="col">Vulnerability / Defect</th>
                      <th scope="col">Line</th>
                      <th scope="col">Status</th>
                      <th scope="col" style={{ textAlign: 'right' }}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredFindings.map((finding) => {
                      const isExpanded = expandedFindingId === finding.id;
                      return (
                        <React.Fragment key={finding.id}>
                          <tr
                            className="dash-finding-item finding-row-item"
                            onClick={() =>
                              setExpandedFindingId(isExpanded ? null : finding.id)
                            }
                            style={{ cursor: 'pointer' }}
                            aria-expanded={isExpanded}
                          >
                            <td className="dash-finding-sev">
                              {renderSeverityBadgeInline(finding.severity)}
                            </td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span className="rule-code">{finding.rule_id}</span>
                                <span className={`tool-tag ${finding.tool}`}>{finding.tool}</span>
                              </div>
                            </td>
                            <td>
                              <div className="finding-table-message" title={finding.message}>
                                {(finding.what_detected ?? finding.message).slice(0, 90)}
                                {(finding.what_detected ?? finding.message).length > 90 ? '…' : ''}
                              </div>
                            </td>
                            <td>
                              <span className="line-indicator">
                                {finding.line != null ? `line ${finding.line}` : '—'}
                              </span>
                            </td>
                            <td>
                              <span className="status-chip completed">
                                <span className="dot" aria-hidden="true" />
                                <span>Open</span>
                              </span>
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <div
                                style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                {onSelectFinding && (
                                  <button
                                    type="button"
                                    className="btn-ghost-sm"
                                    onClick={() => onSelectFinding(finding)}
                                    title="Inspect finding and trigger Fix Verification"
                                    aria-label={`Inspect ${finding.rule_id}`}
                                  >
                                    <span>Inspect</span>
                                    <ArrowRight size={12} aria-hidden="true" />
                                  </button>
                                )}
                                {onAskAIAboutFinding && (
                                  <button
                                    type="button"
                                    className="btn-ghost-sm"
                                    onClick={() => onAskAIAboutFinding(finding)}
                                    title="Ask AI Assistant for guidance"
                                    aria-label={`Ask AI about ${finding.rule_id}`}
                                  >
                                    <Bot size={13} aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr aria-label={`Details for ${finding.rule_id}`}>
                              <td colSpan={6}>
                                <div
                                  className="finding-expanded-detail"
                                  style={{
                                    padding: '12px 16px',
                                    background: 'var(--bg-raised)',
                                    borderRadius: '6px',
                                    margin: '4px 0',
                                  }}
                                >
                                  {finding.what_detected && (
                                    <p style={{ margin: '0 0 6px 0', fontSize: '0.82rem' }}>
                                      <strong>What:</strong> {finding.what_detected}
                                    </p>
                                  )}
                                  {finding.why_it_matters && (
                                    <p style={{ margin: '0 0 6px 0', fontSize: '0.82rem' }}>
                                      <strong>Why:</strong> {finding.why_it_matters}
                                    </p>
                                  )}
                                  {finding.how_to_improve && (
                                    <p style={{ margin: '0 0 6px 0', fontSize: '0.82rem' }}>
                                      <strong>Fix:</strong> {finding.how_to_improve}
                                    </p>
                                  )}
                                  {finding.code_snippet && (
                                    <pre
                                      style={{
                                        fontSize: '0.75rem',
                                        background: 'var(--bg-code)',
                                        padding: '8px',
                                        borderRadius: '4px',
                                        margin: '8px 0 0',
                                        overflow: 'auto',
                                      }}
                                    >
                                      {finding.code_snippet}
                                    </pre>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* AI Advisory sidebar */}
        <div className="dashboard-side-column">
          <div className="panel-card ai-advisory-card">
            <div className="panel-header">
              <div className="panel-title-group">
                <Bot size={16} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
                <span>AI Security Advisor</span>
              </div>
              <span className="ai-model-tag">gpt-4o-mini</span>
            </div>

            <div className="ai-advisory-body">
              <div className="ai-lead-text">
                Contextual recommendations synthesized from current AST findings:
              </div>

              <div className="ai-recommendations-list">
                {aiRecommendations.map((rec, index) => (
                  <div key={index} className="ai-rec-item">
                    <div className="ai-rec-header">
                      <span className={`priority-badge ${rec.priority.toLowerCase()}`}>
                        {rec.priority}
                      </span>
                      <span className="ai-rec-title">{rec.title}</span>
                      <span className="ai-impact-tag">{rec.scoreImpact}</span>
                    </div>
                    <p className="ai-rec-desc">{rec.advice}</p>
                    {rec.ruleId &&
                      onSelectFinding &&
                      displayFindings.some((f) => f.rule_id === rec.ruleId) && (
                        <div className="ai-rec-action-row">
                          <button
                            type="button"
                            className="ai-action-link"
                            onClick={() => {
                              const match = displayFindings.find(
                                (f) => f.rule_id === rec.ruleId,
                              );
                              if (match) onSelectFinding(match);
                            }}
                            aria-label={`Inspect ${rec.ruleId} in workspace`}
                          >
                            <span>Inspect {rec.ruleId} in Workspace</span>
                            <ArrowUpRight size={12} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                  </div>
                ))}
              </div>

              <div className="ai-advisory-footer">
                <button
                  type="button"
                  className="btn-ghost-sm"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={onGoToWorkspace}
                  aria-label="Open full AI assistant chat"
                >
                  <Bot size={14} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
                  <span>Open Full AI Assistant Chat</span>
                </button>
              </div>
            </div>
          </div>

          {/* Health Grade Distribution mini-panel */}
          <div className="panel-card">
            <div className="panel-header">
              <div className="panel-title-group">
                <Activity size={15} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
                <span>Health Grade Distribution</span>
              </div>
              <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
                {metrics.completed_scans} completed
              </span>
            </div>
            <div className="grade-breakdown-body">
              {(['A', 'B', 'C', 'D', 'F'] as const).map((grade) => {
                const count = grades[grade] ?? 0;
                const percentage = Math.round((count / totalGraded) * 100);
                const gradeColor =
                  grade === 'A'
                    ? 'var(--color-success)'
                    : grade === 'B'
                      ? 'var(--color-primary)'
                      : grade === 'C'
                        ? 'var(--color-warning)'
                        : 'var(--color-danger)';

                return (
                  <div key={grade} className="grade-meter-row">
                    {renderGradeBadge(grade, true)}
                    <div className="grade-meter-track" aria-label={`Grade ${grade}: ${percentage}%`}>
                      <div
                        className="grade-meter-fill"
                        style={{ width: `${percentage}%`, backgroundColor: gradeColor }}
                      />
                    </div>
                    <span className="grade-meter-count">
                      {count} ({percentage}%)
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── 5. Recent Scans Table ────────────────────────────────────────────── */}
      <section className="dash-section dashboard-scans-section" aria-label="Recent scan history">
        <div className="panel-card">
          <div className="panel-header">
            <div className="panel-title-group">
              <Clock size={16} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
              <span>Recent Scan History</span>
              <span className="badge-counter" aria-label={`${filteredScans.length} scans`}>
                {filteredScans.length}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {/* Status filter */}
              <div className="scan-status-filters" role="group" aria-label="Filter scans by status">
                {(
                  [
                    { key: 'all', label: `All (${metrics.recent_scans.length})` },
                    { key: 'completed', label: `Completed (${metrics.completed_scans})` },
                    { key: 'failed', label: `Failed (${metrics.failed_scans})` },
                  ] as const
                ).map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    className={`status-filter-btn ${selectedScanFilter === key ? 'active' : ''}`}
                    onClick={() => setSelectedScanFilter(key)}
                    aria-pressed={selectedScanFilter === key}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="btn-ghost-sm"
                onClick={onGoToWorkspace}
                aria-label="Open workspace"
              >
                <span>Open Workspace</span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="data-table-wrapper">
            <table className="data-table" aria-label="Recent scans">
              <thead>
                <tr>
                  <th scope="col">Scan ID</th>
                  <th scope="col">Timestamp</th>
                  <th scope="col">Grade</th>
                  <th scope="col">Score</th>
                  <th scope="col">Findings</th>
                  <th scope="col">Duration</th>
                  <th scope="col">Status</th>
                  <th scope="col" style={{ textAlign: 'right' }}>
                    Load
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredScans.slice(0, 10).map((scan) => {
                  const dateObj = new Date(scan.timestamp);
                  const formattedDate = dateObj.toLocaleDateString([], {
                    month: 'short',
                    day: 'numeric',
                  });
                  const formattedTime = dateObj.toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <tr key={scan.id}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                        #{scan.id}
                      </td>
                      <td style={{ color: 'var(--text-muted)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <Clock size={12} style={{ color: 'var(--text-dim)' }} aria-hidden="true" />
                          <span>
                            {formattedDate} {formattedTime}
                          </span>
                        </div>
                      </td>
                      <td>{renderGradeBadge(scan.health_grade, true)}</td>
                      <td>
                        <strong style={{ fontSize: '0.85rem' }}>{scan.health_score}</strong>
                        <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem' }}> / 100</span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontWeight: 600 }}>{scan.total_findings} total</span>
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                            ({scan.security_findings} sec · {scan.quality_findings} qual)
                          </span>
                        </div>
                      </td>
                      <td
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.75rem',
                          color: 'var(--text-dim)',
                        }}
                      >
                        {scan.execution_time_ms} ms
                      </td>
                      <td>
                        <span
                          className={`status-chip ${scan.status === 'completed' ? 'completed' : 'failed'}`}
                          aria-label={`Status: ${scan.status}`}
                        >
                          {scan.status === 'completed' ? 'Completed' : 'Failed'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => onSelectScan(scan.code_preview)}
                          title="Load code snippet from this scan into Workspace"
                          aria-label={`Load scan #${scan.id} into workspace`}
                        >
                          <span>Load Code</span>
                          <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
};
