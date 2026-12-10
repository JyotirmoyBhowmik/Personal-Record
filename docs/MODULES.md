# Personal-Record 32-Module Inventory & Data Matrix

All **32 modules** (17 Personal + 15 Professional) are code-split via `React.lazy()`, backed by versioned PostgreSQL migrations (`0001_foundation.sql` through `0020_professional_business_ext.sql`), validated with Zod schemas, integrated with unified search (`Ctrl+K` / `⌘K`), surfaced on the Home dashboard ("Needs attention" & summary metrics), wired into the transactional notification outbox (`notification_outbox`), and equipped with JSON/CSV export and import.

---

## 1. Personal Workspace (17 Modules across 6 Groups)

| # | Group | Module Name | Slug | Postgres Table(s) | Engine / Key Capabilities |
| :- | :--- | :--- | :--- | :--- | :--- |
| 1 | **MONEY** | Tax & TDS Helper | `tax-tds` | `tax_profiles` | `taxEngine.ts` (`Decimal.js`): Old vs New regime from Admin reference tables, surcharge, 4% cess, 87A rebate, HRA exemption, Form 16/26AS checklist |
| 2 | **MONEY** | FD & SIP Ladder Planner | `fd-sip-ladder` | `fd_records`, `rd_records`, `sip_records`, `sip_nav_history` | `ladderEngine.ts`: Maturity calculations, ladder-gap detector (months with zero maturity), 30d/7d outbox reminders, XIRR from manual NAVs |
| 3 | **MONEY** | Mutual Fund & Portfolio Tracker | `mf-portfolio` | `portfolio_holdings`, `portfolio_targets` | `portfolioEngine.ts`: Allocation drift alerts, XIRR & absolute return, rebalancing suggestions, AMFI daily NAV sync with manual fallback |
| 4 | **MONEY** | Credit Card Rewards & Bill Optimizer | `credit-cards` | `credit_cards`, `card_reward_rules`, `card_reward_ledger` | `creditCardEngine.ts`: Last-4 digits only (PCI-safe), best-card-for-spend selector, fee-waiver progress, due-date reminders |
| 5 | **MONEY** | Bills, Subscriptions & Utilities Hub | `bills` | `subscriptions`, `utility_Duplicate/meter_readings` | `billsEngine.ts`: Duplicate & low-use cancel suggestions, 25% utility usage spike detector vs 6-month average, SMS/email paste parser, combined dues calendar |
| 6 | **MONEY** | Expense Splitter | `expense-splitter` | `split_groups`, `split_members`, `split_expenses`, `split_settlements` | `expenseSplitterEngine.ts`: Equal/exact/percent/shares splits, multi-currency manual rate, greedy minimal settlements, `upi://pay` link generator |
| 7 | **HOME** | Home Maintenance Log | `home-maintenance` | `maintenance_tasks`, `maintenance_logs`, `maintenance_vendors` | `homeMaintenanceEngine.ts`: Indian home templates (water-tank, AC, RO, geyser, chimney, pest control), vendor directory, completion cost history |
| 8 | **HOME** | Rooms & Items (Home Inventory) | `rooms-items` | `home_rooms`, `home_items` | `homeInventoryEngine.ts`: Study Room IT/network gear templates (CPU/RAM/LAN IP/VLAN/firmware), Vault-linked credentials (no plaintext passwords), walk-through checklist |
| 9 | **KITCHEN & FOOD** | Pantry & LPG Tracker | `pantry` | `pantry_items`, `stock_ledger`, `lpg_cylinders` | `stockLedgerEngine.ts` + `pantryEngine.ts`: OK/Low/Out/Expiring status, Indian starter pack, LPG cylinder lifecycle & cost/day, 1-tap `addToShopping()` |
| 10 | **KITCHEN & FOOD** | Meal Planner & Grocery List | `meal-planner` | `meal_plans`, `meal_recipes` | `mealPlannerEngine.ts`: Weekly B/L/D grid, repeat last week, grocery generator that subtracts current Pantry stock and sends net delta to `addToShopping()` |
| 11 | **KITCHEN & FOOD** | Shopping Lists | `shopping-lists` | `shopping_lists`, `shopping_items`, `shopping_catalogue` | `shoppingEngine.ts`: Single `addToShopping()` entry point, aisle-ordered categories, auto-learned catalogue & price history, 1-tap restock Pantry on completion |
| 12 | **WARDROBE & THINGS** | Wardrobe & Outfit Builder | `wardrobe` | `wardrobe_items`, `wardrobe_wear_logs`, `wardrobe_outfits` | `wardrobeEngine.ts`: Cost-per-wear, laundry batch flow, rule-based trip packing helper, 12-month unworn declutter detector |
| 13 | **WARDROBE & THINGS** | Personal Things & Lending | `personal-things` | `personal_things`, `thing_loans`, `carry_checklists` | `personalThingsEngine.ts`: Lend/borrow tracker with overdue flags, carry checklists, "Where is it?" locator, maintenance & warranty alerts |
| 14 | **VAULT** | Documents Vault | `documents` | `vault_documents`, `vault_meta` | Browser AES-256-GCM encryption (`crypto.ts`), 5-minute idle auto-lock, 90/30/7-day expiry reminders, travel & visa document packs |
| 15 | **VAULT** | Secure Notes & Numbers Vault | `notes-vault` | `vault_notes` | Word/Number/List/Sentence/Mixed auto-detector, browser AES-256-GCM for sensitive entries, masked reveal + 30s clipboard auto-clear, Leitner flashcards |
| 16 | **LEARN & AI** | Language Companion (Hindi & Bengali) | `language-companion` | `language_phrases`, `language_practice_sessions` | `flashcardEngine.ts` + server `/api/ai/language-practice`: Leitner boxes 1–5, transliteration toggle, correction mode with grammar explanation |
| 17 | **LEARN & AI** | Smart Inbox Triage | `inbox-triage` | `writing_samples`, `triage_saved_sessions` | `inboxTriageEngine.ts` + server `/api/ai/inbox-triage`: Client-side PII redaction (`[REDACTED_EMAIL]`, `[REDACTED_PHONE]`), ephemeral by default unless explicitly saved |

