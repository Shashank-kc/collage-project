import React, { useState, useEffect } from 'react';
import {
  Search,
  Clock,
  User,
  RefreshCw,
} from 'lucide-react';
import type { AuditLogItem, Team } from '../../types';
import { fetchTeamAuditLogs } from '../../services/api';

interface AuditLogsPanelProps {
  team: Team;
}

export const AuditLogsPanel: React.FC<AuditLogsPanelProps> = ({ team }) => {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [actionFilter, setActionFilter] = useState<string>('all');

  const loadLogs = async () => {
    setLoading(true);
    try {
      const data = await fetchTeamAuditLogs(team.id, 100);
      setLogs(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLogs();
  }, [team.id]);

  const filteredLogs = logs.filter((log) => {
    const matchesAction = actionFilter === 'all' || log.action === actionFilter;
    const matchesSearch =
      searchQuery === '' ||
      log.user_email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      log.action.toLowerCase().includes(searchQuery.toLowerCase()) ||
      log.resource_id.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesAction && matchesSearch;
  });

  const uniqueActions = Array.from(new Set(logs.map((l) => l.action)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          borderBottom: '1px solid var(--border-subtle)',
          paddingBottom: '16px',
        }}
      >
        <div>
          <h2 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
            Security Audit Trail ({team.name})
          </h2>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
            Immutable, timestamped event log for access control changes, scans, reviews, and modifications.
          </p>
        </div>

        <button
          type="button"
          className="btn-ghost-sm"
          onClick={loadLogs}
          style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="alert-banner alert-error" role="alert" style={{ margin: 0 }}>
          <span>{error}</span>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: '220px' }}>
          <Search
            size={14}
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
            placeholder="Search by user, action, or path..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              width: '100%',
              padding: '7px 10px 7px 32px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-canvas)',
              color: 'var(--text-main)',
              fontSize: '0.82rem',
              boxSizing: 'border-box',
            }}
          />
        </div>

        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          style={{
            padding: '7px 12px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-canvas)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="all">All Events ({logs.length})</option>
          {uniqueActions.map((act) => (
            <option key={act} value={act}>
              {act}
            </option>
          ))}
        </select>
      </div>

      {/* Log Feed */}
      <div
        style={{
          background: 'var(--bg-panel)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-subtle)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '10px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-elevated)',
            fontWeight: 600,
            fontSize: '0.8rem',
            color: 'var(--text-muted)',
            display: 'grid',
            gridTemplateColumns: '1.8fr 1.5fr 2fr 2fr 1fr',
            gap: '12px',
          }}
        >
          <span>TIMESTAMP</span>
          <span>ACTION</span>
          <span>ACTOR</span>
          <span>TARGET RESOURCE</span>
          <span>DETAILS</span>
        </div>

        {loading ? (
          <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.85rem' }}>
            Loading audit records...
          </div>
        ) : filteredLogs.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.85rem' }}>
            No audit events found matching filters.
          </div>
        ) : (
          <div>
            {filteredLogs.map((log) => {
              const dateStr = new Date(log.timestamp).toLocaleString();
              return (
                <div
                  key={log.id}
                  style={{
                    padding: '12px 16px',
                    borderBottom: '1px solid var(--border-subtle)',
                    display: 'grid',
                    gridTemplateColumns: '1.8fr 1.5fr 2fr 2fr 1fr',
                    gap: '12px',
                    alignItems: 'center',
                    fontSize: '0.82rem',
                  }}
                >
                  <div style={{ color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Clock size={12} />
                    <span>{dateStr}</span>
                  </div>

                  <div>
                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-xs)',
                        fontWeight: 600,
                        fontSize: '0.75rem',
                        background: 'var(--bg-surface-elevated)',
                        color: log.action.includes('delete') || log.action.includes('removed')
                          ? 'var(--color-danger)'
                          : log.action.includes('scan') || log.action.includes('permission')
                          ? 'var(--color-primary)'
                          : 'var(--text-main)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      {log.action}
                    </span>
                  </div>

                  <div style={{ color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <User size={13} style={{ color: 'var(--text-dim)' }} />
                    <span style={{ fontWeight: 500 }}>{log.user_email}</span>
                  </div>

                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    <span style={{ opacity: 0.7 }}>[{log.resource_type}]</span> {log.resource_id}
                  </div>

                  <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {JSON.stringify(log.details)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
