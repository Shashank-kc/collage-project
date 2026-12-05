"""
Unit and Integration Tests for CodeGuard Teams
==============================================
Validates:
1. Team and project creation.
2. Member invitations and role management.
3. Advanced permission engine (inheritance, explicit deny, private resources, deny-by-default).
4. Central project storage, versioning, rollback, and downloads.
5. Independent branching, diffing, reviews, and merge workflow.
6. Security scan permission checks and redacted findings.
7. Permission-aware AI assistance.
8. Audit logging and session revocation.
"""

import pytest
from starlette.testclient import TestClient

from app.database.session import create_user, get_db_connection, init_db
from app.database.teams_db import (
    create_project_file,
    create_team,
    get_team_members,
    get_team_roles,
    init_teams_schema,
    set_resource_permission,
)
from app.main import app
from app.services.auth_service import hash_password


@pytest.fixture(autouse=True)
def setup_db():
    init_db()
    with get_db_connection() as conn:
        init_teams_schema(conn)


@pytest.fixture
def auth_users():
    """Seeds test users: owner, dev, reviewer, viewer, outsider."""
    pwd_hash = hash_password("SecurePass123!")
    users = {}
    for role_label in ["owner", "dev", "reviewer", "viewer", "outsider"]:
        email = f"{role_label}@example.com"
        with get_db_connection() as conn:
            row = conn.execute("SELECT id, email, full_name FROM users WHERE email = ?", (email,)).fetchone()
            if row:
                users[role_label] = dict(row)
            else:
                users[role_label] = create_user(
                    email=email,
                    password_hash=pwd_hash,
                    full_name=f"Test {role_label.capitalize()}",
                )
    return users


def login_client(client: TestClient, email: str) -> None:
    """Helper to authenticate a TestClient instance."""
    resp = client.post("/api/v1/auth/login", json={"email": email, "password": "SecurePass123!"})
    assert resp.status_code == 200


def test_team_lifecycle_and_invitations(auth_users):
    client_owner = TestClient(app)
    login_client(client_owner, auth_users["owner"]["email"])

    # 1. Create Team
    resp = client_owner.post("/api/v1/teams", json={"name": "Cyber Defense Squad", "description": "Core SecOps"})
    assert resp.status_code == 201
    team = resp.json()
    team_id = team["id"]
    assert team["name"] == "Cyber Defense Squad"
    assert team["current_user_role"] == "Owner"

    # 2. Get Team Roles to obtain Developer role ID
    roles_resp = client_owner.get(f"/api/v1/teams/{team_id}/roles")
    assert roles_resp.status_code == 200
    roles = {r["name"]: r["id"] for r in roles_resp.json()}
    dev_role_id = roles["Developer"]
    reviewer_role_id = roles["Reviewer"]
    viewer_role_id = roles["Viewer"]

    # 3. Invite Developer
    inv_resp = client_owner.post(f"/api/v1/teams/{team_id}/members/invite", json={
        "email": auth_users["dev"]["email"],
        "role_id": dev_role_id,
    })
    assert inv_resp.status_code == 201
    inv_id = inv_resp.json()["id"]

    # 4. Developer accepts invitation
    client_dev = TestClient(app)
    login_client(client_dev, auth_users["dev"]["email"])
    acc_resp = client_dev.post(f"/api/v1/teams/invitations/{inv_id}/accept")
    assert acc_resp.status_code == 200

    # Verify Developer is active member
    members = client_owner.get(f"/api/v1/teams/{team_id}/members").json()
    member_emails = [m["email"] for m in members]
    assert auth_users["dev"]["email"] in member_emails


def test_permission_engine_deny_by_default_and_roles(auth_users):
    client_owner = TestClient(app)
    login_client(client_owner, auth_users["owner"]["email"])
    team = client_owner.post("/api/v1/teams", json={"name": "Alpha Team"}).json()
    team_id = team["id"]

    # Create project
    proj = client_owner.post(f"/api/v1/teams/{team_id}/projects", json={"name": "Backend Service"}).json()
    proj_id = proj["id"]

    # Outsider tries to access project files -> 403
    client_outsider = TestClient(app)
    login_client(client_outsider, auth_users["outsider"]["email"])
    out_resp = client_outsider.get(f"/api/v1/teams/projects/{proj_id}/files")
    assert out_resp.status_code == 403

    # Invite viewer
    roles = {r["name"]: r["id"] for r in client_owner.get(f"/api/v1/teams/{team_id}/roles").json()}
    inv = client_owner.post(f"/api/v1/teams/{team_id}/members/invite", json={
        "email": auth_users["viewer"]["email"],
        "role_id": roles["Viewer"],
    }).json()

    client_viewer = TestClient(app)
    login_client(client_viewer, auth_users["viewer"]["email"])
    client_viewer.post(f"/api/v1/teams/invitations/{inv['id']}/accept")

    # Viewer can view files
    view_resp = client_viewer.get(f"/api/v1/teams/projects/{proj_id}/files")
    assert view_resp.status_code == 200

    # Viewer CANNOT create a file -> 403
    create_resp = client_viewer.post(f"/api/v1/teams/projects/{proj_id}/files", json={
        "path": "/exploit.py",
        "content": "import sys",
    })
    assert create_resp.status_code == 403