---

## 2. Professional Workspace (15 Modules across 4 Groups)

| # | Group | Module Name | Slug | Postgres Table(s) | Engine / Key Capabilities |
| :- | :--- | :--- | :--- | :--- | :--- |
| 18 | **WRITING & KNOWLEDGE** | Tech Blog & Runbook CMS | `tech-blog-cms` | `cms_posts`, `cms_post_versions` | `writingKnowledgeEngine.ts`: Markdown + frontmatter, live preview, version history & diff, broken-link check, reading time, static Markdown/HTML zip export |
| 19 | **WRITING & KNOWLEDGE** | TIL & Command Snippets | `til-snippets` | `command_snippets` | Variable placeholders (`{{host}}`, `{{namespace}}`) with live fill-in form before copy, danger banner on destructive commands (`rm -rf`, `DROP`, `kubectl delete`) |
| 20 | **WRITING & KNOWLEDGE** | Bookmark & Read-Later Vault | `bookmark-vault` | `bookmarks` | SSRF-hardened URL fetch (`assertPublicHostname`), reading queue, highlights & quotes, dead-link flagger, Netscape HTML bookmark import/export |
| 21 | **WRITING & KNOWLEDGE** | Reading & Course Tracker | `reading-tracker` | `learning_items` | Progress percentage, structured chapter notes, key takeaways, certificate link, 1-tap send takeaways to Leitner flashcards |
| 22 | **INFRA & OPS** | Homelab & Device Monitor | `homelab-monitor` | `homelab_hosts`, `homelab_services`, `homelab_checks`, `homelab_ingest_tokens` | `infraOpsEngine.ts`: Server TCP/HTTP probes for public targets, authenticated `/api/ingest/homelab` push endpoint for private LAN agents, 2-consecutive-failure outbox alert |
| 23 | **INFRA & OPS** | Domain, DNS & SSL Tracker | `domain-ssl-tracker` | `tracked_domains` | Server TLS certificate inspector + RDAP/manual expiry fallback, DNS snapshot diffing, 60/30/14/7/3/1-day expiry escalation |
| 24 | **INFRA & OPS** | Cloud Cost & Quota Watch | `cloud-cost-watch` | `cloud_accounts`, `cloud_cost_entries` | AWS/GCP/Azure/Cloudflare/Vercel/Neon/Backblaze budget tracking, 80% & 100% threshold alerts, unused resource checklist |
| 25 | **INFRA & OPS** | Incident Log & Postmortem Builder | `incident-log` | `incidents`, `incident_action_items` | Severity (SEV1–SEV4), timeline entries, 5-Whys root cause, blameless postmortem Markdown export, overdue action item reminders |
| 26 | **CAREER & PORTFOLIO** | CV & Portfolio Manager | `cv-portfolio` | `cv_profiles`, `cv_roles`, `cv_projects`, `cv_variants` | `careerPortfolioEngine.ts`: Master CV, role-tailored variants (Infra/Security/Leadership/Full-Stack), keyword match against pasted JD, print-to-PDF layout |
| 27 | **CAREER & PORTFOLIO** | Cert & CPE Renewal Tracker | `cert-cpe-tracker` | `certifications`, `cpe_logs` | Annual & multi-year CPE quota tracking, deficit rate calculation (hrs/month needed), 90/60/30-day renewal reminders |
| 28 | **CAREER & PORTFOLIO** | Speaking, Workshops & CFP Tracker | `speaking-cfp` | `cfp_submissions`, `talk_abstracts` | Talk abstract library, CFP deadline reminders (14d/7d/2d), event logistics & feedback summary |
| 29 | **CAREER & PORTFOLIO** | Consulting & Freelance Time Sheet | `consulting-timesheet` | `consulting_clients`, `time_entries` | `Decimal.js` billable hours & INR value, live timer + manual entry, 1-click handoff of unbilled entries into GST Invoice & Quotation |
| 30 | **BUSINESS** | GST Invoice & Quotation | `gst-invoice` | `gst_business_profile`, `gst_clients`, `gst_invoices` | `gstInvoiceEngine.ts` (`Decimal.js`): 15-char GSTIN checksum validator, SAC/HSN rates from Admin reference tables, intra-state CGST+SGST vs inter-state IGST, Indian words amount, print-to-PDF |
| 31 | **BUSINESS** | Appointment Booking | `appointment-booking` | `booking_event_types`, `appointments` | `appointmentBookingEngine.ts`: IST slot generator, public `/book/[slug]` endpoint, Postgres `trg_appointments_prevent_overlap` (`23P01`) double-booking trigger, RFC 5545 `.ics` invite |
| 32 | **BUSINESS** | Inventory & Stock Tracker | `inventory-tracker` | `business_skus`, `stock_ledger` | `inventoryTrackerEngine.ts` + `stockLedgerEngine.ts`: Shares append-only ledger with `scope='business'`, moving-average unit cost, reorder-point alerts, low-stock CSV PO export |
