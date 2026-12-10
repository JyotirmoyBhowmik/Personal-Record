# Personal Group 6 — Learn & AI (`Language Companion` & `Smart Inbox Triage`)

The Learn & AI group combines offline-first Indian language learning (Hindi & Bengali) with privacy-first AI email triage, backed by Postgres persistence and the session-protected server AI proxy (`/api/ai`).

---

## 1. Server-Side AI Proxy (`/api/ai`)

All Gemini requests run strictly on the server via `@google/genai` (`gemini-4-hydrogen`):
- **No Browser API Keys:** The Gemini key is read server-side from Admin settings (`ai.gemini_api_key`) or `process.env.GEMINI_API_KEY` and is never exposed to browser code.
- **Rate Limits & Daily Quota:** Protected by the site session cookie, per-minute route rate limiting (`20 req/min`), and a configurable daily cap (`ai.daily_limit`, default `100/day`).
- **Graceful Offline Behaviour:** If no Gemini key is configured, `/api/ai` responds cleanly with a clear informational notice; offline phrasebooks, Leitner flashcards, and local deterministic email triage remain fully usable.

---

## 2. Language Companion (`/personal/language-companion`)

### Features
- **Hindi (हिन्दी) & Bengali (বাংলা) Topic Phrasebooks:** 24 curated everyday Indian phrases per language across 6 topics (`Greetings & Etiquette`, `Travel & Metro`, `Dining & Tea`, `Shopping & UPI`, `Work & Tech`, `Home & Family`) with Web Speech pronunciation (`hi-IN` / `bn-IN`).
- **Phrase of the Day:** Deterministic daily pick per language with one-tap audio playback and promotion to your flashcard deck.
- **Transliteration Toggle:** Show or hide Roman transliteration globally across Phrase of the Day, Topic Phrases, Leitner Flashcards, and AI Tutor prompts.
- **Leitner Spaced-Repetition Flashcards (Postgres `language_flashcards`):**
  - Five Leitner boxes (`1d`, `3d`, `7d`, `14d`, `30d` intervals); reaching Box 5 marks a card as `mastered`, while "Again" resets to Box 1.
  - One-tap **Load Starter Deck**, custom card creation, daily study **Streak** counter, and Home "Needs attention" + daily outbox reminders (`Language Review Due`).
- **AI Conversation Practice with Correction Mode:** Switch between **Correction Mode** (explicit grammar, gender agreement, verb conjugation, and politeness register feedback) and **Free Dialogue**, with India-specific roleplay scenarios.
- **Export & Import:** Full JSON backup plus formula-injection-safe CSV export and clean re-import synced to Postgres.

---

## 3. Smart Inbox Triage (`/personal/inbox-triage`)

### Features
- **Automatic Client-Side PII Redaction:** Before any text leaves your browser for `/api/ai`, email addresses (`[EMAIL_1]`), Indian & international phone numbers (`[PHONE_1]`), and optional PAN / 12-digit IDs (`[PAN_1]`, `[ID_1]`) are automatically masked with consistent placeholders. Includes a live counter and an **Inspect Sent Text** preview toggle.
- **3–5 Saved Writing Samples (Postgres `inbox_writing_samples`):** Save up to 5 personal email examples (or load 3 Indian professional starters) so drafted replies mirror your natural greeting, brevity, and sign-off.
- **Structured Triage Extraction:** Extracts a concise **Summary**, **Urgency** (`low`/`medium`/`high`/`critical`), **Eisenhower Quadrant**, **Detected Deadlines**, checkable **Action Items**, and an editable **Draft Reply**.
- **Privacy-First Opt-In Save:** Pasted threads are **never** saved automatically. Click **Save to History** to persist the redacted summary, urgency, deadline, action items, and draft reply in Postgres (`inbox_triage_items`).
- **Deadline Reminders:** Open saved triages with a `due_date` within 3 days (or overdue) trigger Home "Needs attention" items and daily outbox alerts (`Inbox Triage Deadline`).
- **Export & Import:** JSON backup and formula-injection-safe CSV export/re-import.

---

## 4. Database Schema & API Routes

- **Migrations:**
  - `db/migrations/0007_personal_learn_ai.sql` — creates `language_flashcards` and `inbox_triage_items`.
  - `db/migrations/0019_personal_learn_ai_ext.sql` — adds `language_flashcards.topic` (Hindi default), `inbox_triage_items.urgency` + `meta`, and the `inbox_writing_samples` table.
- **Session-Protected API Endpoints:**
  - `GET / POST /api/language-companion` & `GET / PATCH / DELETE /api/language-companion/[id]`
  - `GET / POST /api/inbox-triage` & `GET / PATCH / DELETE /api/inbox-triage/[id]`
  - `GET / POST /api/inbox-writing-samples` & `GET / PATCH / DELETE /api/inbox-writing-samples/[id]`
  - `POST /api/ai` (server-side Gemini proxy)
