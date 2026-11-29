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
├── README.md
├── supabase_schema.sql    # PostgreSQL JSONB table + RLS policy for Supabase Free Tier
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

## Multi-Device Cloud Sync Setup (Supabase Free Tier + Firebase Fallback)

By default, `MAASHE EvalX` supports both **Supabase (PostgreSQL Free Tier)** and **Firebase Firestore**. When `CLOUD_MODE: 'auto'` is active in `js/config.js`, the portal automatically falls back to Supabase if Firebase fails to fetch, times out, or hits its Spark 50k reads/day limit.

### Option A: Supabase (PostgreSQL Free Tier) — Recommended for 100+ Concurrent Participants
Supabase includes **unlimited API requests** and a **500 MB PostgreSQL database** on the free plan, so 100+ simultaneous students registering and fetching enrollment details will never hit daily read caps.

1. Create a free project at [supabase.com](https://supabase.com/).
2. Open **SQL Editor → New Query**, paste the contents of `supabase_schema.sql`, and click **Run** (this creates the `public.mcq_documents` JSONB table, lookup indexes, RLS policy, and Realtime publication).
3. Go to **Project Settings → API** and copy your **Project URL** and **anon public** key into `js/config.js`:
   ```js
   SUPABASE_CONFIG: {
     url: 'https://YOUR_PROJECT_REF.supabase.co',
     anonKey: 'YOUR_ANON_PUBLIC_KEY'
   },
   // Use 'supabase' for direct PostgreSQL (fastest for 100+ simultaneous users),
   // or 'auto' to try Firebase first and seamlessly fail over to Supabase.
   CLOUD_MODE: 'supabase',
   ```
4. Commit and push `js/config.js` to GitHub. Every student and admin device connects automatically, and the Admin Dashboard topbar displays **Cloud Synced (Supabase)** (or **Supabase Fallback Active** in `auto` mode).

### Option B: Firebase Firestore Setup
1. Go to [Firebase Console](https://console.firebase.google.com/) and create a free project.
2. In the left sidebar, open **Build → Firestore Database** → **Create database**.
3. Under **Rules**, publish:
   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /{document=**} {
         allow read, write: if true;
       }
     }
   }
   ```
   *(Note: Open rules allow client-only static sites without Firebase Auth to read/write shared collections for classroom/team use. For hardened production security, add Firebase Authentication and user-scoped rules.)*
4. Open **Project Settings → Your apps → Web (`</>`)**, register an app, and copy the `firebaseConfig` values into `FIREBASE_CONFIG` inside `js/config.js`.
5. If you already created assessments locally before connecting cloud sync, click **Push Local Data to Cloud** on `admin/dashboard.html`.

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
