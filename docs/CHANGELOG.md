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

