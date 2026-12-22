# CodePath

CodePath is a personal B.Tech CSE learning management platform built with HTML, CSS, vanilla JavaScript, Node.js, Express and SQLite.

## Features

- 8-semester roadmap with Semester 1 completed and Semester 2 current
- 34 programming languages and 56 frameworks/technologies
- Subject, topic and status management
- Persistent topic progress
- Study tasks and study session history
- Notes with code snippets and links
- Project tracking
- Practice questions and revision progress
- Search and analytics
- JSON/CSV export and JSON import
- Light and dark themes
- Responsive desktop, tablet and mobile interface

## Requirements

- Node.js 18 or newer
- npm
- A Resend account and verified sending domain for email delivery

## Installation

```powershell
cd D:\codetracker
npm install
npm start
```

Open `http://localhost:3000`.

## Scripts

- `npm start` - run the server
- `npm run dev` - run with Node watch mode
- `npm run seed` - seed entry point

The SQLite database is stored at `data/codepath.db`. Initial schema, safe schema migrations and seed data are applied automatically. Existing learning data is preserved on restart and assigned to the first student account after that account verifies its email.

## Email OTP configuration

1. Copy `.env.example` to `.env`.
2. In Resend, create an API key and verify the sender domain.
3. Set `RESEND_API_KEY` and `EMAIL_FROM` in `.env`, using the verified sender address.
4. Confirm `ADMIN_EMAIL` is the owner's email address.
5. Set unique, long random values for `SESSION_SECRET` and `OTP_SECRET`.
6. Restart with `npm start`.

The app does not return OTP codes from its API. Registration stays unverified if Resend is unavailable; a user can retry sending the code. Live delivery has not been confirmed until a real Resend request succeeds with your credentials.

The configured owner uses the normal account creation and OTP verification screens; there is no separate public admin-registration route or default admin password. After verified sign-in with the email in `ADMIN_EMAIL`, the **Owner Admin** navigation item appears. Admin status is derived server-side from the verified account email and environment configuration; no client-supplied role is accepted.

## Authentication and account data

- Sign-up requires email verification before login.
- Verification and password-reset codes are six digits, expire after five minutes, and allow at most five attempts. Resending is limited to once per 60 seconds.
- Passwords use bcrypt hashing. Sessions are stored in SQLite with only a hash of the session identifier, protected by HTTP-only cookies, and checked with CSRF tokens.
- Notes, topics' progress, tasks, study sessions, projects, practice, revisions, settings and exports are scoped to the signed-in user.
- Profile settings, password changes and account deletion are available under **My Profile**.
- Student-created languages, technologies, subjects and topics are private; shared suggested curriculum progress and notes remain scoped to each account.

## Owner admin

The Owner Admin panel provides user counts and progress summaries, user search/profile review, account activation/suspension/deletion, curriculum topic and subtopic management, shared language library management, registration and learning analytics, admin password changes and recent audit activity. Admin APIs are protected by both the signed-in, verified session and the configured owner email.

The application does not create an owner account or password automatically. Register the configured owner email through the normal verification flow once Resend is configured. User management excludes passwords, OTPs, session identifiers and secrets. Curriculum topic edits update content fields only and leave existing student progress rows unchanged. Deleting a topic removes progress attached to that topic; deleting a language with linked topics is blocked until those topics are reassigned.

## API

The application provides REST endpoints for semesters, subjects, languages, frameworks, topics, topic status, notes, study tasks, study sessions, projects, practice questions, revision progress, analytics, settings, search and backups.

Owner endpoints include `/api/admin/dashboard`, `/api/admin/users`, `/api/admin/users/:id`, `/api/admin/users/:id/status`, `/api/admin/analytics`, `/api/admin/topics` and `/api/admin/languages`.

## Production

Set `NODE_ENV=production`, `APP_URL` to the public HTTPS origin, a stable `SESSION_SECRET` and `OTP_SECRET`, and valid Resend sender credentials. HTTPS is required in production so session cookies are marked `Secure`. Never commit `.env`; `.gitignore` excludes it.

On Vercel, set the project root to this repository's root and redeploy after pushing changes. `api/[...path].js` forwards `/api/*` requests to the Express application; unmatched API routes and application errors return JSON. Confirm the deployment's `/api/auth/csrf` response has an `application/json` content type before testing sign-in. The current SQLite database and session store use a local file, which is not durable or shared across Vercel function instances; use persistent database and session storage before relying on Vercel for production user accounts.
