# Changelog

All notable platform enhancements to **Personal-Record** are documented here in implementation order.

## Enhancement 1 — Configurable Dashboard Widgets
- Added migration `0042_dashboard_widgets.sql` (`dashboard_widget_layouts`) storing widget order, visibility, and span independently per device class (`desktop`, `mobile`).
- Added `GET /api/dashboard/widgets` and `PUT /api/dashboard/widgets` (Level 1 + CSRF + audit log) aggregating live data for **Needs Attention**, **Next 7 Days**, **Pinned**, **Recent**, **Net Worth Trend**, **This Month's Spend**, **Cloud Cost vs Budget**, and **System Health**, with strict Level 2 masking for Net Worth and Business Expenses when locked.
- Upgraded `DashboardPage` with `DashboardWidgetsBoard` supporting drag-and-drop and keyboard arrow reordering, hide/show toggles, device-class switching, and reset to defaults.
- Added automated tests in `tests/enhancement-1-dashboard-widgets.test.ts` and gate coverage in `scripts/verify-gate.mjs`.


## Enhancement 2 — Search v2
- Added `src/lib/search-v2.ts` and `GET /api/search` with rule-based natural queries (`warranties expiring this month`, `unpaid invoices`, `expiring documents`, `upcoming bills`, `open risks`, `low stock`), typo-tolerant Levenshtein matching, and inline filter syntax (`module:`, `tag:`, `type:`, `after:`, `before:`).
- Enforced server-side `"Level 2 locked"` placeholder hits for sensitive modules when Level 2 is locked so sensitive titles and previews never leak.
- Upgraded `CommandPalette` (`Ctrl/Cmd+K`) with module/type/date/tag filters, recent searches, split result preview pane, and command actions (`Add expense`, `Open calendar`, `Scan receipt or invoice`).
- Added tests in `tests/enhancement-2-search-v2.test.ts` and gate coverage for `/api/search`.

## Enhancement 3 — Receipt and Invoice Capture
- Added `src/lib/receipt-capture.ts` with on-demand browser OCR (`tesseract.js` loaded dynamically), pure-TS PDF text extraction, rule-based Indian GST/warranty parser, redacted optional AI extraction helper, and payload prefill mappers for **Assets & Items**, **Business Expenses**, **Bills & Subscriptions**, and **Insurance**.
- Added `src/components/capture/ReceiptCaptureModal.tsx` with camera/file upload, progress bar, mandatory review step, and module save flow wired to Command Palette (`Scan receipt or invoice`) and Dashboard (`Scan Receipt`).
- Added unit tests in `tests/enhancement-3-receipt-capture.test.ts`.

## Enhancement 4 — Record History and Undo
- Added migration `0043_record_versions.sql` (`record_versions`) storing previous record JSON, actor, action (`update`, `delete`, `restore`), and timestamp.
- Wired automatic snapshot capture into `PATCH` and `DELETE` on `/api/[module]/[[...rest]]` and added `/api/record-versions` (`GET` list, `POST` restore with Level 2 enforcement, `DELETE` 90-day purge with Level 3 + step-up).
- Added **History** panel (`RecordHistoryPanel`) inside `ModuleShell` with snapshot JSON preview and 1-click Restore, plus 90-day retention purge controls in `/admin/data` (`RecordHistoryAdminCard`).
- Added tests in `tests/enhancement-4-record-history.test.ts` and gate coverage for `/api/record-versions`.

## Enhancement 5 — Data Quality
- Added `src/lib/data-quality.ts` and `GET / POST /api/data-quality` detecting duplicate assets, clients, and contacts, assets missing invoices or photos, expired or soon-expiring documents/certifications, orphan links, and unreferenced attachments.
- Added safe, reversible one-click fixes (`delete_orphan_links`, `archive_unreferenced_attachments`, `archive_duplicate_assets`, `archive_duplicate_clients`, `archive_duplicate_contacts`) with strict Level 2 masking and `record_versions` snapshotting.
- Mounted `DataQualityPanel` in `/admin/data` and added tests in `tests/enhancement-5-data-quality.test.ts` plus gate coverage for `/api/data-quality`.

