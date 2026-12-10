# MAASHE EvalX — Smart MCQ Assessment Management Website

A modern, responsive, **100% static frontend** MCQ Assessment Management Platform built with **HTML5, Tailwind CSS, Vanilla JavaScript, Chart.js, Lucide Icons, SheetJS, jsPDF, and docx.js** — designed for instant deployment on **GitHub Pages** without any backend, server, or external database.

> **Browser Storage Notice:**  
> All user accounts, administrator accounts, passwords, assessments, enrollment codes, and results are persisted locally in the browser's `LocalStorage` and `sessionStorage`. This static client-side architecture stores data privately per browser and does not provide server-side authentication or cross-device sync.

---

## Key Features

### Home Page (`index.html`)
- Student-focused landing page with **Student Login** and **Student Register** entry points (Admin login is intentionally omitted from the home page)
- Live platform counters read directly from `LocalStorage`
- Light & Dark theme toggle persisted across sessions

### Admin Portal (`admin/`)
- **Separate Admin Entry (`admin/index.html`, `admin/register.html`, `admin/login.html`)**:
  - Kept completely separate from the Student home page (`index.html`) — access directly via `admin/` (`admin/index.html`), `admin/login.html`, or `admin/register.html`
  - Dedicated administrator registration form (Full Name, Username, Organization/Department, Email ID, Password, Confirm Password) stored in `mcq_admin`
  - Admin sign-in with Remember Me and Password Reset support
- **Admin Dashboard (`admin/dashboard.html`)**:
  - KPIs: Total Participants, Total Assessments, Exam Attempts, Average Score, Highest Score
  - Interactive **Chart.js** visualizations: Assessment Participation, Score Distribution, and Assessment Performance
  - Recent Activities feed
  - Full JSON Backup Export, JSON Backup Import, and Clear Workspace Data controls
- **Participant Management (`admin/participants.html`)**:
  - Search by name, email, or ID; filter by status and attendance; column sorting; pagination
  - View participant profile & exam history, edit details, add participant, delete participant
  - 5-format Export Dropdown (**Excel `.xlsx`**, **CSV `.csv`**, **JSON `.json`**, **Word `.docx`**, **PDF `.pdf`**) for All or Filtered rows
- **Assessment Management (`admin/assessments.html` & `admin/create-assessment.html`)**:
  - Create, edit, duplicate, preview, publish, close, and delete assessments
  - Configurable duration, passing percentage, marks per question, negative marking, instructions, start/end dates, shuffle questions/options, retakes, and immediate results
  - Automatic unique enrollment code generation upon publishing, plus code copy, regeneration, enable/disable toggle, expiry date, enrollment limit, and enrolled participants modal
- **Question Bank Builder (`admin/questions.html`)**:
  - Add, edit, duplicate, delete, reorder (Move Up/Down), and preview MCQs
  - Bulk add multiple questions in a single modal
  - Import questions from **Excel (`.xlsx`) / CSV** via SheetJS + downloadable Excel template
- **Results & Reports (`admin/results.html`)**:
  - Filter attempts by assessment, participant, and Pass/Fail status
  - Export filtered or full results to Excel, CSV, JSON, Word, and PDF
- **Retake Approval & Control (`admin/retake-requests.html`)**:
  - Toggle retake request availability per assessment from `admin/assessments.html` or `admin/create-assessment.html`
  - Review student retake requests with optional admin notes, Approve, Reject, or Revoke approvals
- **Limits, Quotas & Alerts (`admin/limits.html`)**:
  - Live meters for Browser `LocalStorage` cache usage, Firebase free-tier daily reads/writes, and per-assessment seat capacities
  - Configurable warning thresholds, toast & dashboard alert banners, step-by-step solution playbook, and one-click actions (`+50 Seats`, `Clean Exam Sessions Cache`)

### Student Portal (`student/`)
- **Registration & Login (`student/register.html`, `student/login.html`)**:
  - Validation for required fields, email format, password confirmation, and duplicate email prevention
  - Remember Me support, Password Reset modal, and `sessionStorage` login state
- **Student Profile (`student/profile.html`)**:
  - Persistent login across reloads/tabs until explicit sign-out
  - Built-in SVG avatar selector, custom photo upload as Display Picture (auto-resized), and remove photo option
  - Optional personal details (phone, date of birth, gender, institution, city/country, bio) and password update
- **Student Dashboard (`student/dashboard.html`)**:
  - Summary KPIs, enrolled assessments grid, recent results table, and **Assessment Enrollment Modal** (`Verify Code` + `Enroll Now` with status, enablement, expiry, limit, and duplicate checks)
- **Examination Interface (`student/exam.html`)**:
  - One-question-at-a-time layout with 4 selectable options, Next/Previous, Mark for Review, Clear Answer
  - Color-coded Question Navigation Panel, Answered/Unanswered/Marked counters, progress bar
  - Live countdown timer with automatic submission at `00:00` and confirmation modal before manual submit
  - Continuous `LocalStorage` session persistence (`mcq_exam_sessions`) for accidental refresh recovery and post-submission locking
- **Result Page (`student/result.html`)**:
  - Animated SVG circular progress indicator, full score & negative-marking breakdown, tier-based motivational quotes, Retake Assessment (when enabled), Question-by-Question Review (when enabled), and Back to Dashboard

---

## Project Structure

