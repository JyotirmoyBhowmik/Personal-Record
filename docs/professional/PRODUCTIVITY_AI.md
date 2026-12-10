# Professional Group 3 — Productivity & AI Modules

This group covers **Meeting-to-Action Converter** and **Certification Prep Companion**, backed by PostgreSQL (`db/migrations/0010_professional_productivity_ai.sql` and `0014_professional_productivity_ai_ext.sql`), session-protected API routes, daily digest reminders, and browser-first parsing with local PII/secret redaction.

---

## 1. Meeting-to-Action Converter (`/professional/meeting-actions`)

### Capabilities
- **In-Browser Deterministic Parser (`src/lib/engines/meetingActionsEngine.ts`):** Parses pasted CAB, architecture review, or standup notes entirely inside the browser into:
  - **Attendees** (`Attendees:`, `@mentions`, and inferred action owners)
  - **Key Decisions** (`Decision:`, `Agreed:`, `Resolved:`, `Approved:`)
  - **Risks & Blockers** (`Risk:`, `Blocker:`, `Concern:`)
  - **Action Items** (checkboxes `- [ ]`, `Action:`, `@Owner`, or `Name to/will/needs to ...`) with normalized due dates (`YYYY-MM-DD`, `DD/MM/YYYY`, `today`, `tomorrow`, weekday names, `EOW`, `next week`) and inferred priorities (`low`, `medium`, `high`, `critical`).
- **Privacy-First AI Polish:** Optional Gemini recap polish via `/api/ai` (`task: 'meeting_actions'`) redacts IPs, emails, tokens, phone numbers, PAN, and ID patterns locally in the browser before transmission (enabled by default).
- **Minimal Raw Data Retention:** Saving a meeting persists structured minutes, decisions, follow-up email, and linked action items in Postgres (`meeting_records` + `meeting_action_items`) while leaving raw transcript archival **off by default**.
- **Cross-Meeting Action Tracker & History:** Filter actions by status (`open`, `in_progress`, `blocked`, `done`), priority, and owner; export Markdown minutes or copy follow-up emails; full JSON and CSV import/export.
- **Daily Digest Reminders:** `runDailyAlertScanAndDigest()` flags overdue and due-soon (`<= 2 days`) open action items in `notifications_outbox`.

### Tables & Endpoints
- `meeting_records` -> `/api/meeting-actions`
- `meeting_action_items` -> `/api/meeting-action-items`
- Optional AI polish -> `/api/ai` (`task: 'meeting_actions'`)

---

## 2. Certification Prep Companion (`/professional/cert-prep`)

### Capabilities
- **Multi-Track Exam Readiness:** Built-in starter tracks and exam banks for **CCNP ENCOR (350-401)**, **Microsoft AZ-305**, **CISSP**, **AWS-SAP**, and **CKA**, plus custom exam tracks with target exam dates and domain definitions.
- **SM-2 + Leitner Box (1–5) Spaced Repetition (`src/lib/engines/certPrepEngine.ts`):** Interactive flashcard queue due today with `Again / Hard / Good / Easy` ratings that adjust Leitner box, SM-2 ease factor, next review interval, and card mastery status directly in Postgres.
- **Timed Mock Exams & Weak-Domain Analytics:** Randomized timed MCQ sprints (10 min / 25 min) with per-domain scoring, pass/fail threshold evaluation, persisted attempt history (`cert_prep_tracks.meta.mockAttempts`), and automatic weakest-domain surfacing.
- **Offline & AI Study Card Generation:**
  - Deterministic browser generator converts pasted Markdown headings (`## Domain`) and `Term: Definition` bullets into flashcards and MCQs with zero network calls.
  - Optional Gemini generator (`/api/ai`, `task: 'cert_prep'`) supports both locally-redacted text notes and uploaded PDFs (up to 4 MB).
- **Export / Import & Daily Alerts:** Clean JSON & CSV export/re-import via `ModuleShell`, Home Needs Attention cards for upcoming exams (`<= 14 days`), and daily digest alerts for exam countdowns and due flashcard queues.

### Tables & Endpoints
- `cert_prep_tracks` -> `/api/cert-prep`
- `cert_prep_flashcards` -> `/api/cert-prep-flashcards`
- Optional AI question generator -> `/api/ai` (`task: 'cert_prep'`)