## Enhancement 6 — Notifications
- Added migration `0044_notifications_centre.sql` (`in_app_notifications`, `web_push_subscriptions`) and documented optional VAPID env vars in `.env.example`.
- Added `src/lib/notifications-centre.ts` and `/api/notifications` supporting reminder-driven in-app notifications (with sensitive title masking), Mark Read / Mark All Read / Snooze, daily & weekly digest email queueing, timezone-aware quiet hours, optional browser Web Push (`web-push`), and per-module channel rules with Telegram strictly off by default.
- Mounted `NotificationCentreButton` in the global header (`AppLayout`) and `NotificationRulesPanel` in `/admin/email`, wired `digest-daily` and `digest-weekly` cron tasks, and added tests in `tests/enhancement-6-notifications.test.ts` plus gate coverage for `/api/notifications`.

## Enhancement 7 — Offline and Sync (PWA)
- Extended Dexie (`v8`) with `offlineWriteQueue` and `offlineConflicts`, strictly restricted to **non-sensitive** modules (Level 2 sensitive modules are never cached or queued offline).
- Wired `useDbModuleCollection` to queue offline non-sensitive writes, send `X-Expected-Updated-At` headers, and refresh immediately on `pr:record-restored`.
- Added optimistic concurrency detection (`evaluateConflictPolicy`) returning HTTP `409 SYNC_CONFLICT` in `/api/[module]/[[...rest]]` `PATCH`, and mounted `OfflineSyncIndicator` in the header with automatic reconnect flushing and a side-by-side Conflict Resolution modal (Keep Server, Keep Mine, or field-level Merge).
- Wired full queue/conflict wipe into `clearOfflineCacheOnLogout()`, added Web Push handlers to `public/sw.js` while keeping strict post-auth & 401 cache rules, and added tests in `tests/enhancement-7-offline-sync.test.ts`.

## Enhancement 8 — Privacy Controls
- Added migration `0045_privacy_controls.sql` adding `sessions.last_seen_at`, `sessions.device_label`, and `security.idle_lock_minutes` (configurable in **Admin → Security**, default `30` min).
- Added header **Lock Now** control (`POST /api/auth/logout` with `revokeAll: true`) revoking all sessions, purging IndexedDB + Service Worker caches, and returning to `/lock`.
- Added **Blur Sensitive Values** toggle in the header (`html[data-blur-sensitive="true"]`) masking Level 2 module contents and dashboard Net Worth / Spend figures during screen sharing.
- Added Level 1 `/api/auth/sessions` and `SessionsPrivacyModal` listing active sessions with device label, masked subnet, `last_seen_at`, and single/other-session revocation, plus tests in `tests/enhancement-8-privacy-controls.test.ts`.

## Enhancement 9 — Scheduled Backups & Monthly Restore Tests
- Added migration `0046_scheduled_backups_and_restore_test.sql` (`backup_runs`, `backup_restore_tests`) and optional env vars (`BACKUP_ENCRYPTION_PASSPHRASE`, `NEON_API_KEY`, `NEON_PROJECT_ID`).
- Implemented `src/lib/scheduled-backups.ts` with passphrase-encrypted private object storage (`access: 'private'` Vercel Blob or private local store), link-less pass/fail email notifications in `notifications_outbox`, and monthly restore verification against temporary Neon branches / isolated PGlite with per-table count comparison.
- Wired `/api/cron/backup-scheduled`, `/api/cron/backup-restore-test`, `/api/admin/backup` GET/POST schedule & run triggers, `ScheduledBackupPanel` in `/admin/backup`, and tests in `tests/enhancement-9-backups.test.ts`.

