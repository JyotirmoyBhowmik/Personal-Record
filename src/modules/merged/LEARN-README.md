# Learn Module (`learn`)

**Access Level:** Level 1 (Standard Site Gate — non-sensitive learning decks)  
**Canonical Route:** `/personal/plan-learn/learn`  
**Legacy Routes (1-Hop 301):** `/personal/language-companion`, `/personal/learn-ai/language-companion`, `/professional/cert-prep`, `/professional/productivity-ai/cert-prep`  
**Alias Module IDs:** `language-companion`, `cert-prep`, `learn-custom-decks`

## Architecture & Shared Leitner Engine
- **Decks by Type (`learn_custom_decks`):** `language`, `certification`, and `custom` (`?tab=languages`, `?tab=certifications`, `?tab=custom-decks`).
- **One Leitner + SM-2 Engine (`src/modules/merged/learnUnifiedEngine.ts`):** Unified box-progression (`reviewUnifiedLearnCard`), due-today queue (`getDueQueueForDeck`), streak calculation, and per-deck Box 1–5 statistics (`computeDeckLeitnerStats`) shared across all three deck types.
- **Language AI Conversation Practice:** Integrated directly inside the **Language** deck view (`callAiEndpoint('language_tutor', ...)` + offline phrasebook + speech synthesis).
- **Certification Exam Simulator:** Integrated inside the **Certification** deck view (`scoreMockExam`), updating deck readiness % in Postgres.
- **One-release read-only legacy tables:** `language_flashcards`, `cert_prep_tracks`, `cert_prep_flashcards` (frozen via `enforce_legacy_table_readonly()` after backfill in migration `0032`).
