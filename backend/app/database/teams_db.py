"""
CodeGuard Teams - Database Management & Repository Layer
=========================================================
Implements table schemas, indexing, seeds, and transactional database
operations for teams, projects, permissions, storage, collaboration,
and audit logs.
"""

from datetime import datetime, timezone, timedelta
import json
import logging
import re
import secrets
import sqlite3
from typing import Any, Dict, List, Optional, Tuple

from app.database.session import get_db_connection

logger = logging.getLogger(__name__)

ALL_ACTIONS = [
    ("view", "View files, folders, projects, scans and change requests"),
    ("edit", "Edit and commit file modifications"),
    ("create", "Create files, folders, branches and change requests"),
    ("delete", "Delete files, folders, branches and projects"),
    ("upload", "Upload source files to project"),
    ("download", "Download project files and source trees"),
    ("scan", "Run security and code quality scans"),
    ("view_findings", "View security findings and vulnerability details"),
    ("apply_fixes", "Apply automated and AI-generated security fixes"),
    ("approve_changes", "Approve or reject change requests and code reviews"),
    ("export", "Export security audit reports and compliance logs"),
    ("manage_members", "Invite, remove and manage team members"),
    ("manage_permissions", "Configure roles and resource permissions"),
]

SYSTEM_ROLES = {
    "Owner": [a[0] for a in ALL_ACTIONS],
    "Admin": [a[0] for a in ALL_ACTIONS],
    "Developer": ["view", "edit", "create", "upload", "download", "scan", "view_findings", "apply_fixes"],
    "Reviewer": ["view", "download", "scan", "view_findings", "approve_changes"],
    "Tester": ["view", "scan", "view_findings"],
    "Viewer": ["view"],
}


def init_teams_schema(conn: sqlite3.Connection) -> None:
    """Initializes CodeGuard Teams tables and seeds system roles/permissions."""
    # 1. Permissions definition table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS permissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            action TEXT UNIQUE NOT NULL,
            description TEXT NOT NULL
        )
    """)

    # 2. Roles table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS roles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            team_id INTEGER DEFAULT NULL,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            is_system INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_roles_team ON roles(team_id)")

    # 3. Role-Permission mappings
    conn.execute("""
        CREATE TABLE IF NOT EXISTS role_permissions (
            role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
            action TEXT NOT NULL REFERENCES permissions(action) ON DELETE CASCADE,
            PRIMARY KEY (role_id, action)
        )
    """)

    # 4. Teams table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS teams (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            slug TEXT UNIQUE NOT NULL,
            description TEXT DEFAULT '',
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    """)
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_slug ON teams(slug)")

    # 5. Team Members table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS team_members (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            role_id INTEGER NOT NULL REFERENCES roles(id),
            joined_at TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            UNIQUE(team_id, user_id)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members(team_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id)")

    # 6. Team Invitations table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS team_invitations (
            id TEXT PRIMARY KEY,
            team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
            email TEXT NOT NULL COLLATE NOCASE,
            role_id INTEGER NOT NULL REFERENCES roles(id),
            invited_by INTEGER NOT NULL REFERENCES users(id),
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_invitations_team ON team_invitations(team_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_invitations_email ON team_invitations(email)")

    # 7. Projects table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            is_public_in_team INTEGER NOT NULL DEFAULT 1,
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_projects_team ON projects(team_id)")

    # 8. Project Members table (explicit project assignments)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS project_members (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            role_id INTEGER NOT NULL REFERENCES roles(id),
            joined_at TEXT NOT NULL,
            UNIQUE(project_id, user_id)
        )
    """)

    # 9. Resource Permissions table (Project, Folder, File level grants / explicit denies)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS resource_permissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            resource_type TEXT NOT NULL,
            resource_id TEXT NOT NULL,
            subject_type TEXT NOT NULL,
            subject_id INTEGER NOT NULL,
            action TEXT NOT NULL,
            effect TEXT NOT NULL DEFAULT 'allow',
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_res_perm_lookup ON resource_permissions(project_id, resource_type, resource_id)")

    # 10. Project Files table (Virtual Filesystem)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS project_files (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            path TEXT NOT NULL,
            name TEXT NOT NULL,
            is_directory INTEGER NOT NULL DEFAULT 0,
            is_private INTEGER NOT NULL DEFAULT 0,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            current_version_id INTEGER DEFAULT NULL,
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, path)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_files_proj ON project_files(project_id, path)")

    # 11. File Versions table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS file_versions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
            version_number INTEGER NOT NULL,
            content TEXT NOT NULL,
            author_id INTEGER NOT NULL REFERENCES users(id),
            commit_message TEXT NOT NULL DEFAULT 'Update',
            size_bytes INTEGER NOT NULL,
            created_at TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_file_versions_file ON file_versions(file_id, version_number DESC)")

    # 12. Branches table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS branches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            user_id INTEGER NOT NULL REFERENCES users(id),
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            UNIQUE(project_id, name)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_branches_proj ON branches(project_id)")

    # 13. Branch Files table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS branch_files (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
            file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
            content TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(branch_id, file_id)
        )
    """)

    # 14. Change Requests table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS change_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            description TEXT DEFAULT '',
            source_branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
            target_branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
            author_id INTEGER NOT NULL REFERENCES users(id),
            status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_cr_proj ON change_requests(project_id, status)")

    # 15. Reviews table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            change_request_id INTEGER NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
            reviewer_id INTEGER NOT NULL REFERENCES users(id),
            status TEXT NOT NULL DEFAULT 'pending',
            comments TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_reviews_cr ON reviews(change_request_id)")

    # 16. Collab Sessions table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS collab_sessions (
            id TEXT PRIMARY KEY,
            file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            client_id TEXT NOT NULL,
            read_only INTEGER NOT NULL DEFAULT 0,
            joined_at TEXT NOT NULL,
            last_seen TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_collab_file ON collab_sessions(file_id)")

    # 17. Document Updates (CRDT / operation persistence)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS document_updates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id),
            update_data TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)

    # 18. Audit Logs table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            team_id INTEGER DEFAULT NULL REFERENCES teams(id) ON DELETE SET NULL,
            project_id INTEGER DEFAULT NULL REFERENCES projects(id) ON DELETE SET NULL,
            user_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
            user_email TEXT NOT NULL,
            action TEXT NOT NULL,
            resource_type TEXT NOT NULL,
            resource_id TEXT NOT NULL,
            ip_address TEXT DEFAULT NULL,
            details_json TEXT DEFAULT '{}',
            timestamp TEXT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_audit_team ON audit_logs(team_id, timestamp DESC)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_audit_proj ON audit_logs(project_id, timestamp DESC)")

    # Seed Permissions
    for action, desc in ALL_ACTIONS:
        conn.execute("""
            INSERT OR IGNORE INTO permissions (action, description) VALUES (?, ?)
        """, (action, desc))

    # Seed System Roles
    now_iso = datetime.now(timezone.utc).isoformat()
    for role_name, actions in SYSTEM_ROLES.items():
        row = conn.execute("SELECT id FROM roles WHERE team_id IS NULL AND name = ?", (role_name,)).fetchone()
        if not row:
            cur = conn.execute("""
                INSERT INTO roles (team_id, name, description, is_system, created_at)
                VALUES (NULL, ?, ?, 1, ?)
            """, (role_name, f"Standard system {role_name} role", now_iso))
            role_id = cur.lastrowid
        else:
            role_id = row["id"]

        for action in actions:
            conn.execute("""
                INSERT OR IGNORE INTO role_permissions (role_id, action) VALUES (?, ?)
            """, (role_id, action))


