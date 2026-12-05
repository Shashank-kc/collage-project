import React, { useState, useEffect } from 'react';
import {
  GitPullRequest,
  GitBranch,
  FileCode,
  X,
} from 'lucide-react';
import type { Branch, ChangeRequest, Project, Team, User } from '../../types';
import {
  createBranch,
  createChangeRequest,
  fetchBranches,
  fetchChangeRequestDetail,
  fetchChangeRequestDiff,
  fetchChangeRequests,
  mergeChangeRequest,
  submitReview,
} from '../../services/api';

interface ChangeRequestsPanelProps {
  project: Project;
  team: Team;
  currentUser?: User | null;
}

export const ChangeRequestsPanel: React.FC<ChangeRequestsPanelProps> = ({
  project,
  team,
  currentUser: _currentUser,
}) => {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [changeRequests, setChangeRequests] = useState<ChangeRequest[]>([]);
  const [selectedCr, setSelectedCr] = useState<ChangeRequest | null>(null);
  const [crDiffs, setCrDiffs] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [diffLoading, setDiffLoading] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // New Branch Modal
  const [showBranchModal, setShowBranchModal] = useState<boolean>(false);
  const [newBranchName, setNewBranchName] = useState<string>('');
  const [branchLoading, setBranchLoading] = useState<boolean>(false);
  const [branchError, setBranchError] = useState<string | null>(null);

  // New CR Modal
  const [showCrModal, setShowCrModal] = useState<boolean>(false);
  const [crTitle, setCrTitle] = useState<string>('');
  const [crDesc, setCrDesc] = useState<string>('');
  const [sourceBranchId, setSourceBranchId] = useState<number>(0);
  const [targetBranchId, setTargetBranchId] = useState<number>(0);
  const [crLoading, setCrLoading] = useState<boolean>(false);
  const [crError, setCrError] = useState<string | null>(null);

  // Review state
  const [reviewComment, setReviewComment] = useState<string>('');
  const [reviewLoading, setReviewLoading] = useState<boolean>(false);

  const canApprove =
    team.current_user_role === 'Owner' ||
    team.current_user_role === 'Admin' ||
    team.current_user_role === 'Reviewer' ||
    team.roles
      ?.find((r) => r.name === team.current_user_role)
      ?.permissions.includes('approve_changes');

  const loadData = async () => {
    setLoading(true);
    try {
      const [branchData, crData] = await Promise.all([
        fetchBranches(project.id),
        fetchChangeRequests(project.id, statusFilter === 'all' ? undefined : statusFilter),
      ]);
      setBranches(branchData);
      setChangeRequests(crData);

      const mainBranch = branchData.find((b) => b.is_default) || branchData[0];
      if (mainBranch) {
        setTargetBranchId(mainBranch.id);
      }
      const otherBranch = branchData.find((b) => !b.is_default);
      if (otherBranch) {
        setSourceBranchId(otherBranch.id);
      }
    } catch (err: any) {
      console.error('Failed to load branches and change requests:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [project.id, statusFilter]);

  const handleSelectCr = async (cr: ChangeRequest) => {
    setSelectedCr(cr);
    setDiffLoading(true);
    try {
      const detail = await fetchChangeRequestDetail(cr.id);
      setSelectedCr(detail);
      const diffData = await fetchChangeRequestDiff(cr.id);
      setCrDiffs(diffData.diffs || []);
    } catch (err: any) {
      alert(err.message || 'Failed to load diff');
    } finally {
      setDiffLoading(false);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName) return;
    setBranchLoading(true);
    setBranchError(null);
    try {
      await createBranch(project.id, newBranchName);
      setNewBranchName('');
      setShowBranchModal(false);
      loadData();
    } catch (err: any) {
      setBranchError(err.message || 'Failed to create branch');
    } finally {
      setBranchLoading(false);
    }
  };

  const handleCreateCr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!crTitle || !sourceBranchId || !targetBranchId) return;
    setCrLoading(true);
    setCrError(null);
    try {
      await createChangeRequest(project.id, {
        title: crTitle,
        description: crDesc,
        source_branch_id: sourceBranchId,
        target_branch_id: targetBranchId,
      });
      setCrTitle('');
      setCrDesc('');
      setShowCrModal(false);
      loadData();
    } catch (err: any) {
      setCrError(err.message || 'Failed to create change request');
    } finally {
      setCrLoading(false);
    }
  };

  const handleReviewAction = async (status: 'approved' | 'rejected' | 'changes_requested') => {
    if (!selectedCr) return;
    setReviewLoading(true);
    try {
      const updated = await submitReview(selectedCr.id, status, reviewComment);
      setSelectedCr(updated);
      setReviewComment('');
      loadData();
    } catch (err: any) {
      alert(err.message || 'Failed to submit review');
    } finally {
      setReviewLoading(false);
    }
  };

  const handleMerge = async () => {
    if (!selectedCr) return;
    if (!confirm(`Are you sure you want to merge "${selectedCr.title}" into ${selectedCr.target_branch_name}?`)) return;
    try {
      await mergeChangeRequest(selectedCr.id);
      alert('Change request merged successfully!');
      setSelectedCr(null);
      loadData();
    } catch (err: any) {
      alert(err.message || 'Failed to merge change request');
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
            Branches & Code Reviews ({project.name})
          </h2>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
            Develop on isolated branches, submit change requests, review unified diffs, and enforce approval gates before merge.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            type="button"
            className="btn-ghost-sm"
            onClick={() => setShowBranchModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <GitBranch size={14} />
            <span>New Branch</span>
          </button>

          <button
            type="button"
            className="btn-primary-sm"
            onClick={() => setShowCrModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <GitPullRequest size={14} />
            <span>Open Change Request</span>
          </button>
        </div>
      </div>

      {/* Main Grid: CR List on Left, Diff / Review on Right */}
      <div style={{ display: 'grid', gridTemplateColumns: selectedCr ? '1fr 1.6fr' : '1fr', gap: '20px' }}>
        {/* Left Column: CR List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* Filter */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', fontWeight: 600 }}>STATUS:</span>
            {['all', 'open', 'approved', 'merged', 'rejected'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                style={{
                  padding: '3px 8px',
                  borderRadius: 'var(--radius-xs)',
                  border: '1px solid var(--border-subtle)',
                  background: statusFilter === st ? 'var(--color-primary-dim)' : 'var(--bg-canvas)',
                  color: statusFilter === st ? 'var(--color-primary)' : 'var(--text-muted)',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  textTransform: 'uppercase',
                }}
              >
                {st}
              </button>
            ))}
          </div>

          <div
            style={{
              background: 'var(--bg-panel)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
              overflow: 'hidden',
            }}
          >
            {loading ? (
              <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.85rem' }}>
                Loading change requests...
              </div>
            ) : changeRequests.length === 0 ? (
              <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.85rem' }}>
                No change requests found in this project.
              </div>
            ) : (
              changeRequests.map((cr) => {
                const isSelected = selectedCr?.id === cr.id;
                const statusColor =
                  cr.status === 'merged'
                    ? 'var(--color-success)'
                    : cr.status === 'approved'
                    ? 'var(--color-primary)'
                    : cr.status === 'rejected'
                    ? 'var(--color-danger)'
                    : 'var(--color-amber)';

                return (
                  <div
                    key={cr.id}
                    onClick={() => handleSelectCr(cr)}
                    style={{
                      padding: '14px 16px',
                      borderBottom: '1px solid var(--border-subtle)',
                      background: isSelected ? 'var(--bg-surface-elevated)' : 'transparent',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-main)' }}>
                        #{cr.id} {cr.title}
                      </span>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          color: statusColor,
                          border: `1px solid ${statusColor}`,
                          borderRadius: 'var(--radius-xs)',
                          padding: '1px 6px',
                        }}
                      >
                        {cr.status}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                      <span>By {cr.author_name}</span>
                      <span>•</span>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>
                        {cr.source_branch_name} &rarr; {cr.target_branch_name}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Diff & Review Panel */}
        {selectedCr && (
          <div
            style={{
              background: 'var(--bg-panel)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            {/* CR Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 4px 0' }}>
                  #{selectedCr.id} {selectedCr.title}
                </h3>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  {selectedCr.description || 'No description provided.'}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedCr(null)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Diff Viewer */}
            <div>
              <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '8px' }}>
                Unified Code Diff
              </div>

              {diffLoading ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-dim)' }}>
                  Calculating unified diff...
                </div>
              ) : crDiffs.length === 0 ? (
                <div
                  style={{
                    padding: '20px',
                    textAlign: 'center',
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.82rem',
                    color: 'var(--text-dim)',
                  }}
                >
                  No code changes detected between {selectedCr.source_branch_name} and {selectedCr.target_branch_name}.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {crDiffs.map((d) => (
                    <div
                      key={d.file_id}
                      style={{
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 'var(--radius-sm)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          background: 'var(--bg-surface-elevated)',
                          padding: '6px 12px',
                          fontSize: '0.8rem',
                          fontFamily: 'var(--font-mono)',
                          fontWeight: 600,
                          color: 'var(--text-main)',
                          borderBottom: '1px solid var(--border-subtle)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <FileCode size={13} style={{ color: 'var(--color-primary)' }} />
                        <span>{d.path}</span>
                      </div>
                      <pre
                        style={{
                          margin: 0,
                          padding: '10px 12px',
                          background: 'var(--bg-canvas)',
                          fontSize: '0.78rem',
                          fontFamily: 'var(--font-mono)',
                          overflowX: 'auto',
                          lineHeight: 1.45,
                        }}
                      >
                        {d.diff_text.split('\n').map((line: string, idx: number) => {
                          const isAdd = line.startsWith('+') && !line.startsWith('+++');
                          const isDel = line.startsWith('-') && !line.startsWith('---');
                          return (
                            <div
                              key={idx}
                              style={{
                                color: isAdd ? 'var(--color-success)' : isDel ? 'var(--color-danger)' : 'var(--text-muted)',
                                background: isAdd ? 'rgba(26, 127, 55, 0.08)' : isDel ? 'rgba(207, 34, 46, 0.08)' : 'transparent',
                              }}
                            >
                              {line}
                            </div>
                          );
                        })}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Reviews History */}
            {selectedCr.reviews && selectedCr.reviews.length > 0 && (
              <div>
                <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '8px' }}>
                  Review Decisions & Comments
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {selectedCr.reviews.map((rv) => (
                    <div
                      key={rv.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-canvas)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '0.82rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{rv.reviewer_name}</span>
                        <span style={{ fontWeight: 700, textTransform: 'uppercase', fontSize: '0.72rem', color: rv.status === 'approved' ? 'var(--color-success)' : 'var(--color-danger)' }}>
                          {rv.status}
                        </span>
                      </div>
                      {rv.comments && rv.comments.length > 0 && (
                        <div style={{ marginTop: '6px', color: 'var(--text-muted)' }}>
                          {rv.comments.map((c, i) => (
                            <div key={i}>{c.comment}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Review Decision Controls */}
            {selectedCr.status !== 'merged' && (
              <div
                style={{
                  borderTop: '1px solid var(--border-subtle)',
                  paddingTop: '14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                {canApprove ? (
                  <>
                    <textarea
                      placeholder="Add review comment or verification note..."
                      rows={2}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-canvas)',
                        color: 'var(--text-main)',
                        fontSize: '0.82rem',
                        boxSizing: 'border-box',
                      }}
                    />

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => handleReviewAction('rejected')}
                          disabled={reviewLoading}
                          style={{ color: 'var(--color-danger)' }}
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => handleReviewAction('approved')}
                          disabled={reviewLoading}
                          style={{ color: 'var(--color-success)' }}
                        >
                          Approve
                        </button>
                      </div>

                      {selectedCr.status === 'approved' && (
                        <button
                          type="button"
                          className="btn-primary-sm"
                          onClick={handleMerge}
                        >
                          Merge into {selectedCr.target_branch_name}
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-dim)', fontStyle: 'italic' }}>
                    You lack 'approve_changes' permission to approve or merge this request.
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* New Branch Modal */}
      {showBranchModal && (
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
              width: '400px',
              maxWidth: '90vw',
              padding: '24px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                Create Isolated Branch
              </h3>
              <button
                type="button"
                onClick={() => setShowBranchModal(false)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            {branchError && (
              <div style={{ color: 'var(--color-danger)', fontSize: '0.82rem', marginBottom: '10px' }}>
                {branchError}
              </div>
            )}

            <form onSubmit={handleCreateBranch} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Branch Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., feat/secure-auth"
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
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

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button type="button" className="btn-ghost-sm" onClick={() => setShowBranchModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary-sm" disabled={branchLoading}>
                  {branchLoading ? 'Creating...' : 'Create Branch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Change Request Modal */}
      {showCrModal && (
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
              width: '480px',
              maxWidth: '92vw',
              padding: '24px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                Open Change Request
              </h3>
              <button
                type="button"
                onClick={() => setShowCrModal(false)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            {crError && (
              <div style={{ color: 'var(--color-danger)', fontSize: '0.82rem', marginBottom: '10px' }}>
                {crError}
              </div>
            )}

            <form onSubmit={handleCreateCr} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                    Source (Your Branch)
                  </label>
                  <select
                    value={sourceBranchId}
                    onChange={(e) => setSourceBranchId(parseInt(e.target.value, 10))}
                    style={{
                      width: '100%',
                      padding: '8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-canvas)',
                      color: 'var(--text-main)',
                      fontSize: '0.82rem',
                    }}
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                    Target (Base Branch)
                  </label>
                  <select
                    value={targetBranchId}
                    onChange={(e) => setTargetBranchId(parseInt(e.target.value, 10))}
                    style={{
                      width: '100%',
                      padding: '8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-canvas)',
                      color: 'var(--text-main)',
                      fontSize: '0.82rem',
                    }}
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} {b.is_default && '(default)'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Title
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Fix hardcoded credentials in database client"
                  value={crTitle}
                  onChange={(e) => setCrTitle(e.target.value)}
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
                  Description & Remediation Notes
                </label>
                <textarea
                  rows={3}
                  placeholder="Summarize changes and security verifications performed..."
                  value={crDesc}
                  onChange={(e) => setCrDesc(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-canvas)',
                    color: 'var(--text-main)',
                    fontSize: '0.82rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button type="button" className="btn-ghost-sm" onClick={() => setShowCrModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary-sm" disabled={crLoading || sourceBranchId === targetBranchId}>
                  {crLoading ? 'Submitting...' : 'Submit Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
