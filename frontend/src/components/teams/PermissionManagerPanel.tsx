import React, { useState, useEffect } from 'react';
import {
  Plus,
  Trash2,
  Lock,
  Unlock,
  Folder,
  FileCode,
  FolderLock,
  X,
  Info,
} from 'lucide-react';
import type { PermissionAction, Project, ResourcePermission, Team, User } from '../../types';
import {
  deleteResourcePermission,
  fetchResourcePermissions,
  setResourcePermission,
} from '../../services/api';

interface PermissionManagerPanelProps {
  project: Project;
  team: Team;
  currentUser: User | null;
}

const ALL_ACTIONS: { action: PermissionAction; label: string }[] = [
  { action: 'view', label: 'View (Read)' },
  { action: 'edit', label: 'Edit (Write)' },
  { action: 'create', label: 'Create' },
  { action: 'delete', label: 'Delete' },
  { action: 'upload', label: 'Upload' },
  { action: 'download', label: 'Download' },
  { action: 'scan', label: 'Scan Code' },
  { action: 'view_findings', label: 'View Findings' },
  { action: 'apply_fixes', label: 'Apply Fixes' },
  { action: 'approve_changes', label: 'Approve Changes' },
  { action: 'export', label: 'Export' },
  { action: 'manage_members', label: 'Manage Members' },
  { action: 'manage_permissions', label: 'Manage Permissions' },
];

