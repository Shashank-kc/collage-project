import React, { useState } from 'react';
import {
  UserPlus,
  Shield,
  Trash2,
  Mail,
  X,
  AlertCircle,
  Key,
} from 'lucide-react';
import type { PermissionAction, Team, TeamInvitation, User } from '../../types';
import {
  createCustomRole,
  deleteCustomRole,
  inviteTeamMember,
  removeTeamMember,
  updateMemberRole,
} from '../../services/api';

interface TeamMembersPanelProps {
  team: Team;
  currentUser: User | null;
  onRefreshTeam: () => void;
  invitations: TeamInvitation[];
}

const ALL_ACTIONS: { action: PermissionAction; label: string; desc: string }[] = [
  { action: 'view', label: 'View', desc: 'Read files, projects, and findings' },
  { action: 'edit', label: 'Edit', desc: 'Modify and save document updates' },
  { action: 'create', label: 'Create', desc: 'Create files, folders, and branches' },
  { action: 'delete', label: 'Delete', desc: 'Delete files and projects' },
  { action: 'upload', label: 'Upload', desc: 'Upload source code files' },
  { action: 'download', label: 'Download', desc: 'Download source files' },
  { action: 'scan', label: 'Scan', desc: 'Trigger security and quality scans' },
  { action: 'view_findings', label: 'View Findings', desc: 'Inspect vulnerability details' },
  { action: 'apply_fixes', label: 'Apply Fixes', desc: 'Apply automated and AI remediations' },
  { action: 'approve_changes', label: 'Approve Changes', desc: 'Approve or reject code reviews' },
  { action: 'export', label: 'Export', desc: 'Export compliance reports' },
  { action: 'manage_members', label: 'Manage Members', desc: 'Invite and remove team members' },
  { action: 'manage_permissions', label: 'Manage Permissions', desc: 'Configure roles and rules' },
];