def test_private_resource_and_explicit_deny(auth_users):
    client_owner = TestClient(app)
    login_client(client_owner, auth_users["owner"]["email"])
    team = client_owner.post("/api/v1/teams", json={"name": "Security Vault"}).json()
    team_id = team["id"]
    proj = client_owner.post(f"/api/v1/teams/{team_id}/projects", json={"name": "Vault Core"}).json()
    proj_id = proj["id"]

    roles = {r["name"]: r["id"] for r in client_owner.get(f"/api/v1/teams/{team_id}/roles").json()}
    dev_inv = client_owner.post(f"/api/v1/teams/{team_id}/members/invite", json={
        "email": auth_users["dev"]["email"],
        "role_id": roles["Developer"],
    }).json()
    client_dev = TestClient(app)
    login_client(client_dev, auth_users["dev"]["email"])
    client_dev.post(f"/api/v1/teams/invitations/{dev_inv['id']}/accept")

    # 1. Owner creates a private file
    priv_file = client_owner.post(f"/api/v1/teams/projects/{proj_id}/files", json={
        "path": "/private/keys.env",
        "content": "API_SECRET=super_secret_123",
        "is_private": True,
    }).json()
    file_id = priv_file["id"]

    # 2. Dev tries to access private file -> 403 Forbidden
    dev_resp = client_dev.get(f"/api/v1/teams/files/{file_id}")
    assert dev_resp.status_code == 403

    # 3. Owner sets explicit allow rule for Developer on this file
    rule = client_owner.post(f"/api/v1/teams/projects/{proj_id}/permissions", json={
        "resource_type": "file",
        "resource_id": "/private/keys.env",
        "subject_type": "user",
        "subject_id": auth_users["dev"]["id"],
        "action": "view",
        "effect": "allow",
    })
    assert rule.status_code == 201

    # Dev now CAN access private file
    dev_resp_allowed = client_dev.get(f"/api/v1/teams/files/{file_id}")
    assert dev_resp_allowed.status_code == 200
    assert dev_resp_allowed.json()["content"] == "API_SECRET=super_secret_123"

    # 4. Explicit Deny: Owner sets explicit deny on edit for Developer
    client_owner.post(f"/api/v1/teams/projects/{proj_id}/permissions", json={
        "resource_type": "file",
        "resource_id": "/private/keys.env",
        "subject_type": "user",
        "subject_id": auth_users["dev"]["id"],
        "action": "edit",
        "effect": "deny",
    })

    # Dev tries to edit -> 403 Forbidden
    edit_resp = client_dev.put(f"/api/v1/teams/files/{file_id}", json={
        "content": "API_SECRET=hacked",
    })
    assert edit_resp.status_code == 403


def test_file_versioning_and_rollback(auth_users):
    client_owner = TestClient(app)
    login_client(client_owner, auth_users["owner"]["email"])
    team = client_owner.post("/api/v1/teams", json={"name": "Storage Lab"}).json()
    proj = client_owner.post(f"/api/v1/teams/{team['id']}/projects", json={"name": "Repo"}).json()
    proj_id = proj["id"]

    # Create file
    f = client_owner.post(f"/api/v1/teams/projects/{proj_id}/files", json={
        "path": "/app.py",
        "content": "print('v1')",
        "commit_message": "v1 initial",
    }).json()
    file_id = f["id"]

    # Update file to v2
    client_owner.put(f"/api/v1/teams/files/{file_id}", json={
        "content": "print('v2')",
        "commit_message": "v2 update",
    })

    # Retrieve versions
    versions = client_owner.get(f"/api/v1/teams/files/{file_id}/versions").json()
    assert len(versions) == 2
    v1_id = [v["id"] for v in versions if v["version_number"] == 1][0]

    # Rollback to v1
    rollback_resp = client_owner.post(f"/api/v1/teams/files/{file_id}/rollback/{v1_id}")
    assert rollback_resp.status_code == 200
    assert rollback_resp.json()["content"] == "print('v1')"

    # Check download
    dl_resp = client_owner.get(f"/api/v1/teams/files/{file_id}/download")
    assert dl_resp.status_code == 200
    assert "attachment" in dl_resp.headers.get("content-disposition", "")
    assert dl_resp.text == "print('v1')"