# =========================================================================
# AUDIT LOGGING
# =========================================================================
def log_audit_event(
    action: str,
    resource_type: str,
    resource_id: str,
    user_email: str,
    user_id: Optional[int] = None,
    team_id: Optional[int] = None,
    project_id: Optional[int] = None,
    ip_address: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
) -> int:
    """Writes an immutable, structured audit log entry."""
    now_iso = datetime.now(timezone.utc).isoformat()
    details_str = json.dumps(details or {})
    with get_db_connection() as conn:
        if team_id is None and project_id is not None:
            p_row = conn.execute("SELECT team_id FROM projects WHERE id = ?", (project_id,)).fetchone()
            if p_row:
                team_id = p_row["team_id"]

        cursor = conn.execute("""
            INSERT INTO audit_logs (
                team_id, project_id, user_id, user_email, action,
                resource_type, resource_id, ip_address, details_json, timestamp
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            team_id, project_id, user_id, user_email, action,
            resource_type, str(resource_id), ip_address, details_str, now_iso
        ))
        return cursor.lastrowid or 0


def get_audit_logs(
    team_id: Optional[int] = None,
    project_id: Optional[int] = None,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    """Retrieves recent audit logs filtered by team or project."""
    with get_db_connection() as conn:
        if project_id is not None:
            rows = conn.execute("""
                SELECT id, team_id, project_id, user_id, user_email, action,
                       resource_type, resource_id, ip_address, details_json, timestamp
                FROM audit_logs
                WHERE project_id = ?
                ORDER BY id DESC LIMIT ?
            """, (project_id, limit)).fetchall()
        elif team_id is not None:
            rows = conn.execute("""
                SELECT id, team_id, project_id, user_id, user_email, action,
                       resource_type, resource_id, ip_address, details_json, timestamp
                FROM audit_logs
                WHERE team_id = ?
                ORDER BY id DESC LIMIT ?
            """, (team_id, limit)).fetchall()
        else:
            rows = conn.execute("""
                SELECT id, team_id, project_id, user_id, user_email, action,
                       resource_type, resource_id, ip_address, details_json, timestamp
                FROM audit_logs
                ORDER BY id DESC LIMIT ?
            """, (limit,)).fetchall()

    results = []
    for r in rows:
        item = dict(r)
        try:
            item["details"] = json.loads(item.get("details_json") or "{}")
        except Exception:
            item["details"] = {}
        results.append(item)
    return results


# =========================================================================
# TEAMS MANAGEMENT REPOSITORY
# =========================================================================
def create_team(name: str, created_by: int, description: str = "") -> Dict[str, Any]:
    """Creates a team, assigns creator as Owner, and creates a default project."""
    now_iso = datetime.now(timezone.utc).isoformat()
    # Generate URL-friendly slug
    base_slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "team"
    slug = f"{base_slug}-{secrets.token_hex(3)}"

    with get_db_connection() as conn:
        cur = conn.execute("""
            INSERT INTO teams (name, slug, description, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (name.strip(), slug, description.strip(), created_by, now_iso, now_iso))
        team_id = cur.lastrowid

        # Find Owner role id
        owner_role = conn.execute(
            "SELECT id FROM roles WHERE team_id IS NULL AND name = 'Owner'"
        ).fetchone()
        owner_role_id = owner_role["id"] if owner_role else 1

        # Add creator as Owner
        conn.execute("""
            INSERT INTO team_members (team_id, user_id, role_id, joined_at, status)
            VALUES (?, ?, ?, ?, 'active')
        """, (team_id, created_by, owner_role_id, now_iso))

        # Create default starter project
        proj_cur = conn.execute("""
            INSERT INTO projects (team_id, name, description, is_public_in_team, created_by, created_at, updated_at)
            VALUES (?, 'Main Project', 'Default team project repository', 1, ?, ?, ?)
        """, (team_id, created_by, now_iso, now_iso))
        project_id = proj_cur.lastrowid

        # Create 'main' branch
        conn.execute("""
            INSERT INTO branches (project_id, name, user_id, is_default, created_at)
            VALUES (?, 'main', ?, 1, ?)
        """, (project_id, created_by, now_iso))

        # Create README.md
        readme_content = f"# {name} Repository\n\nWelcome to your CodeGuard Teams shared project storage.\n"
        file_cur = conn.execute("""
            INSERT INTO project_files (project_id, path, name, is_directory, is_private, size_bytes, created_by, created_at, updated_at)
            VALUES (?, '/README.md', 'README.md', 0, 0, ?, ?, ?, ?)
        """, (project_id, len(readme_content), created_by, now_iso, now_iso))
        file_id = file_cur.lastrowid

        v_cur = conn.execute("""
            INSERT INTO file_versions (file_id, version_number, content, author_id, commit_message, size_bytes, created_at)
            VALUES (?, 1, ?, ?, 'Initial commit', ?, ?)
        """, (file_id, readme_content, created_by, len(readme_content), now_iso))
        v_id = v_cur.lastrowid

        conn.execute("UPDATE project_files SET current_version_id = ? WHERE id = ?", (v_id, file_id))

    return get_team_by_id(team_id, user_id=created_by) or {}


def get_team_by_id(team_id: int, user_id: Optional[int] = None) -> Optional[Dict[str, Any]]:
    """Retrieves team details including member count, project count, and requesting user's role."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT t.id, t.name, t.slug, t.description, t.created_by, t.created_at, t.updated_at,
                   (SELECT COUNT(*) FROM team_members WHERE team_id = t.id AND status = 'active') as member_count,
                   (SELECT COUNT(*) FROM projects WHERE team_id = t.id) as project_count
            FROM teams t
            WHERE t.id = ?
        """, (team_id,)).fetchone()

        if not row:
            return None

        data = dict(row)
        data["current_user_role"] = None
        if user_id is not None:
            mem = conn.execute("""
                SELECT r.name as role_name
                FROM team_members tm
                JOIN roles r ON tm.role_id = r.id
                WHERE tm.team_id = ? AND tm.user_id = ? AND tm.status = 'active'
            """, (team_id, user_id)).fetchone()
            if mem:
                data["current_user_role"] = mem["role_name"]

        return data


