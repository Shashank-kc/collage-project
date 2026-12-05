-- ============================================================================
-- CodeGuard Teams - PostgreSQL Production Migration Schema
-- ============================================================================
-- This migration script transitions CodeGuard AI and CodeGuard Teams from
-- SQLite development storage to production-grade PostgreSQL (v14+).
--
-- Features:
-- - Strict foreign key constraints with ON DELETE CASCADE / SET NULL
-- - Indexed queries for sub-millisecond RBAC permission resolution
-- - JSONB columns for structured audit logs and change request review comments
-- - Native TIMESTAMPTZ support for precise distributed event ordering
-- ============================================================================

BEGIN;

-- Enable uuid and citext extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "citext";

-- ----------------------------------------------------------------------------
-- 1. CORE USER ACCOUNTS & SESSIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    email CITEXT UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    theme_preference VARCHAR(20) NOT NULL DEFAULT 'system'
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS sessions (
    session_id VARCHAR(128) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- ----------------------------------------------------------------------------
-- 2. TEAMS, ROLES & PERMISSION MATRIX
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS permissions (
    id SERIAL PRIMARY KEY,
    action VARCHAR(50) UNIQUE NOT NULL,
    description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(120) UNIQUE NOT NULL,
    description TEXT DEFAULT '',
    created_by BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_teams_slug ON teams(slug);

CREATE TABLE IF NOT EXISTS roles (
    id BIGSERIAL PRIMARY KEY,
    team_id BIGINT DEFAULT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,
    description VARCHAR(255) DEFAULT '',
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_roles_team ON roles(team_id);

CREATE TABLE IF NOT EXISTS role_permissions (
    role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    action VARCHAR(50) NOT NULL REFERENCES permissions(action) ON DELETE CASCADE,
    PRIMARY KEY (role_id, action)
);

CREATE TABLE IF NOT EXISTS team_members (
    id BIGSERIAL PRIMARY KEY,
    team_id BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    UNIQUE (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members(team_id);
CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id);

CREATE TABLE IF NOT EXISTS team_invitations (
    id VARCHAR(64) PRIMARY KEY,
    team_id BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    email CITEXT NOT NULL,
    role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    invited_by BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invitations_team ON team_invitations(team_id);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON team_invitations(email);

-- ----------------------------------------------------------------------------
-- 3. PROJECTS & RESOURCE PERMISSIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS projects (
    id BIGSERIAL PRIMARY KEY,
    team_id BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    description TEXT DEFAULT '',
    is_public_in_team BOOLEAN NOT NULL DEFAULT TRUE,
    created_by BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_projects_team ON projects(team_id);

CREATE TABLE IF NOT EXISTS project_members (
    id BIGSERIAL PRIMARY KEY,
    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS resource_permissions (
    id BIGSERIAL PRIMARY KEY,
    team_id BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    resource_type VARCHAR(20) NOT NULL CHECK (resource_type IN ('project', 'folder', 'file')),
    resource_id VARCHAR(500) NOT NULL,
    subject_type VARCHAR(20) NOT NULL CHECK (subject_type IN ('role', 'user')),
    subject_id BIGINT NOT NULL,
    action VARCHAR(50) NOT NULL REFERENCES permissions(action) ON DELETE CASCADE,
    effect VARCHAR(10) NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny')),
    created_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_res_perm_lookup ON resource_permissions(project_id, resource_type, resource_id);

-- ----------------------------------------------------------------------------
-- 4. CENTRAL PROJECT STORAGE (VIRTUAL FILESYSTEM & VERSIONING)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS project_files (
    id BIGSERIAL PRIMARY KEY,
    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path VARCHAR(500) NOT NULL,
    name VARCHAR(255) NOT NULL,
    is_directory BOOLEAN NOT NULL DEFAULT FALSE,
    is_private BOOLEAN NOT NULL DEFAULT FALSE,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    current_version_id BIGINT DEFAULT NULL,
    created_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, path)
);
CREATE INDEX IF NOT EXISTS idx_project_files_proj ON project_files(project_id, path);

CREATE TABLE IF NOT EXISTS file_versions (
    id BIGSERIAL PRIMARY KEY,
    file_id BIGINT NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL,
    content TEXT NOT NULL,
    author_id BIGINT NOT NULL REFERENCES users(id),
    commit_message VARCHAR(255) NOT NULL DEFAULT 'Update',
    size_bytes BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_file_versions_file ON file_versions(file_id, version_number DESC);

-- Add foreign key constraint for current_version_id
ALTER TABLE project_files
    DROP CONSTRAINT IF EXISTS fk_project_files_version;
ALTER TABLE project_files
    ADD CONSTRAINT fk_project_files_version
    FOREIGN KEY (current_version_id) REFERENCES file_versions(id) ON DELETE SET NULL;

-- ----------------------------------------------------------------------------
-- 5. BRANCHES, CHANGE REQUESTS & REVIEWS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS branches (
    id BIGSERIAL PRIMARY KEY,
    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    user_id BIGINT NOT NULL REFERENCES users(id),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, name)
);
CREATE INDEX IF NOT EXISTS idx_branches_proj ON branches(project_id);

CREATE TABLE IF NOT EXISTS branch_files (
    id BIGSERIAL PRIMARY KEY,
    branch_id BIGINT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    file_id BIGINT NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (branch_id, file_id)
);

CREATE TABLE IF NOT EXISTS change_requests (
    id BIGSERIAL PRIMARY KEY,
    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    description TEXT DEFAULT '',
    source_branch_id BIGINT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    target_branch_id BIGINT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    author_id BIGINT NOT NULL REFERENCES users(id),
    status VARCHAR(20) NOT NULL DEFAULT 'open',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cr_proj ON change_requests(project_id, status);

CREATE TABLE IF NOT EXISTS reviews (
    id BIGSERIAL PRIMARY KEY,
    change_request_id BIGINT NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
    reviewer_id BIGINT NOT NULL REFERENCES users(id),
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    comments JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_reviews_cr ON reviews(change_request_id);

-- ----------------------------------------------------------------------------
-- 6. LIVE COLLABORATION SESSIONS & WEBSOCKET UPDATES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS collab_sessions (
    id VARCHAR(64) PRIMARY KEY,
    file_id BIGINT NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id VARCHAR(64) NOT NULL,
    read_only BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_collab_file ON collab_sessions(file_id);

CREATE TABLE IF NOT EXISTS document_updates (
    id BIGSERIAL PRIMARY KEY,
    file_id BIGINT NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id),
    update_data TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ----------------------------------------------------------------------------
-- 7. AUDIT LOGGING & COMPLIANCE
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    team_id BIGINT DEFAULT NULL REFERENCES teams(id) ON DELETE SET NULL,
    project_id BIGINT DEFAULT NULL REFERENCES projects(id) ON DELETE SET NULL,
    user_id BIGINT DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    user_email CITEXT NOT NULL,
    action VARCHAR(100) NOT NULL,
    resource_type VARCHAR(50) NOT NULL,
    resource_id VARCHAR(500) NOT NULL,
    ip_address VARCHAR(45) DEFAULT NULL,
    details_json JSONB DEFAULT '{}'::jsonb,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_audit_team ON audit_logs(team_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_proj ON audit_logs(project_id, timestamp DESC);

-- ----------------------------------------------------------------------------
-- 8. SEED SYSTEM PERMISSIONS & ROLES
-- ----------------------------------------------------------------------------
INSERT INTO permissions (action, description) VALUES
    ('view', 'View files, folders, projects, scans and change requests'),
    ('edit', 'Edit and commit file modifications'),
    ('create', 'Create files, folders, branches and change requests'),
    ('delete', 'Delete files, folders, branches and projects'),
    ('upload', 'Upload source files to project'),
    ('download', 'Download project files and source trees'),
    ('scan', 'Run security and code quality scans'),
    ('view_findings', 'View security findings and vulnerability details'),
    ('apply_fixes', 'Apply automated and AI-generated security fixes'),
    ('approve_changes', 'Approve or reject change requests and code reviews'),
    ('export', 'Export security audit reports and compliance logs'),
    ('manage_members', 'Invite, remove and manage team members'),
    ('manage_permissions', 'Configure roles and resource permissions')
ON CONFLICT (action) DO NOTHING;

-- Seed system roles (team_id IS NULL)
INSERT INTO roles (team_id, name, description, is_system, created_at)
VALUES
    (NULL, 'Owner', 'Universal ownership and control over team resources', TRUE, CURRENT_TIMESTAMP),
    (NULL, 'Admin', 'Administrative role managing members and project configurations', TRUE, CURRENT_TIMESTAMP),
    (NULL, 'Developer', 'Active engineering role writing code and proposing changes', TRUE, CURRENT_TIMESTAMP),
    (NULL, 'Reviewer', 'Senior review role inspecting security and approving changes', TRUE, CURRENT_TIMESTAMP),
    (NULL, 'Tester', 'Quality engineering role executing scans and verifying fixes', TRUE, CURRENT_TIMESTAMP),
    (NULL, 'Viewer', 'Read-only observer role with zero modification capabilities', TRUE, CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;

COMMIT;