export const TeamMembersPanel: React.FC<TeamMembersPanelProps> = ({
  team,
  currentUser,
  onRefreshTeam,
  invitations,
}) => {
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleId, setInviteRoleId] = useState<number>(
    team.roles?.find((r) => r.name === 'Developer')?.id || 3
  );
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Custom Role Modal state
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [selectedPermissions, setSelectedPermissions] = useState<PermissionAction[]>([
    'view',
    'scan',
    'view_findings',
  ]);
  const [roleLoading, setRoleLoading] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  const canManageMembers =
    team.current_user_role === 'Owner' ||
    team.current_user_role === 'Admin' ||
    team.roles
      ?.find((r) => r.name === team.current_user_role)
      ?.permissions.includes('manage_members');

  const canManageRoles =
    team.current_user_role === 'Owner' ||
    team.current_user_role === 'Admin' ||
    team.roles
      ?.find((r) => r.name === team.current_user_role)
      ?.permissions.includes('manage_permissions');

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail) return;
    setInviteLoading(true);
    setInviteError(null);
    try {
      await inviteTeamMember(team.id, inviteEmail, inviteRoleId);
      setInviteEmail('');
      setShowInviteModal(false);
      onRefreshTeam();
    } catch (err: any) {
      setInviteError(err.message || 'Failed to send invitation');
    } finally {
      setInviteLoading(false);
    }
  };

  const handleRoleChange = async (memberId: number, newRoleId: number) => {
    try {
      await updateMemberRole(team.id, memberId, newRoleId);
      onRefreshTeam();
    } catch (err: any) {
      alert(err.message || 'Failed to update member role');
    }
  };

  const handleRemoveMember = async (memberId: number, memberName: string) => {
    if (!confirm(`Are you sure you want to remove ${memberName} from ${team.name}?`)) return;
    try {
      await removeTeamMember(team.id, memberId);
      onRefreshTeam();
    } catch (err: any) {
      alert(err.message || 'Failed to remove member');
    }
  };

  const handleCreateRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleName) return;
    setRoleLoading(true);
    setRoleError(null);
    try {
      await createCustomRole(team.id, roleName, roleDesc, selectedPermissions);
      setRoleName('');
      setRoleDesc('');
      setSelectedPermissions(['view', 'scan', 'view_findings']);
      setShowRoleModal(false);
      onRefreshTeam();
    } catch (err: any) {
      setRoleError(err.message || 'Failed to create role');
    } finally {
      setRoleLoading(false);
    }
  };

  const handleDeleteRole = async (roleId: number) => {
    if (!confirm('Are you sure you want to delete this custom role?')) return;
    try {
      await deleteCustomRole(team.id, roleId);
      onRefreshTeam();
    } catch (err: any) {
      alert(err.message || 'Failed to delete role');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header bar */}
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
          <h2 style={{ fontSize: '1.2rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
            Team Members & Access Control
          </h2>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
            Manage member credentials, role assignments, and custom role permissions for {team.name}.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          {canManageRoles && (
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => setShowRoleModal(true)}
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <Key size={14} />
              <span>New Custom Role</span>
            </button>
          )}

          {canManageMembers && (
            <button
              type="button"
              className="btn-primary-sm"
              onClick={() => setShowInviteModal(true)}
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <UserPlus size={14} />
              <span>Invite Member</span>
            </button>
          )}
        </div>
      </div>

      {/* Members Table */}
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
            padding: '12px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-elevated)',
            fontWeight: 600,
            fontSize: '0.85rem',
            color: 'var(--text-muted)',
            display: 'grid',
            gridTemplateColumns: '2fr 2fr 1.5fr 1fr',
            gap: '12px',
          }}
        >
          <span>NAME</span>
          <span>EMAIL</span>
          <span>ROLE</span>
          <span style={{ textAlign: 'right' }}>ACTIONS</span>
        </div>

        <div>
          {team.members?.map((m) => {
            const isOwner = m.role_name === 'Owner';
            const isSelf = currentUser?.id === m.user_id;

            return (
              <div
                key={m.id}
                style={{
                  padding: '14px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'grid',
                  gridTemplateColumns: '2fr 2fr 1.5fr 1fr',
                  gap: '12px',
                  alignItems: 'center',
                  fontSize: '0.88rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '50%',
                      background: 'var(--color-primary-dim)',
                      color: 'var(--color-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 600,
                      fontSize: '0.85rem',
                    }}
                  >
                    {m.full_name.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                      {m.full_name} {isSelf && <span style={{ fontSize: '0.75rem', opacity: 0.7 }}>(You)</span>}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                      Joined {new Date(m.joined_at).toLocaleDateString()}
                    </div>
                  </div>
                </div>

                <div style={{ color: 'var(--text-muted)' }}>{m.email}</div>

                <div>
                  {canManageMembers && !isOwner ? (
                    <select
                      className="form-select-sm"
                      value={m.role_id}
                      onChange={(e) => handleRoleChange(m.user_id, parseInt(e.target.value, 10))}
                      style={{
                        padding: '4px 8px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-canvas)',
                        color: 'var(--text-main)',
                        fontSize: '0.82rem',
                      }}
                    >
                      {team.roles?.map((r) => (
                        <option key={r.id} value={r.id} disabled={r.name === 'Owner'}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        background: isOwner ? 'rgba(9, 105, 218, 0.12)' : 'var(--bg-surface-elevated)',
                        color: isOwner ? 'var(--color-primary)' : 'var(--text-muted)',
                      }}
                    >
                      <Shield size={12} />
                      {m.role_name}
                    </span>
                  )}
                </div>

                <div style={{ textAlign: 'right' }}>
                  {canManageMembers && !isOwner && !isSelf && (
                    <button
                      type="button"
                      className="btn-danger-icon"
                      onClick={() => handleRemoveMember(m.user_id, m.full_name)}
                      title="Remove member"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--color-danger)',
                        cursor: 'pointer',
                        padding: '4px',
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pending Invitations */}
      {invitations.length > 0 && (
        <div>
          <h3 style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '10px' }}>
            Pending Invitations ({invitations.length})
          </h3>
          <div
            style={{
              background: 'var(--bg-panel)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
              overflow: 'hidden',
            }}
          >
            {invitations.map((inv) => (
              <div
                key={inv.id}
                style={{
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.85rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Mail size={15} style={{ color: 'var(--text-dim)' }} />
                  <span style={{ fontWeight: 500, color: 'var(--text-main)' }}>{inv.email}</span>
                  <span style={{ color: 'var(--text-dim)', fontSize: '0.78rem' }}>• {inv.role_name}</span>
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                  Expires {new Date(inv.expires_at).toLocaleDateString()}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Available Roles Catalog */}
      <div>
        <h3 style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '12px' }}>
          Team Roles & Permission Profiles
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
            gap: '14px',
          }}
        >
          {team.roles?.map((r) => (
            <div
              key={r.id}
              style={{
                background: 'var(--bg-panel)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.9rem' }}>{r.name}</span>
                {!r.is_system && canManageRoles && (
                  <button
                    type="button"
                    onClick={() => handleDeleteRole(r.id)}
                    style={{ background: 'transparent', border: 'none', color: 'var(--color-danger)', cursor: 'pointer' }}
                    title="Delete custom role"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
                {r.is_system && (
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)', textTransform: 'uppercase' }}>
                    System
                  </span>
                )}
              </div>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>
                {r.description || 'Custom permission set'}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' }}>
                {r.permissions.map((p) => (
                  <span
                    key={p}
                    style={{
                      fontSize: '0.72rem',
                      background: 'var(--bg-surface-elevated)',
                      color: 'var(--text-dim)',
                      padding: '2px 6px',
                      borderRadius: 'var(--radius-xs)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    {p}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Invite Modal */}
      {showInviteModal && (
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
              width: '420px',
              maxWidth: '90vw',
              padding: '24px',
              boxShadow: 'var(--shadow-dropdown)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                Invite Member to {team.name}
              </h3>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            {inviteError && (
              <div
                style={{
                  background: 'var(--sev-critical-bg)',
                  color: 'var(--sev-critical-text)',
                  border: '1px solid var(--sev-critical-border)',
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.82rem',
                  marginBottom: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <AlertCircle size={14} />
                <span>{inviteError}</span>
              </div>
            )}

            <form onSubmit={handleInviteSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  placeholder="developer@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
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
                />
              </div>

              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Assigned Role
                </label>
                <select
                  value={inviteRoleId}
                  onChange={(e) => setInviteRoleId(parseInt(e.target.value, 10))}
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
                  {team.roles?.map((r) => (
                    <option key={r.id} value={r.id} disabled={r.name === 'Owner'}>
                      {r.name} — {r.description}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
                <button type="button" className="btn-ghost-sm" onClick={() => setShowInviteModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary-sm" disabled={inviteLoading}>
                  {inviteLoading ? 'Sending...' : 'Send Invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Role Modal */}
      {showRoleModal && (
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
              width: '560px',
              maxWidth: '92vw',
              padding: '24px',
              maxHeight: '90vh',
              overflowY: 'auto',
              boxShadow: 'var(--shadow-dropdown)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                Create Custom Role
              </h3>
              <button
                type="button"
                onClick={() => setShowRoleModal(false)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            {roleError && (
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
                {roleError}
              </div>
            )}

            <form onSubmit={handleCreateRoleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Role Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Security Auditor"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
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
                />
              </div>

              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Description
                </label>
                <input
                  type="text"
                  placeholder="e.g., Can view findings and run scans without editing files"
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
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
                />
              </div>

              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)', display: 'block', marginBottom: '8px' }}>
                  Assigned Permissions ({selectedPermissions.length})
                </label>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                    gap: '8px',
                    maxHeight: '260px',
                    overflowY: 'auto',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '10px',
                    background: 'var(--bg-canvas)',
                  }}
                >
                  {ALL_ACTIONS.map(({ action, label, desc }) => {
                    const isChecked = selectedPermissions.includes(action);
                    return (
                      <label
                        key={action}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '8px',
                          cursor: 'pointer',
                          fontSize: '0.82rem',
                          color: 'var(--text-main)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedPermissions([...selectedPermissions, action]);
                            } else {
                              setSelectedPermissions(selectedPermissions.filter((p) => p !== action));
                            }
                          }}
                          style={{ marginTop: '3px' }}
                        />
                        <div>
                          <div style={{ fontWeight: 500 }}>{label}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>{desc}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
                <button type="button" className="btn-ghost-sm" onClick={() => setShowRoleModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary-sm" disabled={roleLoading || selectedPermissions.length === 0}>
                  {roleLoading ? 'Creating...' : 'Create Role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