def get_user_teams(user_id: int) -> List[Dict[str, Any]]:
    """Retrieves all teams the user is an active member of."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT t.id, t.name, t.slug, t.description, t.created_by, t.created_at, t.updated_at,
                   r.name as current_user_role,
                   (SELECT COUNT(*) FROM team_members WHERE team_id = t.id AND status = 'active') as member_count,
                   (SELECT COUNT(*) FROM projects WHERE team_id = t.id) as project_count
            FROM team_members tm
            JOIN teams t ON tm.team_id = t.id
            JOIN roles r ON tm.role_id = r.id
            WHERE tm.user_id = ? AND tm.status = 'active'
            ORDER BY t.updated_at DESC
        """, (user_id,)).fetchall()
        return [dict(r) for r in rows]


def update_team(team_id: int, name: Optional[str] = None, description: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Updates team metadata."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        if name and description is not None:
            conn.execute("""
                UPDATE teams SET name = ?, description = ?, updated_at = ? WHERE id = ?
            """, (name.strip(), description.strip(), now_iso, team_id))
        elif name:
            conn.execute("""
                UPDATE teams SET name = ?, updated_at = ? WHERE id = ?
            """, (name.strip(), now_iso, team_id))
        elif description is not None:
            conn.execute("""
                UPDATE teams SET description = ?, updated_at = ? WHERE id = ?
            """, (description.strip(), now_iso, team_id))
    return get_team_by_id(team_id)


def delete_team(team_id: int) -> bool:
    """Permanently deletes a team and cascade cleans up records."""
    with get_db_connection() as conn:
        cur = conn.execute("DELETE FROM teams WHERE id = ?", (team_id,))
        return cur.rowcount > 0


# =========================================================================
# TEAM MEMBERS & INVITATIONS
# =========================================================================
def get_team_members(team_id: int) -> List[Dict[str, Any]]:
    """Retrieves all active members of a team with their assigned roles."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT tm.id, tm.team_id, tm.user_id, u.email, u.full_name,
                   tm.role_id, r.name as role_name, tm.joined_at, tm.status
            FROM team_members tm
            JOIN users u ON tm.user_id = u.id
            JOIN roles r ON tm.role_id = r.id
            WHERE tm.team_id = ? AND tm.status = 'active'
            ORDER BY tm.id ASC
        """, (team_id,)).fetchall()
        return [dict(r) for r in rows]


def get_team_member(team_id: int, user_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves specific member record in a team."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT tm.id, tm.team_id, tm.user_id, u.email, u.full_name,
                   tm.role_id, r.name as role_name, tm.joined_at, tm.status
            FROM team_members tm
            JOIN users u ON tm.user_id = u.id
            JOIN roles r ON tm.role_id = r.id
            WHERE tm.team_id = ? AND tm.user_id = ? AND tm.status = 'active'
        """, (team_id, user_id)).fetchone()
        return dict(row) if row else None


def add_team_member(team_id: int, user_id: int, role_id: int) -> Dict[str, Any]:
    """Adds or activates a user as a member of the team."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        conn.execute("""
            INSERT INTO team_members (team_id, user_id, role_id, joined_at, status)
            VALUES (?, ?, ?, ?, 'active')
            ON CONFLICT(team_id, user_id) DO UPDATE SET
                role_id = excluded.role_id,
                status = 'active',
                joined_at = excluded.joined_at
        """, (team_id, user_id, role_id, now_iso))
    member = get_team_member(team_id, user_id)
    return member or {}


def update_member_role(team_id: int, user_id: int, new_role_id: int) -> bool:
    """Updates a team member's role."""
    with get_db_connection() as conn:
        cur = conn.execute("""
            UPDATE team_members SET role_id = ? WHERE team_id = ? AND user_id = ?
        """, (new_role_id, team_id, user_id))
        return cur.rowcount > 0


def remove_team_member(team_id: int, user_id: int) -> bool:
    """Removes a member from the team and revokes any active collab sessions."""
    with get_db_connection() as conn:
        cur = conn.execute("""
            DELETE FROM team_members WHERE team_id = ? AND user_id = ?
        """, (team_id, user_id))
        # Invalidate any open collab sessions in projects belonging to this team
        conn.execute("""
            DELETE FROM collab_sessions WHERE user_id = ? AND file_id IN (
                SELECT pf.id FROM project_files pf
                JOIN projects p ON pf.project_id = p.id
                WHERE p.team_id = ?
            )
        """, (user_id, team_id))
        return cur.rowcount > 0


def create_team_invitation(team_id: int, email: str, role_id: int, invited_by: int) -> Dict[str, Any]:
    """Creates a signed invitation token with 7-day expiration."""
    invite_id = secrets.token_urlsafe(24)
    now_dt = datetime.now(timezone.utc)
    expires_dt = now_dt + timedelta(days=7)

    with get_db_connection() as conn:
        conn.execute("""
            INSERT INTO team_invitations (id, team_id, email, role_id, invited_by, status, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
        """, (invite_id, team_id, email.lower().strip(), role_id, invited_by, now_dt.isoformat(), expires_dt.isoformat()))

    return get_invitation_by_id(invite_id) or {}


def get_invitation_by_id(invite_id: str) -> Optional[Dict[str, Any]]:
    """Retrieves an invitation by token."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT ti.id, ti.team_id, t.name as team_name, ti.email,
                   ti.role_id, r.name as role_name, ti.invited_by,
                   u.full_name as inviter_name, ti.status, ti.created_at, ti.expires_at
            FROM team_invitations ti
            JOIN teams t ON ti.team_id = t.id
            JOIN roles r ON ti.role_id = r.id
            JOIN users u ON ti.invited_by = u.id
            WHERE ti.id = ?
        """, (invite_id,)).fetchone()
        return dict(row) if row else None