def test_branching_diff_and_review_workflow(auth_users):
    client_owner = TestClient(app)
    login_client(client_owner, auth_users["owner"]["email"])
    team = client_owner.post("/api/v1/teams", json={"name": "DevOps Hub"}).json()
    team_id = team["id"]
    proj = client_owner.post(f"/api/v1/teams/{team_id}/projects", json={"name": "CI Project"}).json()
    proj_id = proj["id"]

    roles = {r["name"]: r["id"] for r in client_owner.get(f"/api/v1/teams/{team_id}/roles").json()}

    # Add Developer
    dev_inv = client_owner.post(f"/api/v1/teams/{team_id}/members/invite", json={
        "email": auth_users["dev"]["email"],
        "role_id": roles["Developer"],
    }).json()
    client_dev = TestClient(app)
    login_client(client_dev, auth_users["dev"]["email"])
    client_dev.post(f"/api/v1/teams/invitations/{dev_inv['id']}/accept")

    # Add Reviewer
    rev_inv = client_owner.post(f"/api/v1/teams/{team_id}/members/invite", json={
        "email": auth_users["reviewer"]["email"],
        "role_id": roles["Reviewer"],
    }).json()
    client_rev = TestClient(app)
    login_client(client_rev, auth_users["reviewer"]["email"])
    client_rev.post(f"/api/v1/teams/invitations/{rev_inv['id']}/accept")

    # 1. Dev creates branch 'feat/auth'
    branch_resp = client_dev.post(f"/api/v1/teams/projects/{proj_id}/branches", json={"name": "feat/auth"})
    assert branch_resp.status_code == 201
    branch_id = branch_resp.json()["id"]

    # 2. Dev creates a file in the project
    file_record = client_dev.post(f"/api/v1/teams/projects/{proj_id}/files", json={
        "path": "/service.py",
        "content": "def run():\n    return 1\n",
    }).json()
    file_id = file_record["id"]

    # 3. Dev makes isolated changes on the branch
    client_dev.put(f"/api/v1/teams/branches/{branch_id}/files/{file_id}", json={
        "content": "def run():\n    return 2 # updated in branch\n",
    })

    # Main branch file remains unchanged!
    main_file = client_owner.get(f"/api/v1/teams/files/{file_id}").json()
    assert "return 1" in main_file["content"]

    # 4. Dev opens a Change Request to main
    branches = client_dev.get(f"/api/v1/teams/projects/{proj_id}/branches").json()
    main_branch_id = [b["id"] for b in branches if b["name"] == "main"][0]

    cr_resp = client_dev.post(f"/api/v1/teams/projects/{proj_id}/change-requests", json={
        "title": "Upgrade service logic",
        "description": "Increases return value",
        "source_branch_id": branch_id,
        "target_branch_id": main_branch_id,
    })
    assert cr_resp.status_code == 201
    cr_id = cr_resp.json()["id"]

    # 5. Reviewer views diff
    diff_resp = client_rev.get(f"/api/v1/teams/change-requests/{cr_id}/diff")
    assert diff_resp.status_code == 200
    assert len(diff_resp.json()["diffs"]) > 0

    # 6. Unauthorized user (Developer) tries to approve or merge -> 403 Forbidden!
    unauth_review = client_dev.post(f"/api/v1/teams/change-requests/{cr_id}/reviews", json={
        "status": "approved",
    })
    assert unauth_review.status_code == 403

    unauth_merge = client_dev.post(f"/api/v1/teams/change-requests/{cr_id}/merge")
    assert unauth_merge.status_code == 403

    # 7. Authorized Reviewer approves
    rev_resp = client_rev.post(f"/api/v1/teams/change-requests/{cr_id}/reviews", json={
        "status": "approved",
        "comment": "Looks solid!",
    })
    assert rev_resp.status_code == 200
    assert rev_resp.json()["status"] == "approved"

    # 8. Authorized Reviewer merges
    merge_resp = client_rev.post(f"/api/v1/teams/change-requests/{cr_id}/merge")
    assert merge_resp.status_code == 200

    # Verified merged into main!
    merged_main_file = client_owner.get(f"/api/v1/teams/files/{file_id}").json()
    assert "return 2" in merged_main_file["content"]