```text
Exam Portal/
├── index.html
├── reset-password.html    # Supabase Auth email password recovery page
├── README.md
├── supabase_schema.sql
├── supabase_migration_auth_rls.sql # Profiles table, triggers, RLS policies & exam grading RPCs
├── supabase_migration_quiz.sql     # Live Quiz RLS policies & synchronized RPCs (3-2-1 countdown, Top 3 scoring)
├── assets/
│   └── images/
│       └── logo.svg
├── css/
│   └── styles.css
├── js/
│   ├── config.js          # App metadata, storage keys, Firebase + Supabase config & mode
│   ├── storage.js         # Centralized LocalStorage + Firebase/Supabase Cloud Sync & failover
│   ├── auth.js            # Admin/Student registration & auth guards, sidebar/topbar, theme, modals, toasts
│   ├── admin.js           # Admin dashboard KPIs & Chart.js charts
│   ├── participants.js    # Participant CRUD, sorting, filtering, pagination, export
│   ├── assessments.js     # Assessment builder, lifecycle & enrollment code manager
│   ├── questions.js       # Question bank CRUD, reorder, bulk add, SheetJS Excel/CSV import
│   ├── enrollment.js      # Student dashboard & enrollment code verification
│   ├── exam.js            # Timed exam engine, refresh recovery & evaluator
│   ├── results.js         # Admin results table & student circular result report
│   ├── retakes.js         # Retake request & admin approval workflow
│   ├── profile.js         # Student profile, avatar picker, DP upload & personal details
│   ├── limits.js          # Quota/cache meters, warning thresholds & remediation actions
│   └── export.js          # 5-format exporter (.xlsx, .csv, .json, .docx, .pdf)
├── admin/
│   ├── index.html
│   ├── register.html
│   ├── login.html
│   ├── dashboard.html
│   ├── participants.html
│   ├── assessments.html
│   ├── create-assessment.html
│   ├── questions.html
│   ├── results.html
│   ├── retake-requests.html
│   └── limits.html
└── student/
    ├── register.html
    ├── login.html
    ├── dashboard.html
    ├── profile.html
    ├── exam.html
    └── result.html
```

---

## Getting Started (Clean Initial Workspace)

The application initializes with an empty workspace ready for live use:

1. **Register an Administrator:** Open `admin/` (`admin/index.html`) or `admin/register.html` directly to create your administrator account, then sign in at `admin/login.html`.
2. **Create & Publish an Assessment:** Build your assessment and questions in the Admin Console, then click **Publish** to generate a unique enrollment code.
3. **Candidate Flow:** Students register at `student/register.html` (or from the home page `index.html`), sign in, enter the assessment code, take the timed exam, and view their results.

---

## Supabase Auth, PostgreSQL & Security Setup (GitHub Pages)

`MAASHE EvalX` uses **Supabase Auth** (Email/Password, Google OAuth, Email Password Recovery) + **Supabase PostgreSQL** (`public.profiles` + `public.mcq_documents`) with Row Level Security (RLS) and server-side exam grading RPCs.

### 1. Run Database Schema & Auth/RLS Migration
1. Open your project at [supabase.com](https://supabase.com/).
2. In **SQL Editor → New Query**, ensure `supabase_schema.sql` has been run, then run **`supabase_migration_auth_rls.sql`**.
   - Adds `public.profiles` (UUID primary key linked to `auth.users(id)`, `department`, `registration_method`, `account_status`, `created_at`, `updated_at`) without touching existing data.
   - Enables RLS policies and `SECURITY DEFINER` RPCs (`check_email_registration`, `get_exam_questions_for_student`, `submit_exam_and_grade`, `get_review_questions_for_result`, `get_assessment_summary_by_code`).

### 2. Configure URLs & Google OAuth in Supabase Dashboard
1. Go to **Authentication → URL Configuration**:
   - **Site URL:** `https://sanjaysj0703.github.io/Maashe-EvalX`
   - **Redirect URLs** (add all):
     - `https://sanjaysj0703.github.io/Maashe-EvalX/student/register.html`
     - `https://sanjaysj0703.github.io/Maashe-EvalX/student/login.html`
     - `https://sanjaysj0703.github.io/Maashe-EvalX/reset-password.html`
     - `https://sanjaysj0703.github.io/Maashe-EvalX/admin/dashboard.html`
2. Go to **Authentication → Sign In / Providers → Google**:
   - Enable Google provider, paste your **Client ID** and **Client Secret** from Google Cloud Console (with Authorized Redirect URI `https://yizuxiatmundhqzkprub.supabase.co/auth/v1/callback`).
3. Verify `SUPABASE_CONFIG` in `js/config.js` contains your Project URL and Publishable/Anon key (never `service_role`).

---

## Deploying to GitHub Pages

All links, scripts, stylesheets, and assets use **relative paths** (e.g., `../js/storage.js`, `student/login.html`) with zero root-relative `/...` URLs, ensuring compatibility with both user sites (`username.github.io`) and project sites (`username.github.io/repo-name/`).

1. Push the contents of this folder so `index.html` is at the repository root:
   ```bash
   git init
   git add .
   git commit -m "Initial commit: MAASHE EvalX MCQ Assessment Platform"
   git branch -M main
   git remote add origin https://github.com/<your-username>/maashe-evalx.git
   git push -u origin main
   ```
2. In your GitHub repository, go to **Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch** → **`main` / `/ (root)`**, then click **Save**.