def list_team_invitations(team_id: int) -> List[Dict[str, Any]]:
    """Lists pending invitations for a team."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT ti.id, ti.team_id, t.name as team_name, ti.email,
                   ti.role_id, r.name as role_name, ti.invited_by,
                   u.full_name as inviter_name, ti.status, ti.created_at, ti.expires_at
            FROM team_invitations ti
            JOIN teams t ON ti.team_id = t.id
            JOIN roles r ON ti.role_id = r.id
            JOIN users u ON ti.invited_by = u.id
            WHERE ti.team_id = ? AND ti.status = 'pending'
            ORDER BY ti.created_at DESC
        """, (team_id,)).fetchall()
        return [dict(r) for r in rows]


def accept_team_invitation(invite_id: str, user_id: int, user_email: str) -> bool:
    """Accepts an invitation, adding the user to the team."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        inv = conn.execute("""
            SELECT team_id, email, role_id, status, expires_at
            FROM team_invitations WHERE id = ?
        """, (invite_id,)).fetchone()

        if not inv or inv["status"] != "pending":
            return False

        if inv["expires_at"] < now_iso:
            conn.execute("UPDATE team_invitations SET status = 'expired' WHERE id = ?", (invite_id,))
            return False

        if inv["email"].lower() != user_email.lower():
            return False

        # Add user as member
        conn.execute("""
            INSERT INTO team_members (team_id, user_id, role_id, joined_at, status)
            VALUES (?, ?, ?, ?, 'active')
            ON CONFLICT(team_id, user_id) DO UPDATE SET
                role_id = excluded.role_id,
                status = 'active'
        """, (inv["team_id"], user_id, inv["role_id"], now_iso))

        conn.execute("UPDATE team_invitations SET status = 'accepted' WHERE id = ?", (invite_id,))
        return True


def revoke_team_invitation(invite_id: str) -> bool:
    """Revokes a pending invitation."""
    with get_db_connection() as conn:
        cur = conn.execute("""
            UPDATE team_invitations SET status = 'revoked' WHERE id = ? AND status = 'pending'
        """, (invite_id,))
        return cur.rowcount > 0


# =========================================================================
# ROLES & CUSTOM ROLES REPOSITORY
# =========================================================================
def get_team_roles(team_id: Optional[int] = None) -> List[Dict[str, Any]]:
    """Retrieves all system roles plus custom roles belonging to this team."""
    with get_db_connection() as conn:
        if team_id is not None:
            rows = conn.execute("""
                SELECT id, team_id, name, description, is_system, created_at
                FROM roles
                WHERE team_id IS NULL OR team_id = ?
                ORDER BY is_system DESC, id ASC
            """, (team_id,)).fetchall()
        else:
            rows = conn.execute("""
                SELECT id, team_id, name, description, is_system, created_at
                FROM roles
                WHERE team_id IS NULL
                ORDER BY id ASC
            """).fetchall()

        results = []
        for r in rows:
            role = dict(r)
            perms = conn.execute("""
                SELECT action FROM role_permissions WHERE role_id = ? ORDER BY action ASC
            """, (role["id"],)).fetchall()
            role["permissions"] = [p["action"] for p in perms]
            results.append(role)
        return results


def get_role_by_id(role_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves role details with permissions."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT id, team_id, name, description, is_system, created_at
            FROM roles WHERE id = ?
        """, (role_id,)).fetchone()
        if not row:
            return None
        role = dict(row)
        perms = conn.execute("""
            SELECT action FROM role_permissions WHERE role_id = ? ORDER BY action ASC
        """, (role_id,)).fetchall()
        role["permissions"] = [p["action"] for p in perms]
        return role


def create_custom_role(team_id: int, name: str, description: str, permissions: List[str]) -> Dict[str, Any]:
    """Creates a new team-specific custom role with assigned permissions."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        cur = conn.execute("""
            INSERT INTO roles (team_id, name, description, is_system, created_at)
            VALUES (?, ?, ?, 0, ?)
        """, (team_id, name.strip(), description.strip(), now_iso))
        role_id = cur.lastrowid

        for act in permissions:
            conn.execute("""
                INSERT OR IGNORE INTO role_permissions (role_id, action) VALUES (?, ?)
            """, (role_id, act))

    role = get_role_by_id(role_id)
    return role or {}


def update_custom_role(role_id: int, team_id: int, name: Optional[str] = None, description: Optional[str] = None, permissions: Optional[List[str]] = None) -> Optional[Dict[str, Any]]:
    """Updates a custom role's metadata and permissions."""
    with get_db_connection() as conn:
        # Check that it's a non-system role for this team
        check = conn.execute("SELECT id FROM roles WHERE id = ? AND team_id = ? AND is_system = 0", (role_id, team_id)).fetchone()
        if not check:
            return None

        if name:
            conn.execute("UPDATE roles SET name = ? WHERE id = ?", (name.strip(), role_id))
        if description is not None:
            conn.execute("UPDATE roles SET description = ? WHERE id = ?", (description.strip(), role_id))

        if permissions is not None:
            conn.execute("DELETE FROM role_permissions WHERE role_id = ?", (role_id,))
            for act in permissions:
                conn.execute("INSERT OR IGNORE INTO role_permissions (role_id, action) VALUES (?, ?)", (role_id, act))

    return get_role_by_id(role_id)


def delete_custom_role(role_id: int, team_id: int) -> bool:
    """Deletes a custom role if not currently assigned to members."""
    with get_db_connection() as conn:
        # Check usage
        in_use = conn.execute("SELECT COUNT(*) as count FROM team_members WHERE role_id = ?", (role_id,)).fetchone()
        if in_use and in_use["count"] > 0:
            return False

        cur = conn.execute("DELETE FROM roles WHERE id = ? AND team_id = ? AND is_system = 0", (role_id, team_id))
        return cur.rowcount > 0