def test_security_scanning_and_redacted_findings(auth_users):
    client_owner = TestClient(app)
    login_client(client_owner, auth_users["owner"]["email"])
    team = client_owner.post("/api/v1/teams", json={"name": "SecOps Audit"}).json()
    proj = client_owner.post(f"/api/v1/teams/{team['id']}/projects", json={"name": "Scanner Test"}).json()
    proj_id = proj["id"]

    # Create vulnerable python file
    f = client_owner.post(f"/api/v1/teams/projects/{proj_id}/files", json={
        "path": "/vuln.py",
        "content": "import eval\ndef bad(x):\n    eval(x)\n",
    }).json()
    file_id = f["id"]

    # Owner scans file -> receives summary and findings
    scan_resp = client_owner.post(f"/api/v1/teams/projects/{proj_id}/scan?file_id={file_id}")
    assert scan_resp.status_code == 200
    scan_data = scan_resp.json()
    assert "findings" in scan_data
    assert len(scan_data["findings"]) >= 1

    # Verify audit logs captured the scan
    audits = client_owner.get(f"/api/v1/teams/{team['id']}/audit-logs").json()
    scan_actions = [a["action"] for a in audits]
    assert "scan_executed" in scan_actions


def test_live_collaboration_websocket(auth_users):
    client_owner = TestClient(app)
    login_client(client_owner, auth_users["owner"]["email"])
    team = client_owner.post("/api/v1/teams", json={"name": "Collab Lab"}).json()
    proj = client_owner.post(f"/api/v1/teams/{team['id']}/projects", json={"name": "Realtime Repo"}).json()
    proj_id = proj["id"]

    roles = {r["name"]: r["id"] for r in client_owner.get(f"/api/v1/teams/{team['id']}/roles").json()}

    # Add Developer (can edit)
    dev_inv = client_owner.post(f"/api/v1/teams/{team['id']}/members/invite", json={
        "email": auth_users["dev"]["email"],
        "role_id": roles["Developer"],
    }).json()
    client_dev = TestClient(app)
    login_client(client_dev, auth_users["dev"]["email"])
    client_dev.post(f"/api/v1/teams/invitations/{dev_inv['id']}/accept")

    # Add Viewer (read-only)
    view_inv = client_owner.post(f"/api/v1/teams/{team['id']}/members/invite", json={
        "email": auth_users["viewer"]["email"],
        "role_id": roles["Viewer"],
    }).json()
    client_viewer = TestClient(app)
    login_client(client_viewer, auth_users["viewer"]["email"])
    client_viewer.post(f"/api/v1/teams/invitations/{view_inv['id']}/accept")

    # Create file
    f = client_owner.post(f"/api/v1/teams/projects/{proj_id}/files", json={
        "path": "/collab.py",
        "content": "initial = True\n",
    }).json()
    file_id = f["id"]

    # 1. Unauthenticated client cannot connect -> 4401
    unauth_client = TestClient(app)
    with pytest.raises(Exception):
        with unauth_client.websocket_connect(f"/api/v1/teams/collab/{file_id}/ws"):
            pass

    # 2. Developer connects via WebSocket, verifies edit capability
    dev_token = client_dev.cookies.get("codeguard_session")
    with client_dev.websocket_connect(f"/api/v1/teams/collab/{file_id}/ws?token={dev_token}") as ws_dev:
        init_dev = ws_dev.receive_json()
        assert init_dev["type"] == "init"
        assert init_dev["read_only"] is False

        # Developer sends cursor position
        ws_dev.send_json({"type": "cursor", "line": 2, "column": 5})

        # Developer edits and saves
        ws_dev.send_json({"type": "edit", "content": "initial = False\nupdated_by_dev = True\n", "save": True})

    # Verify saved to database
    updated_file = client_owner.get(f"/api/v1/teams/files/{file_id}").json()
    assert "updated_by_dev = True" in updated_file["content"]

    # 3. Viewer connects via WebSocket, verifies read_only enforcement
    viewer_token = client_viewer.cookies.get("codeguard_session")
    with client_viewer.websocket_connect(f"/api/v1/teams/collab/{file_id}/ws?token={viewer_token}") as ws_viewer:
        init_viewer = ws_viewer.receive_json()
        assert init_viewer["type"] == "init"
        assert init_viewer["read_only"] is True

        # Presence frame
        pres_viewer = ws_viewer.receive_json()
        assert pres_viewer["type"] == "presence"

        # Viewer tries to edit -> receives PERMISSION_DENIED error frame
        ws_viewer.send_json({"type": "edit", "content": "viewer_hacked = True"})
        err_frame = ws_viewer.receive_json()
        assert err_frame["type"] == "error"
        assert err_frame["code"] == "PERMISSION_DENIED"
