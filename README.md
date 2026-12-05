# CodeGuard AI v3.0 🛡️
> **Explain. Fix. Verify.**
> *Production-Grade Python Static Analysis, SecureAuth 2FA, Team RBAC & Local AI Remediation Platform*

[![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20v3.0-009688.svg?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![React 19](https://img.shields.io/badge/Frontend-React%2019%20%7C%20Vite%208-61DAFB.svg?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/Language-TypeScript%206.0-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB.svg?logo=python&logoColor=white)](https://www.python.org/)
[![Motion](https://img.shields.io/badge/Animation-Motion%20for%20React-FF0055.svg)](https://motion.dev/)
[![Recharts](https://img.shields.io/badge/Telemetry-Recharts%20v3-2563EB.svg)](https://recharts.org/)
[![Tests](https://img.shields.io/badge/Tests-88%20Passed%20%7C%20100%25-10B981.svg)](https://docs.pytest.org/)

CodeGuard AI is a developer-security static analysis platform designed to inspect Python source code for vulnerabilities, anti-patterns, and style defects. It combines deep AST-level inspection via **OpenStack Bandit** and **Astral Ruff**, an educational **Explain · Fix · Verify** remediation engine, **SecureAuth v3.0** role-aware Two-Factor Authentication with CSRF protection, **CodeGuard Teams** collaborative RBAC workspaces, dual-theme developer UX, and an isolated **LM Studio Local AI Security Assistant**.

---

## 🌟 What's New in CodeGuard AI v3.0

### 1. SecureAuth v3.0 — Role-Aware Two-Factor Authentication (2FA)
* **Mandatory Administrator 2FA Policy**: Administrators must enroll and verify a 6-digit TOTP authenticator (Google Authenticator / Microsoft Authenticator) before accessing protected APIs or dashboard telemetry, and cannot disable 2FA via account settings (`HTTP 403`).
* **Optional Standard User 2FA**: Normal users can enable or disable 2FA anytime in **Settings → Security Settings** with password confirmation.
* **Restricted Pre-Authentication Sessions**: Incomplete logins issue only a short-lived (5-minute), single-use `codeguard_pre_auth` HttpOnly cookie—full `codeguard_session` cookies are never issued until second-factor verification succeeds.
* **Cryptography & Replay Protection**:
  * 160-bit Base32 TOTP secrets encrypted at rest using **Fernet** (`cryptography`).
  * Standard 30-second TOTP intervals with constant-time validation and atomic `last_accepted_totp_step` replay blocking.
  * 10 single-use recovery codes hashed individually with **Argon2id** (`argon2-cffi`).
  * Progressive lockout (`5` failed attempts → `15`-minute lock) plus per-IP sliding-window rate limiting.
* **Signed Double-Submit CSRF Protection**:
  * `GET /api/v1/auth/csrf` issues HMAC-SHA256 signed, expiring, session-bound CSRF tokens (`codeguard_csrf` cookie + `X-CSRF-Token` header) with automatic rotation and `Origin`/`Referer` allowlist validation.
* **Sanitized Security Activity Log & CLI Admin Recovery**: Records 2FA and authentication events without secrets, plus `backend/scripts/manage_admin.py` for server-side admin provisioning and emergency 2FA resets.

### 2. Multi-Source Static Analysis & Explain · Fix · Verify
* **AST Security & Quality Engines**: OpenStack **Bandit** and Astral **Ruff** executed via safe argument vectors (`shell=False`) in isolated temporary directories.
* **5-Step Remediation Framework**: *What was detected* → *Why it matters* → *How to improve* → *Safer Code Example* → real-time **Re-Scan & Verify Fix** (`/api/v1/verify-fix`) with score delta calculation.
* **Interactive Security Dashboard**: Recharts v3 `AreaChart` health score progression, Bandit vs. Ruff defect bar charts, grade distribution (`A`–`F`), and scan comparison modal.

### 3. Local AI Security Assistant (LM Studio Integration)
* **Local OpenAI-Compatible Inference**: Powered by **LM Studio** (`http://127.0.0.1:1234/v1`) with prompt-injection sanitization, per-user sliding-window rate limiting, and SQLite conversation threads.
* **Finding Context Preservation**: One-click **Ask AI about this finding** pre-populates rule ID, severity, line number, and snippet into a thread.

### 4. CodeGuard Teams — RBAC, Versioning & Live Collaboration
* **Permission Engine**: Deny-by-default role and resource-level (`project`, `folder`, `file`) grants/explicit denies with folder hierarchy inheritance.
* **Virtual Project Storage**: File versioning, rollback, branching, diffing, change request reviews, WebSocket live collaboration, and team audit logs.

### 5. Dual-Theme Developer Design System
* **Clean Light & Refined Dark Themes**: Crisp accessible contrast without neon colors, synced to user profiles (`light`, `dark`, `system`), with smooth `motion/react` transitions.

---

## 🛠️ Technology Stack

| Layer | Technology | Details |
|---|---|---|
| **Frontend** | React 19, Vite 8, TypeScript 6 | High-performance SPA with `/api` proxy & CSRF client sync |
| **Styling & Motion** | CSS Design Tokens, Motion (`motion/react`) | Dual light/dark themes, reduced-motion accessible transitions |
| **Telemetry & Icons** | Recharts v3, Lucide React | AreaCharts, BarCharts, and accessible multi-factor severity icons |
| **Backend** | Python 3.12, FastAPI, Uvicorn | Async REST & WebSocket API with Pydantic v2 validation |
| **Security & Auth** | Argon2id, PyOTP, Cryptography, QRCode | Encrypted TOTP secrets, hashed backup codes, signed CSRF, HttpOnly cookies |
| **Static Scanners** | OpenStack Bandit, Astral Ruff | Pure AST security & PEP-8 quality inspection |
| **Local AI** | LM Studio (`httpx` / OpenAI SDK) | Local inference with per-user rate limiting |
| **Database** | SQLite (`sqlite3`) | Non-destructive migrations, isolated scans, sessions & audit logs |
| **Testing** | Pytest, HTTPX | 88 automated backend tests + TypeScript/Vite build validation |

---

## 📁 Repository Structure

```
collage-project/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   ├── assistant_routes.py     # LM Studio AI Assistant threads & chat endpoints
│   │   │   ├── auth_routes.py          # CSRF, register, login, logout, session & theme routes
│   │   │   ├── routes.py               # Analysis, verify-fix, compare-scans, metrics, history
│   │   │   ├── teams_routes.py         # Teams, RBAC, projects, files, CRs & WebSocket collab
│   │   │   └── two_factor_routes.py    # 2FA setup, verify-setup, verify-login, disable, status
│   │   ├── database/
│   │   │   ├── session.py              # SQLite schema, migrations, sessions, 2FA & audit queries
│   │   │   └── teams_db.py             # Teams, roles, permissions, versions & collaboration DB
│   │   ├── middleware/
│   │   │   └── security.py             # CSRFMiddleware, RateLimitingMiddleware & OWASP headers
│   │   ├── schemas/
│   │   │   ├── analysis.py             # Pydantic schemas for findings, summary & verification
│   │   │   ├── assistant.py            # Pydantic schemas for AI Assistant chats
│   │   │   ├── auth.py                 # Auth, user profile & 2FA request/response schemas
│   │   │   └── teams.py                # Team, project, branch & review schemas
│   │   ├── services/
│   │   │   ├── ai_explainer.py         # Advisory explanation wrapper
│   │   │   ├── ai_provider.py          # AI provider factory & status
│   │   │   ├── auth_service.py         # Argon2id hashing, sessions, pre-auth & role guards
│   │   │   ├── bandit_analyzer.py      # Bandit AST subprocess execution
│   │   │   ├── coordinator.py          # Analysis orchestration, scoring & fix verification
│   │   │   ├── csrf_service.py         # HMAC-SHA256 signed & expiring CSRF tokens
│   │   │   ├── lm_studio_service.py    # Local LM Studio inference client
│   │   │   ├── permission_engine.py    # Hierarchical RBAC & resource permission evaluator
│   │   │   ├── recommendations.py      # Explain-Fix-Verify knowledge base
│   │   │   ├── ruff_analyzer.py        # Ruff AST subprocess execution
│   │   │   └── two_factor_service.py   # PyOTP, Fernet encryption, QR codes & backup codes
│   │   ├── config.py                   # Limits, CORS origins, session, CSRF & 2FA settings
│   │   └── main.py                     # FastAPI lifespan, middleware stack & router mounting
│   ├── scripts/
│   │   ├── manage_admin.py             # CLI to create/promote admins & emergency 2FA reset
│   │   └── migrate_to_postgres.sql     # Reference PostgreSQL migration schema
│   ├── tests/
│   │   ├── conftest.py                 # Rate limiter test fixtures
│   │   ├── test_api.py                 # Analysis, verify-fix & scan comparison tests
│   │   ├── test_assistant.py           # AI Assistant CRUD & isolation tests
│   │   ├── test_assistant_ratelimit.py # Per-user AI sliding-window rate limiter tests
│   │   ├── test_auth.py                # Argon2id registration, login & theme tests
│   │   ├── test_auth_cookie.py         # HttpOnly cookie & JSON token-omission tests
│   │   ├── test_bandit.py              # Bandit scanner AST tests
│   │   ├── test_csrf.py                # Signed CSRF, rotation, expiry & origin tests
│   │   ├── test_lm_studio.py           # LM Studio integration & error-handling tests
│   │   ├── test_ruff.py                # Ruff linter AST tests
│   │   ├── test_security.py            # Sandboxing, payload limits & rate limiting tests
│   │   ├── test_teams.py               # Teams RBAC, versioning, CRs & WebSocket tests
│   │   ├── test_two_factor.py          # Mandatory/optional 2FA, replay, backup & lockout tests
│   │   └── test_user_isolation.py      # Multi-user data isolation tests
│   ├── .env.example                    # Environment configuration template
│   └── requirements.txt                # Backend dependencies
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── teams/                  # ProjectWorkspace, TeamMembers, Permissions, CRs, Audits
│   │   │   ├── AssistantView.tsx       # AI Security Assistant with thread management
│   │   │   ├── AuthView.tsx            # Sign in, registration, 2FA verify & admin 2FA setup
│   │   │   ├── CodeEditor.tsx          # Syntax-highlighted editor with line markers
│   │   │   ├── DashboardView.tsx       # Recharts telemetry, KPI cards & grade distribution
│   │   │   ├── FindingsList.tsx        # Accessible findings list with filters & search
│   │   │   ├── FindingsSummary.tsx     # Health score & metrics summary bar
│   │   │   ├── FixVerificationPanel.tsx# 5-step Explain. Fix. Verify. inspector
│   │   │   ├── Header.tsx              # Top navigation with role/2FA badges & theme switcher
│   │   │   ├── HistoryView.tsx         # Persisted SQLite scan table with search
│   │   │   ├── ScanComparisonModal.tsx # Dual-scan delta comparison dialog
│   │   │   ├── SecuritySettingsPanel.tsx# 2FA controls, backup codes & security activity log
│   │   │   ├── SettingsView.tsx        # Security settings, scanner toggles & theme selector
│   │   │   ├── TwoFactorSetupPanel.tsx # QR code, manual key, OTP verify & recovery codes
│   │   │   └── WorkspaceSidebar.tsx    # Project explorer & sample loader
│   │   ├── services/
│   │   │   ├── api.ts                  # Type-safe API client with auto-CSRF sync & retry
│   │   │   └── theme.ts                # Dual-theme persistence service
│   │   ├── types/
│   │   │   └── index.ts                # Shared TypeScript interfaces
│   │   ├── utils/
│   │   │   └── pythonHighlighter.ts    # Python syntax highlighter
│   │   ├── App.tsx                     # Application coordinator with Motion transitions
│   │   └── index.css                   # Dual-theme design tokens & responsive styles
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
│
├── .gitignore
└── README.md
```

---

## ⚡ Quick Start Guide

### 1. Prerequisites
* **Python 3.12+**
* **Node.js 18+** & **npm**
* **Git**

### 2. Configure & Start the Backend
```powershell
cd backend

# Create virtual environment and activate
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# Install dependencies
pip install -r requirements.txt

# Copy .env.example to .env and customize (optional encryption/CSRF secrets)
Copy-Item .env.example .env

# Optional: Generate a Fernet key for CODEGUARD_TOTP_ENCRYPTION_KEY
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"

# Start the FastAPI server
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```
* **API Documentation**: [http://127.0.0.1:8001/docs](http://127.0.0.1:8001/docs)
* **Health Check**: [http://127.0.0.1:8001/api/v1/health](http://127.0.0.1:8001/api/v1/health)

### 3. Provision an Administrator Account (Mandatory 2FA)
```powershell
cd backend
.\.venv\Scripts\python.exe -m scripts.manage_admin create --email admin@codeguard.local --name "Security Admin"

# Emergency 2FA reset (revokes active sessions and forces re-enrollment on next login):
.\.venv\Scripts\python.exe -m scripts.manage_admin reset-2fa --email admin@codeguard.local
```

### 4. Start the Frontend
```powershell
cd frontend
npm install
npm run dev
```
* **Web Application**: [http://localhost:5173](http://localhost:5173)

---

## 🧪 Testing & Validation

### Backend Integration & Security Test Suite (88 Pytest Tests)
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```
*Output: `88 passed in 34.30s (100% pass rate)`*

### Frontend Production Build (TypeScript & Vite)
```powershell
cd frontend
npm run build
```
*Output: `✓ built in 1.25s (0 errors)`*

---

## 🔒 Security Principles

1. **Zero Code Execution**: Code submissions are parsed strictly into Abstract Syntax Trees using Bandit and Ruff. User code is never imported, compiled, or executed via `eval()` or `exec()`.
2. **Role-Aware Mandatory 2FA**: Administrators cannot bypass 2FA or disable it through user-facing endpoints, and `role` cannot be escalated via registration or profile updates.
3. **Encrypted Secrets & Hashed Credentials**: Passwords and backup codes use **Argon2id**; TOTP secrets are **Fernet-encrypted** at rest and never logged or leaked post-enrollment.
4. **CSRF & Session Protection**: HttpOnly `SameSite=Lax` session and pre-auth cookies paired with HMAC-SHA256 signed, expiring `X-CSRF-Token` validation and strict `Origin`/`Referer` allowlisting.
5. **Brute-Force & Replay Defense**: Atomic TOTP step tracking prevents OTP replay; progressive account lockouts and sliding-window rate limiters protect auth, 2FA, AI, and scan routes.
6. **OWASP Security Headers**: Automatic injection of `X-Content-Type-Options`, `X-Frame-Options`, `Content-Security-Policy`, `Permissions-Policy`, and `Referrer-Policy`.

---

## 📄 License
This project is developed for educational and professional static analysis research.
CodeGuard AI · Explain · Fix · Verify