# =========================================================================
# PROJECTS REPOSITORY
# =========================================================================
def create_project(team_id: int, name: str, created_by: int, description: str = "", is_public_in_team: bool = True) -> Dict[str, Any]:
    """Creates a new project in the team with a default 'main' branch and README.md."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        cur = conn.execute("""
            INSERT INTO projects (team_id, name, description, is_public_in_team, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (team_id, name.strip(), description.strip(), 1 if is_public_in_team else 0, created_by, now_iso, now_iso))
        project_id = cur.lastrowid

        # Create 'main' branch
        conn.execute("""
            INSERT INTO branches (project_id, name, user_id, is_default, created_at)
            VALUES (?, 'main', ?, 1, ?)
        """, (project_id, created_by, now_iso))

        # Create README.md
        readme_content = f"# {name}\n\nProject created in CodeGuard Teams.\n"
        file_cur = conn.execute("""
            INSERT INTO project_files (project_id, path, name, is_directory, is_private, size_bytes, created_by, created_at, updated_at)
            VALUES (?, '/README.md', 'README.md', 0, 0, ?, ?, ?, ?)
        """, (project_id, len(readme_content), created_by, now_iso, now_iso))
        file_id = file_cur.lastrowid

        v_cur = conn.execute("""
            INSERT INTO file_versions (file_id, version_number, content, author_id, commit_message, size_bytes, created_at)
            VALUES (?, 1, ?, ?, 'Initial commit', ?, ?)
        """, (file_id, readme_content, created_by, len(readme_content), now_iso))
        v_id = v_cur.lastrowid

        conn.execute("UPDATE project_files SET current_version_id = ? WHERE id = ?", (v_id, file_id))

    return get_project_by_id(project_id) or {}


def get_project_by_id(project_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves project metadata with file count."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT p.id, p.team_id, p.name, p.description, p.is_public_in_team,
                   p.created_by, p.created_at, p.updated_at,
                   (SELECT COUNT(*) FROM project_files WHERE project_id = p.id AND is_directory = 0) as file_count
            FROM projects p
            WHERE p.id = ?
        """, (project_id,)).fetchone()
        if not row:
            return None
        res = dict(row)
        res["is_public_in_team"] = bool(res["is_public_in_team"])
        return res


def list_team_projects(team_id: int, user_id: Optional[int] = None) -> List[Dict[str, Any]]:
    """Lists projects within a team accessible to user."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT p.id, p.team_id, p.name, p.description, p.is_public_in_team,
                   p.created_by, p.created_at, p.updated_at,
                   (SELECT COUNT(*) FROM project_files WHERE project_id = p.id AND is_directory = 0) as file_count
            FROM projects p
            WHERE p.team_id = ?
            ORDER BY p.updated_at DESC
        """, (team_id,)).fetchall()

        results = []
        for r in rows:
            p = dict(r)
            p["is_public_in_team"] = bool(p["is_public_in_team"])
            results.append(p)
        return results


def update_project(project_id: int, name: Optional[str] = None, description: Optional[str] = None, is_public_in_team: Optional[bool] = None) -> Optional[Dict[str, Any]]:
    """Updates project properties."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        fields = ["updated_at = ?"]
        params: list[Any] = [now_iso]
        if name:
            fields.append("name = ?")
            params.append(name.strip())
        if description is not None:
            fields.append("description = ?")
            params.append(description.strip())
        if is_public_in_team is not None:
            fields.append("is_public_in_team = ?")
            params.append(1 if is_public_in_team else 0)
        params.append(project_id)
        conn.execute(f"UPDATE projects SET {', '.join(fields)} WHERE id = ?", params)
    return get_project_by_id(project_id)


def delete_project(project_id: int) -> bool:
    """Deletes a project and its files."""
    with get_db_connection() as conn:
        cur = conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        return cur.rowcount > 0


# =========================================================================
# CENTRAL PROJECT STORAGE: FILES, FOLDERS & VERSIONS
# =========================================================================
def normalize_path(path: str) -> str:
    """Ensures consistent, safe virtual filesystem paths (e.g., '/src/main.py')."""
    cleaned = "/" + "/".join(part for part in path.replace("\\", "/").split("/") if part and part != ".")
    return cleaned


def create_project_file(
    project_id: int,
    path: str,
    created_by: int,
    content: str = "",
    is_directory: bool = False,
    is_private: bool = False,
    commit_message: str = "Create file",
) -> Dict[str, Any]:
    """Creates a new file or directory in the project's central storage."""
    norm_path = normalize_path(path)
    name = norm_path.rstrip("/").split("/")[-1] if norm_path != "/" else "/"
    now_iso = datetime.now(timezone.utc).isoformat()
    size_bytes = len(content.encode("utf-8")) if not is_directory else 0

    with get_db_connection() as conn:
        cur = conn.execute("""
            INSERT INTO project_files (
                project_id, path, name, is_directory, is_private,
                size_bytes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            project_id, norm_path, name,
            1 if is_directory else 0,
            1 if is_private else 0,
            size_bytes, created_by, now_iso, now_iso
        ))
        file_id = cur.lastrowid

        if not is_directory:
            v_cur = conn.execute("""
                INSERT INTO file_versions (
                    file_id, version_number, content, author_id, commit_message, size_bytes, created_at
                ) VALUES (?, 1, ?, ?, ?, ?, ?)
            """, (file_id, content, created_by, commit_message, size_bytes, now_iso))
            v_id = v_cur.lastrowid
            conn.execute("UPDATE project_files SET current_version_id = ? WHERE id = ?", (v_id, file_id))

    return get_project_file_by_id(file_id, include_content=True) or {}


def get_project_file_by_id(file_id: int, include_content: bool = True) -> Optional[Dict[str, Any]]:
    """Retrieves a single file's metadata and latest content."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT pf.id, pf.project_id, pf.path, pf.name, pf.is_directory,
                   pf.is_private, pf.size_bytes, pf.current_version_id,
                   pf.created_by, pf.created_at, pf.updated_at
            FROM project_files pf
            WHERE pf.id = ?
        """, (file_id,)).fetchone()
        if not row:
            return None

        data = dict(row)
        data["is_directory"] = bool(data["is_directory"])
        data["is_private"] = bool(data["is_private"])

        if include_content and not data["is_directory"]:
            if data["current_version_id"]:
                v_row = conn.execute("""
                    SELECT content FROM file_versions WHERE id = ?
                """, (data["current_version_id"],)).fetchone()
                data["content"] = v_row["content"] if v_row else ""
            else:
                data["content"] = ""
        return data


def get_project_file_by_path(project_id: int, path: str, include_content: bool = True) -> Optional[Dict[str, Any]]:
    """Retrieves file by its virtual project path."""
    norm_path = normalize_path(path)
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT id FROM project_files WHERE project_id = ? AND path = ?
        """, (project_id, norm_path)).fetchone()
        if not row:
            return None
        return get_project_file_by_id(row["id"], include_content=include_content)


def list_project_files(project_id: int) -> List[Dict[str, Any]]:
    """Lists all files and directories in a project."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT id, project_id, path, name, is_directory, is_private,
                   size_bytes, current_version_id, created_by, created_at, updated_at
            FROM project_files
            WHERE project_id = ?
            ORDER BY is_directory DESC, path ASC
        """, (project_id,)).fetchall()

        results = []
        for r in rows:
            item = dict(r)
            item["is_directory"] = bool(item["is_directory"])
            item["is_private"] = bool(item["is_private"])
            results.append(item)
        return results


