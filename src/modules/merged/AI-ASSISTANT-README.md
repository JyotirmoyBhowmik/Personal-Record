# AI Assistant (Merge C)

Unifies **Inbox Triage**, **Meeting Actions**, **Summarise**, and **Rewrite** into one `ai-assistant` module backed by a single server-side AI proxy (`/api/ai`).

- **Pre-Call PII/Infra Redaction (`src/lib/ai-redaction.ts`):** Toggleable redaction (ON by default) strips emails, phone numbers, IPv4/IPv6 addresses, and internal/external hostnames before calling Gemini on the server.
- **Daily Token Budget & Per-Request Size Limit:** Configurable in **Admin → Settings** (`ai.daily_token_budget`, `ai.max_request_chars`) and enforced server-side on every `POST /api/ai` request (HTTP `413` for oversized prompts, HTTP `429` when daily token budget is exhausted).
- **Zero-Text Usage Log (`ai_usage_logs`):** Records `module_id`, `task_mode`, `model`, `prompt_tokens`, `output_tokens`, `total_tokens`, `redacted`, and `usage_date`. Never stores prompt or response text.
- **Meeting Actions -> Shared Tasks & Calendar Hub:** Action items extracted in Meeting Actions save to `meeting-action-items` and sync dated tasks to `calendar-reminders` (`calendar_events`, linked via `calendar_event_id`).
- **Migration (`0035_merge_ai_assistant_unified.sql`):** Creates `ai_usage_logs` and adds `meeting_action_items.calendar_event_id`.
- **Redirects & Aliases:** `/personal/learn-ai/inbox-triage` -> `/professional/productivity-knowledge/ai-assistant?tab=inbox`, `/professional/productivity-ai/meeting-actions` -> `/professional/productivity-knowledge/ai-assistant?tab=meetings`.