export const PermissionManagerPanel: React.FC<PermissionManagerPanelProps> = ({
  project,
  team,
  currentUser: _currentUser,
}) => {
  const [rules, setRules] = useState<ResourcePermission[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // New Rule Modal
  const [showModal, setShowModal] = useState<boolean>(false);
  const [resourceType, setResourceType] = useState<'project' | 'folder' | 'file'>('file');
  const [resourceId, setResourceId] = useState<string>('/src/main.py');
  const [subjectType, setSubjectType] = useState<'role' | 'user'>('role');
  const [subjectId, setSubjectId] = useState<number>(team.roles?.[0]?.id || 1);
  const [action, setAction] = useState<PermissionAction>('edit');
  const [effect, setEffect] = useState<'allow' | 'deny'>('deny');
  const [modalLoading, setModalLoading] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const canManagePermissions =
    team.current_user_role === 'Owner' ||
    team.current_user_role === 'Admin' ||
    team.roles?.find((r) => r.name === team.current_user_role)?.permissions.includes('manage_permissions');

  const loadRules = async () => {
    setLoading(true);
    try {
      const data = await fetchResourcePermissions(project.id);
      setRules(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load resource permissions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRules();
  }, [project.id]);

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalLoading(true);
    setModalError(null);
    try {
      const targetId = resourceType === 'project' ? String(project.id) : resourceId;
      await setResourcePermission(project.id, {
        resource_type: resourceType,
        resource_id: targetId,
        subject_type: subjectType,
        subject_id: subjectId,
        action,
        effect,
      });
      setShowModal(false);
      loadRules();
    } catch (err: any) {
      setModalError(err.message || 'Failed to set permission rule');
    } finally {
      setModalLoading(false);
    }
  };

  const handleDeleteRule = async (permId: number) => {
    if (!confirm('Are you sure you want to delete this resource permission rule?')) return;
    try {
      await deleteResourcePermission(project.id, permId);
      loadRules();
    } catch (err: any) {
      alert(err.message || 'Failed to delete rule');
    }
  };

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
            Resource-Level Access Rules ({project.name})
          </h2>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
            Explicit deny restrictions always override inherited role grants. Explicit allows grant access to private assets.
          </p>
        </div>

        {canManagePermissions && (
          <button
            type="button"
            className="btn-primary-sm"
            onClick={() => setShowModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <Plus size={14} />
            <span>Add Access Rule</span>
          </button>
        )}
      </div>

      {error && (
        <div className="alert-banner alert-error" role="alert" style={{ margin: 0 }}>
          <span>{error}</span>
        </div>
      )}

      {/* Security Principles Banner */}
      <div
        style={{
          background: 'var(--bg-surface-elevated)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-md)',
          padding: '12px 16px',
          display: 'flex',
          gap: '12px',
          fontSize: '0.82rem',
          color: 'var(--text-muted)',
          alignItems: 'center',
        }}
      >
        <Info size={16} style={{ color: 'var(--color-primary)', flexShrink: 0 }} />
        <div>
          <strong style={{ color: 'var(--text-main)' }}>Policy Resolution Engine:</strong> Explicit File Deny &gt; Explicit Folder Deny &gt; Explicit File Allow &gt; Explicit Folder Allow &gt; Role Matrix &gt; Deny by Default.
        </div>
      </div>

      {/* Rules Table */}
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
            gridTemplateColumns: '1.5fr 2.5fr 1.5fr 1.5fr 1fr 0.8fr',
            gap: '10px',
          }}
        >
          <span>LEVEL</span>
          <span>TARGET RESOURCE</span>
          <span>SUBJECT</span>
          <span>ACTION</span>
          <span>EFFECT</span>
          <span style={{ textAlign: 'right' }}>ACTION</span>
        </div>

        {loading ? (
          <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.85rem' }}>
            Loading permission rules...
          </div>
        ) : rules.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.85rem' }}>
            No explicit resource overrides defined. Standard team role permissions apply to all public project assets.
          </div>
        ) : (
          <div>
            {rules.map((rule) => {
              const isDeny = rule.effect === 'deny';
              return (
                <div
                  key={rule.id}
                  style={{
                    padding: '12px 16px',
                    borderBottom: '1px solid var(--border-subtle)',
                    display: 'grid',
                    gridTemplateColumns: '1.5fr 2.5fr 1.5fr 1.5fr 1fr 0.8fr',
                    gap: '10px',
                    alignItems: 'center',
                    fontSize: '0.85rem',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {rule.resource_type === 'project' && <FolderLock size={14} style={{ color: 'var(--color-primary)' }} />}
                    {rule.resource_type === 'folder' && <Folder size={14} style={{ color: 'var(--color-primary)' }} />}
                    {rule.resource_type === 'file' && <FileCode size={14} style={{ color: 'var(--color-primary)' }} />}
                    <span style={{ textTransform: 'capitalize', fontWeight: 500 }}>{rule.resource_type}</span>
                  </div>

                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color: 'var(--text-main)' }}>
                    {rule.resource_type === 'project' ? `Project Root (#${project.id})` : rule.resource_id}
                  </div>

                  <div style={{ color: 'var(--text-muted)' }}>
                    {rule.subject_label || `${rule.subject_type}: ${rule.subject_id}`}
                  </div>

                  <div>
                    <span
                      style={{
                        padding: '2px 6px',
                        borderRadius: 'var(--radius-xs)',
                        background: 'var(--bg-surface-elevated)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '0.78rem',
                        fontWeight: 500,
                      }}
                    >
                      {rule.action}
                    </span>
                  </div>

                  <div>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        background: isDeny ? 'var(--sev-critical-bg)' : 'var(--sev-low-bg)',
                        color: isDeny ? 'var(--sev-critical-text)' : 'var(--sev-low-text)',
                        border: `1px solid ${isDeny ? 'var(--sev-critical-border)' : 'var(--sev-low-border)'}`,
                      }}
                    >
                      {isDeny ? <Lock size={11} /> : <Unlock size={11} />}
                      {rule.effect}
                    </span>
                  </div>

                  <div style={{ textAlign: 'right' }}>
                    {canManagePermissions && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRule(rule.id)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--color-danger)',
                          cursor: 'pointer',
                          padding: '4px',
                        }}
                        title="Delete rule"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Rule Modal */}
      {showModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <div
            style={{
              background: 'var(--bg-panel)',
              border: '1px solid var(--border-medium)',
              borderRadius: 'var(--radius-lg)',
              width: '460px',
              maxWidth: '92vw',
              padding: '24px',
              boxShadow: 'var(--shadow-dropdown)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                Add Resource Access Rule
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            {modalError && (
              <div
                style={{
                  background: 'var(--sev-critical-bg)',
                  color: 'var(--sev-critical-text)',
                  border: '1px solid var(--sev-critical-border)',
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.82rem',
                  marginBottom: '14px',
                }}
              >
                {modalError}
              </div>
            )}

            <form onSubmit={handleCreateRule} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Resource Level
                </label>
                <select
                  value={resourceType}
                  onChange={(e) => setResourceType(e.target.value as any)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-canvas)',
                    color: 'var(--text-main)',
                    fontSize: '0.85rem',
                    boxSizing: 'border-box',
                  }}
                >
                  <option value="file">File (Specific virtual path)</option>
                  <option value="folder">Folder (Hierarchical inheritance)</option>
                  <option value="project">Entire Project</option>
                </select>
              </div>

              {resourceType !== 'project' && (
                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                    Target Path (e.g. /src/auth or /secrets/keys.env)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="/src/secrets.py"
                    value={resourceId}
                    onChange={(e) => setResourceId(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-canvas)',
                      color: 'var(--text-main)',
                      fontSize: '0.85rem',
                      fontFamily: 'var(--font-mono)',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                    Subject Type
                  </label>
                  <select
                    value={subjectType}
                    onChange={(e) => {
                      const st = e.target.value as any;
                      setSubjectType(st);
                      if (st === 'role') {
                        setSubjectId(team.roles?.[0]?.id || 1);
                      } else {
                        setSubjectId(team.members?.[0]?.user_id || 1);
                      }
                    }}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-canvas)',
                      color: 'var(--text-main)',
                      fontSize: '0.85rem',
                      boxSizing: 'border-box',
                    }}
                  >
                    <option value="role">Role</option>
                    <option value="user">Specific User</option>
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                    Target {subjectType === 'role' ? 'Role' : 'Member'}
                  </label>
                  <select
                    value={subjectId}
                    onChange={(e) => setSubjectId(parseInt(e.target.value, 10))}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-canvas)',
                      color: 'var(--text-main)',
                      fontSize: '0.85rem',
                      boxSizing: 'border-box',
                    }}
                  >
                    {subjectType === 'role'
                      ? team.roles?.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))
                      : team.members?.map((m) => (
                          <option key={m.id} value={m.user_id}>
                            {m.full_name} ({m.email})
                          </option>
                        ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                    Action
                  </label>
                  <select
                    value={action}
                    onChange={(e) => setAction(e.target.value as any)}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-canvas)',
                      color: 'var(--text-main)',
                      fontSize: '0.85rem',
                      boxSizing: 'border-box',
                    }}
                  >
                    {ALL_ACTIONS.map((a) => (
                      <option key={a.action} value={a.action}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                    Effect
                  </label>
                  <select
                    value={effect}
                    onChange={(e) => setEffect(e.target.value as any)}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-canvas)',
                      color: 'var(--text-main)',
                      fontSize: '0.85rem',
                      boxSizing: 'border-box',
                    }}
                  >
                    <option value="deny">DENY (Explicit restriction)</option>
                    <option value="allow">ALLOW (Explicit grant)</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
                <button type="button" className="btn-ghost-sm" onClick={() => setShowModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary-sm" disabled={modalLoading}>
                  {modalLoading ? 'Saving...' : 'Enforce Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