def update_file_content(file_id: int, content: str, author_id: int, commit_message: str = "Update") -> Dict[str, Any]:
    """Updates file content, bumping version and creating an immutable version record."""
    now_iso = datetime.now(timezone.utc).isoformat()
    size_bytes = len(content.encode("utf-8"))

    with get_db_connection() as conn:
        # Get next version number
        v_num_row = conn.execute("""
            SELECT COALESCE(MAX(version_number), 0) + 1 as next_ver
            FROM file_versions WHERE file_id = ?
        """, (file_id,)).fetchone()
        next_ver = v_num_row["next_ver"] if v_num_row else 1

        v_cur = conn.execute("""
            INSERT INTO file_versions (
                file_id, version_number, content, author_id, commit_message, size_bytes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (file_id, next_ver, content, author_id, commit_message, size_bytes, now_iso))
        v_id = v_cur.lastrowid

        conn.execute("""
            UPDATE project_files
            SET current_version_id = ?, size_bytes = ?, updated_at = ?
            WHERE id = ?
        """, (v_id, size_bytes, now_iso, file_id))

    return get_project_file_by_id(file_id, include_content=True) or {}


def delete_project_file(file_id: int) -> bool:
    """Deletes a file or directory and cascades associated versions and collab sessions."""
    with get_db_connection() as conn:
        file_row = conn.execute("SELECT project_id, path, is_directory FROM project_files WHERE id = ?", (file_id,)).fetchone()
        if not file_row:
            return False

        if file_row["is_directory"]:
            # Delete directory and all children matching path prefix
            prefix = file_row["path"].rstrip("/") + "/%"
            conn.execute("""
                DELETE FROM project_files WHERE project_id = ? AND (id = ? OR path LIKE ?)
            """, (file_row["project_id"], file_id, prefix))
        else:
            conn.execute("DELETE FROM project_files WHERE id = ?", (file_id,))

        conn.execute("DELETE FROM collab_sessions WHERE file_id = ?", (file_id,))
        return True


def get_file_versions(file_id: int) -> List[Dict[str, Any]]:
    """Retrieves version history for a file with author profiles."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT fv.id, fv.file_id, fv.version_number, fv.content,
                   fv.author_id, u.full_name as author_name,
                   fv.commit_message, fv.size_bytes, fv.created_at
            FROM file_versions fv
            JOIN users u ON fv.author_id = u.id
            WHERE fv.file_id = ?
            ORDER BY fv.version_number DESC
        """, (file_id,)).fetchall()
        return [dict(r) for r in rows]


def rollback_file_version(file_id: int, version_id: int, rolled_back_by: int) -> Optional[Dict[str, Any]]:
    """Rolls back file to a target historical version."""
    with get_db_connection() as conn:
        target_version = conn.execute("""
            SELECT version_number, content FROM file_versions WHERE id = ? AND file_id = ?
        """, (version_id, file_id)).fetchone()
        if not target_version:
            return None

    return update_file_content(
        file_id=file_id,
        content=target_version["content"],
        author_id=rolled_back_by,
        commit_message=f"Rollback to version {target_version['version_number']}",
    )


# =========================================================================
# RESOURCE PERMISSIONS REPOSITORY (PROJECT, FOLDER, FILE LEVEL)
# =========================================================================
def set_resource_permission(
    team_id: int,
    project_id: int,
    resource_type: str,
    resource_id: str,
    subject_type: str,
    subject_id: int,
    action: str,
    effect: str,
    created_by: int,
) -> Dict[str, Any]:
    """Sets or updates an explicit grant or explicit deny for a resource."""
    now_iso = datetime.now(timezone.utc).isoformat()
    norm_res_id = normalize_path(resource_id) if resource_type in ("folder", "file") else str(resource_id)

    with get_db_connection() as conn:
        # Check existing
        existing = conn.execute("""
            SELECT id FROM resource_permissions
            WHERE project_id = ? AND resource_type = ? AND resource_id = ?
              AND subject_type = ? AND subject_id = ? AND action = ?
        """, (project_id, resource_type, norm_res_id, subject_type, subject_id, action)).fetchone()

        if existing:
            conn.execute("""
                UPDATE resource_permissions
                SET effect = ?, created_by = ?, created_at = ?
                WHERE id = ?
            """, (effect, created_by, now_iso, existing["id"]))
            perm_id = existing["id"]
        else:
            cur = conn.execute("""
                INSERT INTO resource_permissions (
                    team_id, project_id, resource_type, resource_id,
                    subject_type, subject_id, action, effect, created_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                team_id, project_id, resource_type, norm_res_id,
                subject_type, subject_id, action, effect, created_by, now_iso
            ))
            perm_id = cur.lastrowid

    # If this is an explicit deny on edit or view, revoke any matching active collaboration sessions!
    if effect == "deny" and action in ("edit", "view"):
        revoke_matching_collab_sessions(project_id, norm_res_id, subject_type, subject_id)

    return get_resource_permission_by_id(perm_id) or {}