## Enhancement 10 — AI Governance
- Added migration `0047_ai_governance.sql` adding `estimated_cost_usd`, `cache_hit`, `input_hash`, and `blocked_reason` to `ai_usage_logs` alongside `ai_response_cache` and governance defaults (`ai.enabled`, `ai.selected_model`, `ai.monthly_limit`, `ai.monthly_token_budget`, `ai.cache_enabled`, `ai.cache_ttl_hours`).
- Implemented `src/lib/ai-governance.ts` and updated `api/_lib/handlers.ts` to enforce daily/monthly hard-stop call and token caps (`429`), global AI disable switch (`403`), Gemini model allowlist selection, USD cost estimation, and SHA-256 caching over redacted inputs.
- Added Level 3 `/api/admin/ai` endpoint (registered in `scripts/verify-gate.mjs`), mounted `AiGovernancePanel` inside **Admin → Settings**, and added automated tests in `tests/enhancement-10-ai-governance.test.ts`.

## Enhancement 11 — Feature Flags
- Added migration `0048_feature_flags.sql` (`feature_flags`) storing `enabled`, `beta`, and `hidden` rollout states per module or custom flag key.
- Added `/api/feature-flags` (`GET` Level 1 read, `POST`/`DELETE` Level 3 admin mutation; registered in `scripts/verify-gate.mjs`) and mounted `FeatureFlagsPanel` inside **Admin → Modules**.
- Wired live feature flags into `AppContext`, `AppLayout` sidebar navigation, `GroupLandingPage`, and `ModuleShell` headers, with automated tests in `tests/enhancement-11-feature-flags.test.ts`.

## Enhancement 12 — Observability
- Instrumented `executeSql()` with `src/lib/observability.ts` tracking rolling DB latency percentiles (`p50`, `p95`, `p99`, `max`) and slow-query SQL fingerprints (>250 ms) surfaced in `/api/health`, `/api/admin/overview`, and `ObservabilityPanel` in **Admin → Overview**.
- Implemented `src/lib/client-error-reporter.ts` and Level 1 CSRF-protected `POST /api/telemetry/client-error` (registered in `scripts/verify-gate.mjs`), sampling and sanitising `window.error`, `unhandledrejection`, and `ErrorBoundary` exceptions into `audit_log` without field values, tested in `tests/enhancement-12-observability.test.ts`.

## Enhancement 13 — Testing & CI
- Added `scripts/check-route-registry.mjs` (`npm run verify:routes`) and wired it into `.github/workflows/ci.yml` to fail CI on unregistered client routes, missing explicit `sensitive` access-level metadata in `REGISTRY`, unguarded `app/api/**/route.ts` endpoints, or API routes missing from `scripts/verify-gate.mjs` (registered `/api/analyze-url`, `/api/check-cert`, `/api/notify`, `/api/portfolio-nav`).
- Added `tests/enhancement-13-route-registry-and-gate.test.ts` validating full-registry unauthenticated gate enforcement across every `REGISTRY`, `TARGET_GROUPS`, `ADMIN_NAV_ITEMS`, `LEGACY_ROUTE_REDIRECTS`, and `MODULE_TABLE_REGISTRY` route.
- Added `tests/e2e/smoke-and-lock.spec.ts` checking `/lock` desktop & mobile rendering, overflow, and touch targets alongside Plan & Learn, Knowledge Base, Network & Security, and Business smoke workflows against Neon preview branches, and updated `tests/e2e/module-groups.spec.ts` to match schema migration `0048_feature_flags.sql`.

## Enhancement 14 — Accessibility & Mobile
- Added reusable `useDialogFocus` hook and `<GlobalDialogFocusManager />` (`src/hooks/useDialogFocus.ts`) delivering keyboard focus trapping and focus restoration across navigation drawers, mobile bottom sheets, privacy/session dialogs, notification drawer, offline conflict dialog, receipt OCR modal, and module sheets.
- Upgraded `src/index.css` light/dark theme tokens to `>= 4.5:1` WCAG AA contrast across all foreground, muted, primary, and destructive pairs, added global `:focus-visible` focus rings, retained `prefers-reduced-motion` safeguards, added arrow-key navigation to `SegmentedTabs`, and enforced `>= 44 px` mobile touch targets across `src/components/ui/primitives.tsx` and header/drawer chrome.
- Added `src/lib/mobile-navigation.ts` powering contextual 5-slot adaptive mobile bottom navigation across Personal and Professional groups plus section-filtered mobile drawer tabs (`Personal | Pro | All`), verified in `tests/enhancement-14-accessibility-mobile.test.ts`.

