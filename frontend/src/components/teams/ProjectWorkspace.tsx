import React, { useState, useEffect, useRef } from 'react';
import {
  Folder,
  FolderPlus,
  FileCode,
  FilePlus,
  Upload,
  Download,
  Trash2,
  Lock,
  Play,
  RotateCcw,
  Sparkles,
  History,
  Bot,
  Save,
} from 'lucide-react';
import type {
  CollabUser,
  FileVersion,
  Project,
  ProjectFile,
  Team,
  User,
} from '../../types';
import {
  createProjectFile,
  deleteFile,
  fetchFile,
  fetchFileVersions,
  fetchProjectFiles,
  getFileDownloadUrl,
  rollbackFileVersion,
  scanProjectFile,
  teamAssistantQuery,
  updateFile,
  uploadFileContent,
} from '../../services/api';

interface ProjectWorkspaceProps {
  project: Project;
  team: Team;
  currentUser: User | null;
}

const COLLAB_COLORS = [
  '#0969da',
  '#1a7f37',
  '#9a6700',
  '#8250df',
  '#bf3989',
  '#cf222e',
  '#2da44e',
];

export const ProjectWorkspace: React.FC<ProjectWorkspaceProps> = ({
  project,
  team: _team,
  currentUser: _currentUser,
}) => {
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [activeFile, setActiveFile] = useState<ProjectFile | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [loadingFiles, setLoadingFiles] = useState<boolean>(true);
  const [isReadOnly, setIsReadOnly] = useState<boolean>(false);

  // New File / Folder Modal
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [newFilePath, setNewFilePath] = useState<string>('');
  const [isDir, setIsDir] = useState<boolean>(false);
  const [isPrivate, setIsPrivate] = useState<boolean>(false);

  // Upload Modal
  const [showUploadModal, setShowUploadModal] = useState<boolean>(false);
  const [uploadPath, setUploadPath] = useState<string>('/submission.py');
  const [uploadText, setUploadText] = useState<string>('');
  const [uploadPrivate, setUploadPrivate] = useState<boolean>(false);

  // Live Collaboration & Presence
  const [collaborators, setCollaborators] = useState<CollabUser[]>([]);
  const [collabStatus, setCollabStatus] = useState<'connected' | 'connecting' | 'disconnected'>('disconnected');
  const wsRef = useRef<WebSocket | null>(null);

  // Scanning state
  const [scanning, setScanning] = useState<boolean>(false);
  const [scanResult, setScanResult] = useState<any | null>(null);

  // Version History state
  const [versions, setVersions] = useState<FileVersion[]>([]);
  const commitMessage = 'Updated content';

  // AI Assistant state
  const [aiPrompt, setAiPrompt] = useState<string>('');
  const [aiResponse, setAiResponse] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [showAiPanel, setShowAiPanel] = useState<boolean>(false);

  // Load project files
  const loadFiles = async (preserveActive: boolean = true) => {
    setLoadingFiles(true);
    try {
      const data = await fetchProjectFiles(project.id);
      setFiles(data);
      if ((!activeFile || !preserveActive) && data.length > 0) {
        const firstFile = data.find((f) => !f.is_directory) || data[0];
        if (firstFile && !firstFile.is_directory) {
          selectFile(firstFile.id);
        }
      }
    } catch (err: any) {
      console.error('Failed to load project files:', err);
    } finally {
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    loadFiles(false);
  }, [project.id]);

  // Select and load a file
  const selectFile = async (fileId: number) => {
    try {
      const f = await fetchFile(fileId);
      setActiveFile(f);
      setFileContent(f.content || '');
      setScanResult(null);
      setAiResponse(null);
      loadVersions(fileId);
      connectWebSocket(fileId);
    } catch (err: any) {
      alert(err.message || 'Access denied to this file');
    }
  };

  const loadVersions = async (fileId: number) => {
    try {
      const vList = await fetchFileVersions(fileId);
      setVersions(vList);
    } catch {
      setVersions([]);
    }
  };

  // WebSocket Live Collaboration
  const connectWebSocket = (fileId: number) => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    setCollabStatus('connecting');
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/v1/teams/collab/${fileId}/ws`;

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setCollabStatus('connected');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'init') {
            setIsReadOnly(Boolean(msg.read_only));
            if (msg.content !== undefined) {
              setFileContent(msg.content);
            }
          } else if (msg.type === 'presence') {
            const mapped = (msg.collaborators || []).map((c: any, i: number) => ({
              ...c,
              color: COLLAB_COLORS[i % COLLAB_COLORS.length],
            }));
            setCollaborators(mapped);
          } else if (msg.type === 'edit') {
            if (msg.content !== undefined) {
              setFileContent(msg.content);
            }
          } else if (msg.type === 'error' && msg.code === 'PERMISSION_DENIED') {
            alert(msg.message);
          } else if (msg.type === 'revocation') {
            alert(`Live session terminated: ${msg.reason}`);
            ws.close();
          }
        } catch (e) {
          console.error('WS parse error:', e);
        }
      };

      ws.onclose = () => {
        setCollabStatus('disconnected');
        setCollaborators([]);
      };

      ws.onerror = () => {
        setCollabStatus('disconnected');
      };
    } catch (err) {
      console.error('Failed to open WS:', err);
      setCollabStatus('disconnected');
    }
  };

  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  // Handle local text edit and broadcast
  const handleContentChange = (newVal: string) => {
    if (isReadOnly) return;
    setFileContent(newVal);

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'edit',
          content: newVal,
          save: false,
        })
      );
    }
  };

  const handleSaveVersion = async () => {
    if (!activeFile || isReadOnly) return;
    try {
      await updateFile(activeFile.id, fileContent, commitMessage);
      loadVersions(activeFile.id);
      loadFiles(true);
      alert('File version saved successfully!');
    } catch (err: any) {
      alert(err.message || 'Failed to save version');
    }
  };

  const handleRollback = async (versionId: number) => {
    if (!activeFile || isReadOnly) return;
    if (!confirm('Rollback to this historical version?')) return;
    try {
      const rolled = await rollbackFileVersion(activeFile.id, versionId);
      setFileContent(rolled.content || '');
      loadVersions(activeFile.id);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'edit', content: rolled.content, save: true }));
      }
    } catch (err: any) {
      alert(err.message || 'Failed to rollback version');
    }
  };

  const handleCreateFileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFilePath) return;
    try {
      const created = await createProjectFile(project.id, newFilePath, '', isDir, isPrivate);
      setShowCreateModal(false);
      setNewFilePath('');
      loadFiles(false);
      if (!isDir) {
        selectFile(created.id);
      }
    } catch (err: any) {
      alert(err.message || 'Failed to create resource');
    }
  };

  const handleDeleteFile = async (fileId: number, fileName: string) => {
    if (!confirm(`Permanently delete ${fileName}?`)) return;
    try {
      await deleteFile(fileId);
      loadFiles(false);
      if (activeFile?.id === fileId) {
        setActiveFile(null);
        setFileContent('');
      }
    } catch (err: any) {
      alert(err.message || 'Failed to delete file');
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadText || !uploadPath) return;
    try {
      const uploaded = await uploadFileContent(project.id, uploadPath, uploadText, uploadPrivate);
      setShowUploadModal(false);
      setUploadText('');
      loadFiles(false);
      selectFile(uploaded.id);
    } catch (err: any) {
      alert(err.message || 'Failed to upload file');
    }
  };

  const handleScan = async () => {
    if (!activeFile) return;
    setScanning(true);
    setScanResult(null);
    try {
      const res = await scanProjectFile(project.id, activeFile.id);
      setScanResult(res);
    } catch (err: any) {
      alert(err.message || 'Scan failed or permission denied');
    } finally {
      setScanning(false);
    }
  };

  const handleAiAssistantQuery = async () => {
    if (!aiPrompt) return;
    setAiLoading(true);
    setAiResponse(null);
    try {
      const res = await teamAssistantQuery(project.id, activeFile?.id || null, aiPrompt);
      setAiResponse(res.response);
    } catch (err: any) {
      setAiResponse(`Error: ${err.message || 'Assistant request failed'}`);
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr 340px', gap: '16px', minHeight: '680px' }}>
      {/* ── 1. Left Explorer Panel ── */}
      <div
        style={{
          background: 'var(--bg-panel)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-md)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Explorer Header */}
        <div
          style={{
            padding: '12px 14px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-elevated)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div style={{ fontWeight: 600, fontSize: '0.82rem', letterSpacing: '0.04em', color: 'var(--text-main)' }}>
            FILES & FOLDERS
          </div>

          <div style={{ display: 'flex', gap: '4px' }}>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => {
                setIsDir(false);
                setShowCreateModal(true);
              }}
              title="New File"
              style={{ padding: '3px 6px' }}
            >
              <FilePlus size={14} />
            </button>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => {
                setIsDir(true);
                setShowCreateModal(true);
              }}
              title="New Folder"
              style={{ padding: '3px 6px' }}
            >
              <FolderPlus size={14} />
            </button>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => setShowUploadModal(true)}
              title="Upload Source File"
              style={{ padding: '3px 6px' }}
            >
              <Upload size={14} />
            </button>
          </div>
        </div>

        {/* Tree List */}
        <div style={{ padding: '8px', overflowY: 'auto', flex: 1 }}>
          {loadingFiles ? (
            <div style={{ padding: '16px', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-dim)' }}>
              Loading project tree...
            </div>
          ) : files.length === 0 ? (
            <div style={{ padding: '24px 12px', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-dim)' }}>
              No files in this project repository yet. Click "+" to create one.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              {files.map((f) => {
                const isSelected = activeFile?.id === f.id;
                return (
                  <div
                    key={f.id}
                    onClick={() => {
                      if (!f.is_directory) selectFile(f.id);
                    }}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 'var(--radius-xs)',
                      background: isSelected ? 'var(--bg-surface-elevated)' : 'transparent',
                      color: isSelected ? 'var(--color-primary)' : 'var(--text-main)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '0.82rem',
                      fontFamily: 'var(--font-mono)',
                      cursor: f.is_directory ? 'default' : 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
                      {f.is_directory ? (
                        <Folder size={14} style={{ color: 'var(--color-primary)', flexShrink: 0 }} />
                      ) : (
                        <FileCode size={14} style={{ color: 'var(--text-dim)', flexShrink: 0 }} />
                      )}
                      <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                        {f.path}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      {f.is_private && (
                        <span title="Private asset (Restricted access)">
                          <Lock size={12} style={{ color: 'var(--color-amber)' }} />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteFile(f.id, f.name);
                        }}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text-dim)',
                          cursor: 'pointer',
                          padding: '2px',
                        }}
                        title="Delete"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ── 2. Middle Collaborative Editor ── */}
      <div
        style={{
          background: 'var(--bg-panel)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-md)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Editor Toolbar */}
        <div
          style={{
            padding: '10px 14px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-elevated)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <FileCode size={16} style={{ color: 'var(--color-primary)' }} />
            <span style={{ fontWeight: 600, fontSize: '0.88rem', fontFamily: 'var(--font-mono)', color: 'var(--text-main)' }}>
              {activeFile ? activeFile.path : 'Select a file'}
            </span>

            {isReadOnly && (
              <span
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  padding: '2px 6px',
                  borderRadius: 'var(--radius-xs)',
                  background: 'var(--bg-surface-highlight)',
                  color: 'var(--text-dim)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                Read-Only
              </span>
            )}
          </div>

          {/* Active Collaborators Bar */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: collabStatus === 'connected' ? 'var(--color-success)' : 'var(--color-danger)',
                }}
              />
              <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                {collaborators.length} collaborator{collaborators.length !== 1 ? 's' : ''}
              </span>
            </div>

            {/* Collaborator Avatars */}
            <div style={{ display: 'flex', gap: '2px' }}>
              {collaborators.map((c) => (
                <div
                  key={c.session_id}
                  title={`${c.user_name} (${c.email}) ${c.read_only ? '[Read Only]' : '[Editing]'}`}
                  style={{
                    width: '24px',
                    height: '24px',
                    borderRadius: '50%',
                    background: c.color || 'var(--color-primary)',
                    color: '#fff',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  {c.user_name.charAt(0).toUpperCase()}
                </div>
              ))}
            </div>

            {/* Quick Actions */}
            {activeFile && (
              <div style={{ display: 'flex', gap: '6px', marginLeft: '6px' }}>
                <a
                  href={getFileDownloadUrl(activeFile.id)}
                  download
                  className="btn-ghost-sm"
                  title="Download File"
                  style={{ padding: '4px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  <Download size={13} />
                  <span>Download</span>
                </a>

                <button
                  type="button"
                  className="btn-primary-sm"
                  onClick={handleScan}
                  disabled={scanning}
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  <Play size={13} />
                  <span>{scanning ? 'Scanning...' : 'Run Security Scan'}</span>
                </button>

                {!isReadOnly && (
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onClick={handleSaveVersion}
                    title="Commit snapshot to version history"
                    style={{ padding: '4px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Save size={13} />
                    <span>Save</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Editor Area */}
        <div style={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column' }}>
          <textarea
            value={fileContent}
            readOnly={isReadOnly || !activeFile}
            onChange={(e) => handleContentChange(e.target.value)}
            placeholder={activeFile ? 'Write code here...' : 'Select a file from the explorer.'}
            style={{
              flex: 1,
              width: '100%',
              minHeight: '480px',
              padding: '14px',
              border: 'none',
              background: 'var(--bg-canvas)',
              color: 'var(--text-main)',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.85rem',
              lineHeight: 1.5,
              resize: 'none',
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        </div>

        {/* Scan Summary Bar (Bottom of Editor) */}
        {scanResult && (
          <div
            style={{
              padding: '10px 14px',
              background: 'var(--bg-surface-elevated)',
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.82rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontWeight: 600 }}>Health Score:</span>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: 'var(--radius-xs)',
                    fontWeight: 700,
                    background: scanResult.summary.health_score > 80 ? 'var(--sev-low-bg)' : 'var(--sev-critical-bg)',
                    color: scanResult.summary.health_score > 80 ? 'var(--sev-low-text)' : 'var(--sev-critical-text)',
                  }}
                >
                  {scanResult.summary.health_score} ({scanResult.summary.health_grade})
                </span>
              </div>

              <div>
                Findings: <strong>{scanResult.summary.total_findings}</strong> (Security: {scanResult.summary.security_findings}, Quality: {scanResult.summary.quality_findings})
              </div>
            </div>

            {scanResult.redacted_reason ? (
              <span style={{ color: 'var(--color-amber)', fontSize: '0.78rem' }}>
                {scanResult.redacted_reason}
              </span>
            ) : (
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => setShowAiPanel(true)}
                style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <Sparkles size={13} style={{ color: 'var(--color-primary)' }} />
                <span>AI Fix Proposals</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── 3. Right Panel: Version History & AI Assistant ── */}
      <div
        style={{
          background: 'var(--bg-panel)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-md)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Tab Toggle */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-elevated)',
          }}
        >
          <button
            type="button"
            onClick={() => setShowAiPanel(false)}
            style={{
              flex: 1,
              padding: '10px',
              border: 'none',
              background: !showAiPanel ? 'var(--bg-panel)' : 'transparent',
              fontWeight: 600,
              fontSize: '0.8rem',
              color: !showAiPanel ? 'var(--color-primary)' : 'var(--text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
            }}
          >
            <History size={14} />
            <span>Versions ({versions.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAiPanel(true)}
            style={{
              flex: 1,
              padding: '10px',
              border: 'none',
              background: showAiPanel ? 'var(--bg-panel)' : 'transparent',
              fontWeight: 600,
              fontSize: '0.8rem',
              color: showAiPanel ? 'var(--color-primary)' : 'var(--text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
            }}
          >
            <Bot size={14} />
            <span>AI Security</span>
          </button>
        </div>

        {/* Tab Content: Version History */}
        {!showAiPanel ? (
          <div style={{ padding: '12px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', marginBottom: '4px' }}>
              Immutable commit log for {activeFile?.name || 'this file'}.
            </div>

            {versions.length === 0 ? (
              <div style={{ padding: '20px', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-dim)' }}>
                No version history recorded yet.
              </div>
            ) : (
              versions.map((v) => (
                <div
                  key={v.id}
                  style={{
                    padding: '10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                    fontSize: '0.8rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>v{v.version_number}</span>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => handleRollback(v.id)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--color-primary)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                        }}
                      >
                        <RotateCcw size={12} />
                        <span>Rollback</span>
                      </button>
                    )}
                  </div>
                  <div style={{ color: 'var(--text-muted)' }}>{v.commit_message}</div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                    By {v.author_name || 'Member'} • {new Date(v.created_at).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          /* Tab Content: Permission-Aware AI Assistant */
          <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, overflowY: 'auto' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Ask the CodeGuard AI Assistant to remediate security findings. Inaccessible private files are filtered automatically.
            </div>

            <textarea
              rows={3}
              placeholder="e.g., How should I rewrite this function to prevent SQL injection?"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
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

            <button
              type="button"
              className="btn-primary-sm"
              onClick={handleAiAssistantQuery}
              disabled={aiLoading || !aiPrompt}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
            >
              <Sparkles size={13} />
              <span>{aiLoading ? 'Analyzing Context...' : 'Ask Assistant'}</span>
            </button>

            {aiResponse && (
              <div
                style={{
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '12px',
                  fontSize: '0.82rem',
                  color: 'var(--text-main)',
                  lineHeight: 1.5,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {aiResponse}
              </div>
            )}
          </div>
        )}
      </div>

      {/* New File / Folder Modal */}
      {showCreateModal && (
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
            <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 14px 0' }}>
              Create New {isDir ? 'Folder' : 'File'}
            </h3>

            <form onSubmit={handleCreateFileSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Virtual Path
                </label>
                <input
                  type="text"
                  required
                  placeholder={isDir ? '/src/components' : '/src/auth.py'}
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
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

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.82rem', color: 'var(--text-main)' }}>
                <input
                  type="checkbox"
                  checked={isPrivate}
                  onChange={(e) => setIsPrivate(e.target.checked)}
                />
                <span>Private Resource (Restrict access to Owner/Admin & explicit grants)</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button type="button" className="btn-ghost-sm" onClick={() => setShowCreateModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary-sm">
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Upload Modal */}
      {showUploadModal && (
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
            <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 14px 0' }}>
              Upload Source Code File
            </h3>

            <form onSubmit={handleUploadSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Target Virtual Path
                </label>
                <input
                  type="text"
                  required
                  placeholder="/models/user.py"
                  value={uploadPath}
                  onChange={(e) => setUploadPath(e.target.value)}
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

              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '6px' }}>
                  Source Content (Paste UTF-8 Code)
                </label>
                <textarea
                  rows={6}
                  required
                  placeholder="def main(): ..."
                  value={uploadText}
                  onChange={(e) => setUploadText(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-canvas)',
                    color: 'var(--text-main)',
                    fontSize: '0.82rem',
                    fontFamily: 'var(--font-mono)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.82rem', color: 'var(--text-main)' }}>
                <input
                  type="checkbox"
                  checked={uploadPrivate}
                  onChange={(e) => setUploadPrivate(e.target.checked)}
                />
                <span>Private File (Access restricted to Owner/Admin by default)</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button type="button" className="btn-ghost-sm" onClick={() => setShowUploadModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary-sm">
                  Upload to Repository
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