def get_resource_permission_by_id(perm_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves resource permission record by ID."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT rp.id, rp.team_id, rp.project_id, rp.resource_type, rp.resource_id,
                   rp.subject_type, rp.subject_id, rp.action, rp.effect, rp.created_by, rp.created_at
            FROM resource_permissions rp
            WHERE rp.id = ?
        """, (perm_id,)).fetchone()
        if not row:
            return None
        data = dict(row)
        if data["subject_type"] == "role":
            role_row = conn.execute("SELECT name FROM roles WHERE id = ?", (data["subject_id"],)).fetchone()
            data["subject_label"] = f"Role: {role_row['name']}" if role_row else f"Role #{data['subject_id']}"
        else:
            user_row = conn.execute("SELECT email, full_name FROM users WHERE id = ?", (data["subject_id"],)).fetchone()
            data["subject_label"] = f"User: {user_row['full_name']} ({user_row['email']})" if user_row else f"User #{data['subject_id']}"
        return data


def list_resource_permissions(project_id: int) -> List[Dict[str, Any]]:
    """Lists all explicit resource permissions for a project."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT id, team_id, project_id, resource_type, resource_id,
                   subject_type, subject_id, action, effect, created_by, created_at
            FROM resource_permissions
            WHERE project_id = ?
            ORDER BY resource_type ASC, resource_id ASC
        """, (project_id,)).fetchall()

        results = []
        for r in rows:
            data = dict(r)
            if data["subject_type"] == "role":
                role_row = conn.execute("SELECT name FROM roles WHERE id = ?", (data["subject_id"],)).fetchone()
                data["subject_label"] = f"Role: {role_row['name']}" if role_row else f"Role #{data['subject_id']}"
            else:
                user_row = conn.execute("SELECT email, full_name FROM users WHERE id = ?", (data["subject_id"],)).fetchone()
                data["subject_label"] = f"User: {user_row['full_name']} ({user_row['email']})" if user_row else f"User #{data['subject_id']}"
            results.append(data)
        return results


def delete_resource_permission(perm_id: int) -> bool:
    """Removes a resource permission rule."""
    with get_db_connection() as conn:
        cur = conn.execute("DELETE FROM resource_permissions WHERE id = ?", (perm_id,))
        return cur.rowcount > 0


# =========================================================================
# BRANCHES, CHANGE REQUESTS & REVIEWS
# =========================================================================
def create_branch(project_id: int, name: str, user_id: int) -> Dict[str, Any]:
    """Creates an independent development branch."""
    now_iso = datetime.now(timezone.utc).isoformat()
    clean_name = re.sub(r"[^a-zA-Z0-9_\-./]+", "-", name).strip("-")

    with get_db_connection() as conn:
        cur = conn.execute("""
            INSERT INTO branches (project_id, name, user_id, is_default, created_at)
            VALUES (?, ?, ?, 0, ?)
        """, (project_id, clean_name, user_id, now_iso))
        branch_id = cur.lastrowid

    return get_branch_by_id(branch_id) or {}


def get_branch_by_id(branch_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves branch details."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT b.id, b.project_id, b.name, b.user_id, u.full_name as creator_name,
                   b.is_default, b.created_at
            FROM branches b
            JOIN users u ON b.user_id = u.id
            WHERE b.id = ?
        """, (branch_id,)).fetchone()
        if not row:
            return None
        res = dict(row)
        res["is_default"] = bool(res["is_default"])
        return res


def list_branches(project_id: int) -> List[Dict[str, Any]]:
    """Lists all branches in a project."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT b.id, b.project_id, b.name, b.user_id, u.full_name as creator_name,
                   b.is_default, b.created_at
            FROM branches b
            JOIN users u ON b.user_id = u.id
            WHERE b.project_id = ?
            ORDER BY b.is_default DESC, b.created_at DESC
        """, (project_id,)).fetchall()
        results = []
        for r in rows:
            res = dict(r)
            res["is_default"] = bool(res["is_default"])
            results.append(res)
        return results


def update_branch_file(branch_id: int, file_id: int, content: str) -> None:
    """Stores isolated file edits inside a branch."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        conn.execute("""
            INSERT INTO branch_files (branch_id, file_id, content, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(branch_id, file_id) DO UPDATE SET
                content = excluded.content,
                updated_at = excluded.updated_at
        """, (branch_id, file_id, content, now_iso))


def get_branch_file_content(branch_id: int, file_id: int) -> Optional[str]:
    """Retrieves file content on a branch, falling back to base version if unchanged."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT content FROM branch_files WHERE branch_id = ? AND file_id = ?
        """, (branch_id, file_id)).fetchone()
        if row:
            return row["content"]

        # Fallback to main version
        main_file = get_project_file_by_id(file_id, include_content=True)
        return main_file.get("content", "") if main_file else None


def create_change_request(
    project_id: int,
    title: str,
    source_branch_id: int,
    target_branch_id: int,
    author_id: int,
    description: str = "",
) -> Dict[str, Any]:
    """Submits a change request for review and merge."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        cur = conn.execute("""
            INSERT INTO change_requests (
                project_id, title, description, source_branch_id, target_branch_id,
                author_id, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)
        """, (
            project_id, title.strip(), description.strip(),
            source_branch_id, target_branch_id, author_id, now_iso, now_iso
        ))
        cr_id = cur.lastrowid

    return get_change_request_by_id(cr_id) or {}


def get_change_request_by_id(cr_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves change request details with reviews."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT cr.id, cr.project_id, cr.title, cr.description,
                   cr.source_branch_id, sb.name as source_branch_name,
                   cr.target_branch_id, tb.name as target_branch_name,
                   cr.author_id, u.full_name as author_name,
                   cr.status, cr.created_at, cr.updated_at
            FROM change_requests cr
            JOIN branches sb ON cr.source_branch_id = sb.id
            JOIN branches tb ON cr.target_branch_id = tb.id
            JOIN users u ON cr.author_id = u.id
            WHERE cr.id = ?
        """, (cr_id,)).fetchone()
        if not row:
            return None

        res = dict(row)
        reviews_rows = conn.execute("""
            SELECT r.id, r.change_request_id, r.reviewer_id, u.full_name as reviewer_name,
                   r.status, r.comments, r.created_at
            FROM reviews r
            JOIN users u ON r.reviewer_id = u.id
            WHERE r.change_request_id = ?
            ORDER BY r.id ASC
        """, (cr_id,)).fetchall()

        reviews = []
        for rv in reviews_rows:
            r_item = dict(rv)
            try:
                r_item["comments"] = json.loads(r_item["comments"])
            except Exception:
                r_item["comments"] = []
            reviews.append(r_item)
        res["reviews"] = reviews
        return res


