# CodeGuard AI v2.2 🛡️
> **Explain. Fix. Verify.**
> *Production-Grade Python Static Analysis, Security Review & AI-Assisted Remediation Platform*

[![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20v2.2-009688.svg?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![React 19](https://img.shields.io/badge/Frontend-React%2019%20%7C%20Vite%208-61DAFB.svg?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/Language-TypeScript%205.9-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB.svg?logo=python&logoColor=white)](https://www.python.org/)
[![Motion](https://img.shields.io/badge/Animation-Motion%20for%20React-FF0055.svg)](https://motion.dev/)
[![Recharts](https://img.shields.io/badge/Telemetry-Recharts%20v3-2563EB.svg)](https://recharts.org/)
[![Tests](https://img.shields.io/badge/Tests-42%20Passed%20%7C%20100%25-10B981.svg)](https://docs.pytest.org/)

CodeGuard AI is a developer-security static analysis platform designed to inspect Python source code for vulnerabilities, anti-patterns, and style defects. It provides deep AST-level inspection via **OpenStack Bandit** and **Astral Ruff**, an educational **Explain · Fix · Verify** remediation engine, dual-theme developer UX inspired by modern API platforms, and an isolated **AI Security Assistant** powered by the OpenAI API.

---

## 🌟 What's New in CodeGuard AI v2.2

### 1. Modern Developer Visual Design System (Inspired by Apidog)
* **Clean Default Light Theme**: Crisp white surfaces (`#ffffff`), very light neutral gray background (`#f8fafc`), subtle borders (`#e2e8f0`), and dark charcoal typography (`#0f172a`).
* **Refined Dark Theme**: High-contrast slate and graphite (`#0d1117` / `#161b22`) with accessible blue accents—avoiding neon or cyberpunk distractions.
* **Refined Blue Accent Palette**: Cohesive medium blue (`#2563eb`) with restrained semantic colors (success green `#16a34a`, warning amber `#d97706`, critical red `#dc2626`).
* **Micro-Interactions via Motion**: Purposeful tab transitions, card entries, and modals with reduced-motion accessibility (`prefers-reduced-motion: reduce`).

### 2. Multi-Source Scanning Workflow
* **Direct Editor**: Line-number gutter with interactive issue markers, live byte meter, and `Ctrl + Enter` shortcut.
* **Git Repository URL Scanner**: Input public or enterprise repository links (GitHub, GitLab, Bitbucket) with validation and quick-load presets (`fastapi`, `requests`, `flask`).
* **File & ZIP Upload**: Drag-and-drop dropzone or file picker supporting `.py` and `.txt` files up to 100 KB.
* **Scan Pipeline Progress Indicator**: 4-phase progress banner during execution:
  1. AST Syntax Verification
  2. Bandit Security AST Inspection
  3. Ruff PEP-8 Quality & Convention Engine
  4. Health Scoring & Remediation Synthesis

### 3. Interactive Security Dashboard & Recharts Telemetry
* **Health Score Progression**: AreaChart tracking historical health score trends (0–100 index).
* **Defect Distribution**: BarChart comparing Security (Bandit) vs. Quality (Ruff) issues across runs.
* **Grade Distribution**: Letter grade progress bars (A through F) with deduction calculations.
* **Engine Architecture Summary**: Status and documentation for Ruff and Bandit static AST engines.
* **Recent Scans Table**: Compact table with duration, grade badge, findings split, and one-click workspace loading.

### 4. Accessible Findings & Explain · Fix · Verify
* **Multi-Factor Accessibility**: Severity is **never communicated through color alone**; each badge includes distinct iconography and text (`ShieldAlert` Critical, `AlertTriangle` High, `AlertCircle` Medium, `CheckCircle2` Low, `Info` Informational).
* **Search & Filters**: Instant search across rule IDs, messages, and code snippets, with category pills and multi-criteria sorting.
* **5-Step Remediation Framework**:
  1. *What was detected*: Exact AST pattern and line/column numbers.
  2. *Why it matters*: Security and defect impact explanation.
  3. *How to improve*: Actionable remediation advice.
  4. *Safer Code Example*: Formatted code replacement with **Copy Code** and **Apply to Editor**.
  5. *Verify Fix*: Real-time **Re-Scan & Verify Fix** (`/api/v1/verify-fix`) calculating score delta (`+` / `-` points).

### 5. AI Security Assistant (OpenAI Responses API)
* **Unverified Suggestion Badge**: Clearly labels AI code blocks as `SUGGESTED FIX · UNVERIFIED` to separate advisory AI guidance from verified AST remediations.
* **Finding Context Preservation**: Pre-populates finding context (rule ID, message, line, and optional code snippet) directly into conversation threads.
* **Thread Management**: Save, view, and delete conversation threads backed by SQLite.
* **Key Isolation**: `OPENAI_API_KEY` remains exclusively on the backend server (`backend/.env`), never exposed to frontend clients.

### 6. Authentication & User Data Isolation
* **Argon2id Password Hashing**: Resistant to GPU/ASIC brute-force attacks.
* **Cookie-Based Sessions**: Secure, HTTP-only cookie authentication with anti-tamper validation.
* **Isolated Data Persistence**: Users access only their own scans, history, and AI conversations.

---

## 🛠️ Technology Stack

| Layer | Technology | Details |
|---|---|---|
| **Frontend** | React 19, Vite 8, TypeScript 5.9 | High-performance SPA with client-side proxy |
| **Styling & System** | CSS Design Tokens (Dual Theme) | Clean Apidog-inspired developer design language |
| **Motion & UI** | Motion for React (`motion/react`) | Fluid, performant, accessible transitions |
| **Telemetry & Charts** | Recharts v3 | Responsive AreaCharts, BarCharts, and tooltips |
| **Icons** | Lucide React | Accessible, high-contrast SVG developer icons |
| **Backend** | Python 3.12, FastAPI, Uvicorn | Async REST API with Pydantic v2 schemas |
| **Security Scanner** | OpenStack Bandit | Static AST scanner for Python security vulnerabilities |
| **Quality Engine** | Astral Ruff | High-speed Rust-based linter for PEP 8 and quality |
| **AI Integration** | OpenAI Responses API | Contextual security explanations and remediation |
| **Database** | SQLite (built-in `sqlite3`) | Isolated scan history, metrics, and user profiles |
| **Testing** | Pytest, HTTPX | 42 automated tests covering auth, API, and scanners |

---

## 📁 Repository Structure

```
collage-project/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   ├── assistant_routes.py   # AI Assistant conversation & chat endpoints
│   │   │   ├── auth_routes.py        # Argon2id register, login, logout, session routes
│   │   │   └── routes.py             # Analysis, verify-fix, compare-scans, metrics, history
│   │   ├── database/
│   │   │   └── session.py            # SQLite schema, migrations, user-isolated queries
│   │   ├── middleware/
│   │   │   └── security.py           # Rate limiting & OWASP security headers
│   │   ├── schemas/
│   │   │   ├── analysis.py           # Pydantic schemas for findings, summary & verification
│   │   │   └── auth.py               # Pydantic schemas for user registration and tokens
│   │   ├── services/
│   │   │   ├── auth_service.py       # Argon2id hashing & session management
│   │   │   ├── bandit_analyzer.py    # Bandit AST subprocess execution
│   │   │   ├── coordinator.py        # Analysis orchestration, scoring & fix verification
│   │   │   ├── openai_service.py     # OpenAI client with prompt injection sanitization
│   │   │   ├── recommendations.py    # Explain-Fix-Verify knowledge base
│   │   │   └── ruff_analyzer.py      # Ruff AST subprocess execution
│   │   ├── config.py                 # Security boundaries, timeouts, CORS origins
│   │   └── main.py                   # FastAPI lifespan & application setup
│   ├── tests/
│   │   ├── test_api.py               # API endpoints & scan comparison tests
│   │   ├── test_assistant.py         # AI Assistant service & route tests
│   │   ├── test_auth.py              # Authentication, passwords & rate limiting tests
│   │   ├── test_bandit.py            # Bandit scanner AST tests
│   │   ├── test_ruff.py              # Ruff linter AST tests
│   │   ├── test_security.py          # Security limits & temporary file cleanup tests
│   │   └── test_user_isolation.py    # Multi-user data isolation tests
│   ├── codeguard.db                  # Local SQLite database
│   └── requirements.txt              # Backend dependencies
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── AssistantView.tsx         # AI Security Assistant with thread management
│   │   │   ├── AuthView.tsx              # Clean authentication modal (login / register)
│   │   │   ├── CodeEditor.tsx            # Editor with Git repo URL, file upload & line markers
│   │   │   ├── DashboardView.tsx         # Recharts telemetry, KPI cards & grade distribution
│   │   │   ├── FindingsList.tsx          # Accessible findings list with filters & search
│   │   │   ├── FindingsSummary.tsx       # Health score & metrics summary bar
│   │   │   ├── FixVerificationPanel.tsx  # 5-step Explain. Fix. Verify. inspector
│   │   │   ├── Header.tsx                # Compact top navigation with live status & theme toggle
│   │   │   ├── HistoryView.tsx           # Persisted SQLite scan table with search
│   │   │   ├── ScanComparisonModal.tsx   # Dual-scan delta comparison dialog
│   │   │   ├── SettingsView.tsx          # Scanner binary paths & security limits
│   │   │   └── WorkspaceSidebar.tsx      # Project explorer & sample loader
│   │   ├── services/
│   │   │   ├── api.ts                    # Type-safe API client
│   │   │   └── theme.ts                  # Dual-theme persistence service
│   │   ├── types/
│   │   │   └── index.ts                  # Shared TypeScript interfaces
│   │   ├── App.tsx                       # App coordinator with Motion transitions
│   │   └── index.css                     # Design tokens & responsive styles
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
# Navigate to backend directory
cd backend

# Create virtual environment and activate
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# Install dependencies
pip install -r requirements.txt

# (Optional) Add your OpenAI API key for AI assistant features
# Copy .env.example to .env and configure:
# OPENAI_API_KEY=sk-...

# Start the FastAPI server
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```
* **API Documentation**: [http://127.0.0.1:8001/docs](http://127.0.0.1:8001/docs)
* **Health Check**: [http://127.0.0.1:8001/api/v1/health](http://127.0.0.1:8001/api/v1/health)

### 3. Start the Frontend
```powershell
# Open a new terminal and navigate to frontend directory
cd frontend

# Install dependencies
npm install

# Start Vite development server
npm run dev
```
* **Web Application**: [http://localhost:5173](http://localhost:5173)

---

## 🧪 Testing & Validation

### Backend Integration Test Suite (42 Pytest Tests)
```powershell
cd backend
.\.venv\Scripts\pytest -v
```
*Output: `42 passed in 18.86s (100% pass rate)`*

### Frontend Production Build (TypeScript & Vite)
```powershell
cd frontend
npm run build
```
*Output: `✓ built in 1.37s (0 errors)`*

---

## 🔒 Security Principles

1. **Zero Code Execution**: Code submissions are parsed strictly into Abstract Syntax Trees using Bandit and Ruff. User code is never imported, compiled, or executed via `eval()` or `exec()`.
2. **Safe Argument Vectors**: Subprocesses are invoked with explicit argument arrays (`shell=False`) to prevent command injection.
3. **Directory Traversal Protection**: Filenames are strictly sanitized using `Path(filename).name`.
4. **Isolated Temporary Workspaces**: Submitted code is written to isolated OS temporary directories and purged immediately after analysis.
5. **Brute-Force & DoS Defense**: In-memory sliding-window rate limiting protects auth and scanning endpoints.
6. **OWASP Security Headers**: Automatic injection of `X-Content-Type-Options`, `X-Frame-Options`, `Content-Security-Policy`, and `Referrer-Policy`.

---

## 📄 License
This project is developed for educational and professional static analysis research.
CodeGuard AI · Explain · Fix · Verify
