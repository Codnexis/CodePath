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

## Installation

```powershell
cd D:\codetracker
npm install
$env:NODE_ENV = "development"
npm start
```

Open `http://localhost:3000`.

## Scripts

- `npm start` - run the server
- `npm run dev` - run with Node watch mode
- `npm run seed` - seed entry point

The SQLite database is stored at `data/codepath.db`. Initial schema, safe schema migrations and seed data are applied automatically. Existing learning records are preserved and migrated into one local dataset; the app does not create, select, or display a user profile.

## Private local mode

This version has no sign-in, registration, automatic local user, profile page, admin panel, password, email OTP, session, or CSRF flow. Learning records from previous accounts are combined into a single local dataset. Topic progress is merged by keeping the most advanced existing status; existing notes, projects, study history, and practice records are preserved. The app binds to `127.0.0.1`; do not expose it through a public host, reverse proxy, or shared network.

The app refuses to start when `NODE_ENV=production` or when running on Vercel. During migration, obsolete account, authentication, session, and admin-audit tables are removed after learning data, settings, and curriculum overrides are moved into the global local dataset.

## API

The application provides REST endpoints for semesters, subjects, languages, frameworks, topics, topic status, notes, study tasks, study sessions, projects, practice questions, revision progress, analytics, settings, search and backups.

`/api/admin/*`, `/api/profile`, `/api/local-user`, and `/api/auth/*` endpoints are not available and return JSON 404 responses.

## Production

This no-auth build is not suitable for Vercel or any public production deployment. Keep `.env` private and never commit it; `.gitignore` excludes it.
