# Professional · Network & Security Modules

All six Network & Security modules follow a **browser-first privacy model**: sensitive configs, firewall rulesets, device logs, and secret scans are parsed directly in your browser so raw security artifacts do not leave your machine unless you explicitly choose to persist or run an optional redacted AI summary.

## Modules Covered

1. **Firewall Rule Reviewer** (`/professional/network-security/firewall-reviewer` · slug `firewall-reviewer`)
   - **Database table:** `firewall_reviews` (`db/migrations/0008_professional_network_security.sql` + `0012_professional_network_security_ext.sql`)
   - **In-browser parsers:** Palo Alto XML, Palo Alto `set`-format CLI, Palo Alto CSV, FortiGate CLI config, Azure NSG JSON, and AWS Security Group JSON (`src/lib/engines/firewallParser.ts`).
   - **Checks:** Any-Any allow rules, `0.0.0.0/0` inbound exposure, 16 risky administrative/database ports (22, 23, 445, 1433, 3306, 3389, 5432, 6379, 9200, 27017, etc.), overly broad CIDRs (`< /16`), order-aware shadowed & redundant rules (with real IPv4 CIDR containment math), partial overlaps, unused zero-hit rules, disabled/stale rules, missing logging, missing descriptions, and insecure protocols.
   - **Privacy & Export:** Severity score (`0–100`), plain-language explanations + suggested fixes, Markdown/CSV/PDF/JSON export, and Postgres-backed review history that **excludes raw config text unless you opt in**.

2. **Certificate & Domain Tracker** (`/professional/network-security/cert-domain-tracker` · slug `cert-domain-tracker`)
   - **Database table:** `tracked_certificates`
   - **Server-side inspection:** `POST /api/check-cert` (`api/_lib/handlers.ts`) supports `host:port` (1–65535) and performs a live Node TLS handshake pinned to the verified public IP, reading issuer, subject CN, SANs, validity dates, protocol, cipher, and certificate chain; RDAP registration/expiry/registrar lookup; and DNS snapshot (`A`, `AAAA`, `MX`, `NS`, `TXT`, `SPF`, `DMARC`, `CAA`) with automatic record diffing.
   - **SSRF & Abuse Controls:** Blocks private/RFC1918, loopback, link-local, CGNAT, cloud metadata (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`), IPv6 ULA, and numeric/hex IPv4 tricks before opening any socket; enforces per-asset rate limiting.
   - **Scheduled Cron & Alerts:** `GET/POST /api/cron/cert-check` refreshes assets and records history; `src/lib/outbox-worker.ts` queues expiry alerts (30d/14d/7d/1d for TLS, 60d/30d/14d for domains, plus DNS change notifications).

3. **Network Change Planner** (`/professional/network-security/network-change-planner` · slug `network-change-planner`)
   - **Database table:** `network_changes`
   - **Templates & Workflow:** One-click CAB templates for **Firewall Rule Addition**, **VLAN Change**, and **Router / Switch Firmware Upgrade** (`src/lib/engines/networkChangeEngine.ts`), with lifecycle statuses (`draft` -> `cab_review` -> `approved` -> `in_progress` -> `completed` / `rolled_back` / `cancelled`).
   - **Execution & Artifacts:** 4-phase checklists (`Pre-Check`, `Execution`, `Post-Check`, `Rollback`) with auto-captured UTC completion timestamps and inline evidence notes, RFC 5545 `.ics` maintenance window calendar export, Markdown + Print/PDF reports, stakeholder comms drafts (Advance Notice, Starting, Completed, Rolled Back), 24h outbox reminders, and JSON/CSV round-trip import/export.

4. **Phishing & Link Checker** (`/professional/network-security/phishing-checker` · slug `phishing-checker`)
   - **Database table:** `phishing_inspections`
   - **URL & Redirect Safety:** Instant in-browser static checks (punycode `xn--`, Cyrillic/Greek homographs, brand lookalikes, `@` userinfo tricks, raw IP hosts, URL shorteners, deep subdomains, high-abuse TLDs) combined with server-side `POST /api/analyze-url` which performs **HEAD-only** requests pinned to verified public IPs (max 5 hops, never downloads response bodies or attachments), RDAP domain age, TLS cert age, and HSTS checks. Optional VirusTotal v3 lookup stays **OFF by default** unless `security.virustotal_api_key` is set in Admin and explicitly enabled per check.
   - **Email Header Triage:** 100% in-browser RFC 5322 header unfolding, `Authentication-Results` SPF/DKIM/DMARC parsing, `From` vs `Reply-To`/`Return-Path` mismatch checks, `Received` chain timestamp/dynamic-HELO anomaly detection, and embedded link extraction.

5. **Secrets & Credential Scanner** (`/professional/network-security/secrets-scanner` · slug `secrets-scanner`)
   - **100% Client-Side Only:** Zero network uploads; nothing is stored on the server.
   - **Capabilities:** Scans pasted text, single/multiple local files, or `.zip` archives (`jszip`, automatically skipping binaries and files > 1 MB) for AWS, GCP, Azure, GitHub, Slack, Stripe, JWT, PEM private keys, DB URLs with credentials, and high-entropy assignments (`src/lib/engines/secretsScanner.ts`).
   - **Suppressions & CI Hooks:** False-positive suppression list stores **non-reversible hashes only** in `localStorage` (`pr_secrets_suppressions_v1`). Generates downloadable `.git/hooks/pre-commit` scripts and `.github/workflows/secrets-scan.yml` workflows plus per-secret remediation steps (`git filter-repo`).

6. **Config & Log Analyzer** (`/professional/network-security/config-log-analyzer` · slug `config-log-analyzer`)
   - **Database table:** `log_analyses` (saves summarized stats & root-cause notes only; raw logs stay local).
   - **In-Browser Engine (`src/lib/engines/configLogEngine.ts`):** Auto-detects Cisco IOS, FortiGate, nginx, Apache, Syslog, and application stack traces; normalizes and clusters errors; builds timeline buckets with spike detection; performs LCS config diff ignoring comments and volatile timestamps; and lints configs for Telnet, weak SNMP (`public`/`private`), HTTP management, cleartext/Type-7 passwords, SSHv1, and missing syslog/NTP.
   - **Optional AI Root Cause:** Calls `/api/ai` (`log_analyzer`) with **sensitive-value redaction ON by default** (masks IPv4/IPv6, emails, internal hostnames, and tokens before sending).

## API Routes & Verification
- CRUD: `/api/[module]/[[...rest]]` (`firewall-reviewer`, `cert-domain-tracker`, `network-change-planner`, `phishing-checker`, `config-log-analyzer`)
- Specialized Routes: `POST /api/check-cert`, `POST /api/analyze-url`, `POST /api/ai`, `GET/POST /api/cron/cert-check`
- Automated Tests: `tests/professional-network-security.test.ts`
