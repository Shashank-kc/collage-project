import React from 'react';
import type { DashboardMetrics } from '../types';
import {
  ShieldAlert,
  Sparkles,
  BarChart3,
  CheckCircle2,
  Clock,
  ArrowRight,
  Database,
  TrendingUp,
  Activity,
  Cpu,
  Layers,
  Shield,
  FileCode,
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
import { motion } from 'motion/react';

interface DashboardViewProps {
  metrics: DashboardMetrics | null;
  loadingMetrics: boolean;
  onSelectScan: (codePreview: string) => void;
  onGoToWorkspace: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  metrics,
  loadingMetrics,
  onSelectScan,
  onGoToWorkspace,
}) => {
  if (loadingMetrics) {
    return (
      <div className="dashboard-view-container">
        <div className="empty-state">
          <div className="spinner" style={{ width: '24px', height: '24px' }} />
          <p style={{ marginTop: '12px', color: 'var(--text-muted)' }}>
            Loading telemetry metrics from SQLite database...
          </p>
        </div>
      </div>
    );
  }

  if (!metrics || metrics.total_scans === 0) {
    return (
      <div className="dashboard-view-container">
        <div className="panel-card" style={{ padding: '56px 24px', textAlign: 'center' }}>
          <div className="empty-state">
            <Database size={48} style={{ color: 'var(--color-primary)' }} />
            <h2 style={{ fontWeight: 700, fontSize: '1.25rem', color: 'var(--text-main)', marginTop: '14px' }}>
              No Historical Scan Data Yet
            </h2>
            <p style={{ fontSize: '0.88rem', maxWidth: '440px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Execute your first static code analysis in the <strong>Workspace</strong>. Security findings, code health scores, and AST telemetry will automatically populate here.
            </p>
            <button
              type="button"
              className="btn-primary"
              style={{ marginTop: '16px' }}
              onClick={onGoToWorkspace}
            >
              <FileCode size={15} />
              <span>Launch Workspace</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const grades = metrics.grade_distribution || { A: 0, B: 0, C: 0, D: 0, F: 0 };
  const totalGraded = Math.max(1, metrics.completed_scans);
  const successRate = metrics.total_scans > 0
    ? Math.round((metrics.completed_scans / metrics.total_scans) * 100)
    : 100;

  // Prepare chart data from recent scans (reverse chronological order for time-series display)
  const chartData = metrics.recent_scans
    .slice(0, 10)
    .reverse()
    .map((scan) => {
      const timeStr = new Date(scan.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      return {
        name: `#${scan.id}`,
        time: timeStr,
        healthScore: scan.health_score,
        security: scan.security_findings,
        quality: scan.quality_findings,
        total: scan.total_findings,
        grade: scan.health_grade,
      };
    });

  return (
    <motion.div
      className="dashboard-view-container"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      {/* Top Welcome & Telemetry Bar */}
      <div className="dashboard-welcome-banner">
        <div>
          <h1 className="dashboard-title">Security & Code Quality Telemetry</h1>
          <p className="dashboard-subtitle">
            Continuous static analysis telemetry from Ruff & Bandit AST engines backed by SQLite.
          </p>
        </div>
        <div className="dashboard-connection-pill">
          <span className="telemetry-live-dot" />
          <span style={{ fontWeight: 600 }}>Backend Synchronized</span>
          <span style={{ color: 'var(--text-dim)', fontSize: '0.72rem' }}>
            ({metrics.total_scans} persisted scans)
          </span>
        </div>
      </div>

      {/* KPI Stat Cards Grid */}
      <div className="kpi-grid">
        {/* Total Scans Card */}
        <motion.div
          className="kpi-card"
          whileHover={{ y: -2 }}
          transition={{ duration: 0.15 }}
        >
          <div className="kpi-header">
            <span className="kpi-title">Total Analyses</span>
            <BarChart3 size={18} style={{ color: 'var(--color-primary)' }} />
          </div>
          <div className="kpi-value">{metrics.total_scans}</div>
          <div className="kpi-subtext">
            {metrics.completed_scans} completed · {successRate}% success rate
          </div>
        </motion.div>

        {/* Avg Health Score Card */}
        <motion.div
          className="kpi-card"
          whileHover={{ y: -2 }}
          transition={{ duration: 0.15 }}
        >
          <div className="kpi-header">
            <span className="kpi-title">Average Health Score</span>
            <CheckCircle2 size={18} style={{ color: 'var(--color-success)' }} />
          </div>
          <div
            className="kpi-value"
            style={{
              color:
                metrics.average_health_score >= 80
                  ? 'var(--color-success)'
                  : metrics.average_health_score >= 60
                  ? 'var(--color-warning)'
                  : 'var(--color-danger)',
            }}
          >
            {metrics.average_health_score}
            <span style={{ fontSize: '1rem', color: 'var(--text-dim)', fontWeight: 400 }}> / 100</span>
          </div>
          <div className="kpi-subtext">Weighted deductions across all scans</div>
        </motion.div>

        {/* Total Security Issues Card */}
        <motion.div
          className="kpi-card"
          whileHover={{ y: -2 }}
          transition={{ duration: 0.15 }}
        >
          <div className="kpi-header">
            <span className="kpi-title">Security Findings</span>
            <ShieldAlert size={18} style={{ color: 'var(--color-danger)' }} />
          </div>
          <div
            className="kpi-value"
            style={{
              color: metrics.total_security_issues > 0 ? 'var(--color-danger)' : 'var(--text-main)',
            }}
          >
            {metrics.total_security_issues}
          </div>
          <div className="kpi-subtext">Bandit AST vulnerability rules</div>
        </motion.div>

        {/* Total Quality Issues Card */}
        <motion.div
          className="kpi-card"
          whileHover={{ y: -2 }}
          transition={{ duration: 0.15 }}
        >
          <div className="kpi-header">
            <span className="kpi-title">Quality & PEP 8 Defects</span>
            <Sparkles size={18} style={{ color: 'var(--color-primary)' }} />
          </div>
          <div
            className="kpi-value"
            style={{
              color: metrics.total_quality_issues > 0 ? 'var(--color-warning)' : 'var(--text-main)',
            }}
          >
            {metrics.total_quality_issues}
          </div>
          <div className="kpi-subtext">Ruff conventions, style & syntax</div>
        </motion.div>
      </div>

      {/* Visual Telemetry Charts (Recharts) */}
      <div className="dashboard-charts-grid">
        {/* Chart 1: Health Score Trend */}
        <div className="panel-card chart-card">
          <div className="panel-header">
            <div className="panel-title-group">
              <TrendingUp size={16} style={{ color: 'var(--color-primary)' }} />
              <span>Code Health Score Progression</span>
            </div>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
              Recent {chartData.length} Runs (0-100 Index)
            </span>
          </div>
          <div style={{ padding: '16px 14px 6px 6px', height: '240px' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="healthScoreGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--color-primary)" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="var(--color-primary)" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="name" stroke="var(--text-dim)" fontSize={11} tickLine={false} />
                <YAxis domain={[0, 100]} stroke="var(--text-dim)" fontSize={11} tickLine={false} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload;
                      return (
                        <div className="chart-tooltip">
                          <div style={{ fontWeight: 600, marginBottom: '4px' }}>
                            Scan {data.name} ({data.time})
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span>Health Score:</span>
                            <strong>{data.healthScore} / 100</strong>
                            <span className={`grade-badge grade-${data.grade}`} style={{ width: '18px', height: '18px', fontSize: '0.65rem' }}>
                              {data.grade}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                            {data.security} security · {data.quality} quality
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="healthScore"
                  stroke="var(--color-primary)"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#healthScoreGradient)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Findings by Category (Security vs Quality) */}
        <div className="panel-card chart-card">
          <div className="panel-header">
            <div className="panel-title-group">
              <Layers size={16} style={{ color: 'var(--color-primary)' }} />
              <span>Findings Distribution (Security vs Quality)</span>
            </div>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
              Bandit vs Ruff AST Counts
            </span>
          </div>
          <div style={{ padding: '16px 14px 6px 6px', height: '240px' }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="name" stroke="var(--text-dim)" fontSize={11} tickLine={false} />
                <YAxis stroke="var(--text-dim)" fontSize={11} tickLine={false} allowDecimals={false} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload;
                      return (
                        <div className="chart-tooltip">
                          <div style={{ fontWeight: 600, marginBottom: '4px' }}>
                            Scan {data.name} Breakdown
                          </div>
                          <div style={{ color: 'var(--color-danger)', fontSize: '0.76rem' }}>
                            Security (Bandit): {data.security}
                          </div>
                          <div style={{ color: 'var(--color-primary)', fontSize: '0.76rem' }}>
                            Quality (Ruff): {data.quality}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                            Total Issues: {data.total}
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend
                  wrapperStyle={{ fontSize: '0.75rem', paddingTop: '6px' }}
                  iconSize={10}
                />
                <Bar dataKey="security" name="Security (Bandit)" fill="var(--color-danger)" radius={[3, 3, 0, 0]} />
                <Bar dataKey="quality" name="Quality (Ruff)" fill="var(--color-primary)" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Split Section: Grade Distribution & Recent Scans Table */}
      <div className="dashboard-split">
        {/* Left Column: Grade Distribution & Engine Status */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Grade Distribution */}
          <div className="panel-card">
            <div className="panel-header">
              <div className="panel-title-group">
                <Activity size={16} style={{ color: 'var(--color-primary)' }} />
                <span>Code Health Grade Breakdown</span>
              </div>
              <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
                {metrics.completed_scans} graded runs
              </span>
            </div>
            <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {(['A', 'B', 'C', 'D', 'F'] as const).map((grade) => {
                const count = grades[grade] || 0;
                const percentage = Math.round((count / totalGraded) * 100);
                const colorClass =
                  grade === 'A'
                    ? 'var(--color-success)'
                    : grade === 'B'
                    ? 'var(--color-primary)'
                    : grade === 'C'
                    ? 'var(--color-warning)'
                    : 'var(--color-danger)';

                return (
                  <div key={grade} className="grade-dist-row">
                    <span className={`grade-badge grade-${grade}`} style={{ width: '26px', height: '26px', fontSize: '0.8rem' }}>
                      {grade}
                    </span>
                    <div className="grade-dist-bar-bg">
                      <motion.div
                        className="grade-dist-bar-fill"
                        initial={{ width: 0 }}
                        animate={{ width: `${percentage}%` }}
                        transition={{ duration: 0.5, ease: 'easeOut' }}
                        style={{ backgroundColor: colorClass }}
                      />
                    </div>
                    <span style={{ fontSize: '0.78rem', minWidth: '70px', textAlign: 'right', color: 'var(--text-muted)' }}>
                      {count} ({percentage}%)
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Engine Architecture Summary */}
          <div className="panel-card" style={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
              <Cpu size={16} style={{ color: 'var(--color-primary)' }} />
              <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-main)' }}>
                Static Analysis Architecture
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div className="engine-summary-card">
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Sparkles size={14} style={{ color: 'var(--color-primary)' }} />
                  <span style={{ fontWeight: 600, fontSize: '0.8rem' }}>Astral Ruff</span>
                </div>
                <p style={{ fontSize: '0.72rem', color: 'var(--text-dim)', margin: '4px 0 0 0' }}>
                  Rust AST engine inspecting PEP 8 style, dead imports, and type conventions.
                </p>
              </div>

              <div className="engine-summary-card">
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Shield size={14} style={{ color: 'var(--color-danger)' }} />
                  <span style={{ fontWeight: 600, fontSize: '0.8rem' }}>OpenStack Bandit</span>
                </div>
                <p style={{ fontSize: '0.72rem', color: 'var(--text-dim)', margin: '4px 0 0 0' }}>
                  Security AST scanner verifying injection flaws, insecure crypto, and hardcoded secrets.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Recent Scans Table */}
        <div className="panel-card">
          <div className="panel-header">
            <div className="panel-title-group">
              <Clock size={16} style={{ color: 'var(--color-primary)' }} />
              <span>Recent Scan History</span>
            </div>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={onGoToWorkspace}
              title="Open Workspace to analyze code"
            >
              <span>Open Workspace</span>
              <ArrowRight size={13} />
            </button>
          </div>

          <div className="data-table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Scan</th>
                  <th>Timestamp</th>
                  <th>Grade</th>
                  <th>Health</th>
                  <th>Findings</th>
                  <th>Speed</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {metrics.recent_scans.slice(0, 7).map((scan) => {
                  const dateStr = new Date(scan.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <tr key={scan.id}>
                      <td style={{ fontWeight: 600, fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                        #{scan.id}
                      </td>
                      <td style={{ color: 'var(--text-muted)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <Clock size={12} style={{ color: 'var(--text-dim)' }} />
                          <span>{dateStr}</span>
                        </div>
                      </td>
                      <td>
                        <span className={`grade-badge grade-${scan.health_grade}`} style={{ width: '22px', height: '22px', fontSize: '0.72rem' }}>
                          {scan.health_grade}
                        </span>
                      </td>
                      <td>
                        <span style={{ fontWeight: 600, fontSize: '0.82rem' }}>
                          {scan.health_score}
                        </span>
                        <span style={{ color: 'var(--text-dim)', fontSize: '0.7rem' }}>/100</span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontWeight: 600 }}>{scan.total_findings}</span>
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                            ({scan.security_findings} sec / {scan.quality_findings} qual)
                          </span>
                        </div>
                      </td>
                      <td style={{ color: 'var(--text-dim)', fontSize: '0.75rem' }}>
                        {scan.execution_time_ms}ms
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => onSelectScan(scan.code_preview)}
                          title="Load code snippet from this scan into Workspace"
                        >
                          Load
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </motion.div>
  );
};