def list_change_requests(project_id: int, status_filter: Optional[str] = None) -> List[Dict[str, Any]]:
    """Lists change requests in a project."""
    with get_db_connection() as conn:
        if status_filter:
            rows = conn.execute("""
                SELECT cr.id, cr.project_id, cr.title, cr.description,
                       cr.source_branch_id, sb.name as source_branch_name,
                       cr.target_branch_id, tb.name as target_branch_name,
                       cr.author_id, u.full_name as author_name,
                       cr.status, cr.created_at, cr.updated_at
                FROM change_requests cr
                JOIN branches sb ON cr.source_branch_id = sb.id
                JOIN branches tb ON cr.target_branch_id = tb.id
                JOIN users u ON cr.author_id = u.id
                WHERE cr.project_id = ? AND cr.status = ?
                ORDER BY cr.id DESC
            """, (project_id, status_filter)).fetchall()
        else:
            rows = conn.execute("""
                SELECT cr.id, cr.project_id, cr.title, cr.description,
                       cr.source_branch_id, sb.name as source_branch_name,
                       cr.target_branch_id, tb.name as target_branch_name,
                       cr.author_id, u.full_name as author_name,
                       cr.status, cr.created_at, cr.updated_at
                FROM change_requests cr
                JOIN branches sb ON cr.source_branch_id = sb.id
                JOIN branches tb ON cr.target_branch_id = tb.id
                JOIN users u ON cr.author_id = u.id
                WHERE cr.project_id = ?
                ORDER BY cr.id DESC
            """, (project_id,)).fetchall()

        results = []
        for r in rows:
            res = dict(r)
            res["reviews"] = []
            results.append(res)
        return results


def add_review(
    change_request_id: int,
    reviewer_id: int,
    status: str,
    comments: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Adds or updates a review decision on a change request."""
    now_iso = datetime.now(timezone.utc).isoformat()
    comments_json = json.dumps(comments or [])

    with get_db_connection() as conn:
        cur = conn.execute("""
            INSERT INTO reviews (change_request_id, reviewer_id, status, comments, created_at)
            VALUES (?, ?, ?, ?, ?)
        """, (change_request_id, reviewer_id, status, comments_json, now_iso))
        review_id = cur.lastrowid

        # Update change request status if approved or rejected
        new_cr_status = "approved" if status == "approved" else ("rejected" if status == "rejected" else "open")
        conn.execute("""
            UPDATE change_requests SET status = ?, updated_at = ? WHERE id = ?
        """, (new_cr_status, now_iso, change_request_id))

    return get_change_request_by_id(change_request_id) or {}


def merge_change_request(change_request_id: int, merged_by_user_id: int) -> bool:
    """
    Merges approved branch changes into project files.
    Copies changed branch_files into project_files and creates new file versions.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        cr = conn.execute("""
            SELECT id, project_id, source_branch_id, status FROM change_requests WHERE id = ?
        """, (change_request_id,)).fetchone()
        if not cr or cr["status"] not in ("open", "approved"):
            return False

        # Apply all branch file modifications
        branch_files = conn.execute("""
            SELECT file_id, content FROM branch_files WHERE branch_id = ?
        """, (cr["source_branch_id"],)).fetchall()

        for bf in branch_files:
            update_file_content(
                file_id=bf["file_id"],
                content=bf["content"],
                author_id=merged_by_user_id,
                commit_message=f"Merged Change Request #{change_request_id}",
            )

        # Update CR status
        conn.execute("""
            UPDATE change_requests SET status = 'merged', updated_at = ? WHERE id = ?
        """, (now_iso, change_request_id))

        return True


# =========================================================================
# COLLABORATION SESSIONS & DISCONNECT HOOKS
# =========================================================================
def register_collab_session(file_id: int, user_id: int, client_id: str, read_only: bool) -> str:
    """Registers an active live collaboration session."""
    session_id = secrets.token_urlsafe(16)
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        conn.execute("""
            INSERT INTO collab_sessions (id, file_id, user_id, client_id, read_only, joined_at, last_seen)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (session_id, file_id, user_id, client_id, 1 if read_only else 0, now_iso, now_iso))
    return session_id


def remove_collab_session(session_id: str) -> None:
    """Removes a collaboration session upon disconnect."""
    with get_db_connection() as conn:
        conn.execute("DELETE FROM collab_sessions WHERE id = ?", (session_id,))


def get_active_collab_sessions_for_file(file_id: int) -> List[Dict[str, Any]]:
    """Retrieves active sessions in a file room with user details."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT cs.id, cs.file_id, cs.user_id, cs.client_id, cs.read_only,
                   u.email, u.full_name
            FROM collab_sessions cs
            JOIN users u ON cs.user_id = u.id
            WHERE cs.file_id = ?
        """, (file_id,)).fetchall()
        results = []
        for r in rows:
            item = dict(r)
            item["read_only"] = bool(item["read_only"])
            results.append(item)
        return results


def revoke_matching_collab_sessions(project_id: int, resource_path: str, subject_type: str, subject_id: int) -> None:
    """Terminates active collab sessions matching revoked permission target."""
    with get_db_connection() as conn:
        if subject_type == "user":
            conn.execute("""
                DELETE FROM collab_sessions
                WHERE user_id = ? AND file_id IN (
                    SELECT pf.id FROM project_files pf
                    WHERE pf.project_id = ? AND (pf.path = ? OR pf.path LIKE ? || '/%')
                )
            """, (subject_id, project_id, resource_path, resource_path.rstrip("/")))
        elif subject_type == "role":
            conn.execute("""
                DELETE FROM collab_sessions
                WHERE user_id IN (
                    SELECT tm.user_id FROM team_members tm
                    JOIN projects p ON tm.team_id = p.team_id
                    WHERE p.id = ? AND tm.role_id = ?
                ) AND file_id IN (
                    SELECT pf.id FROM project_files pf
                    WHERE pf.project_id = ? AND (pf.path = ? OR pf.path LIKE ? || '/%')
                )
            """, (project_id, subject_id, project_id, resource_path, resource_path.rstrip("/")))
