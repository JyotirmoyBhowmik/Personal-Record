# Config Analyzer (Merge A)

Unifies **Firewall Reviewer** and **Config & Log Analyzer** into one browser-side analysis workspace (`config-analyzer`) with three tabs: **Firewall Rules**, **Config Lint & Diff**, and **Logs**.

- **Shared Parser Layer & Normalized Model (`src/modules/merged/configAnalyzerEngine.ts`):** Wraps all five vendor parsers (**Palo Alto** XML/set/CSV, **FortiGate** CLI, **Azure NSG** JSON, **AWS SG** JSON, **Cisco IOS** ACL/config/logs) plus noise-free config diffing and log clustering into a single `NormalizedConfigFinding` shape with deterministic fingerprints.
- **Privacy-First Saved Reviews:** "Save review" persists normalized findings and metrics to `config_analysis_reports` without storing raw configs unless the user explicitly checks **"Include raw config"**.
- **Saved Review Comparison:** Compare any two saved reviews side by side to inspect **New**, **Fixed**, and **Unchanged** findings.
- **100% In-Browser Parsing:** Raw firewall policies, device configs, and log streams are parsed and linted locally in the browser.
- **Migration (`0033_merge_config_analyzer_unified.sql`):** Extends `config_analysis_reports` (`include_raw_config`, `normalized_findings`, `review_hash`), idempotently backfills any unmigrated `firewall_reviews` / `log_analyses` rows, and enforces a 1-release read-only freeze on the legacy tables.
- **Redirects & Aliases:** `/professional/network-security/firewall-reviewer` -> `/professional/network-security/config-analyzer?tab=firewall`, `/professional/network-security/config-log-analyzer` -> `/professional/network-security/config-analyzer?tab=logs`; API aliases `firewall-reviewer` and `config-log-analyzer` resolve directly to `config_analysis_reports`.
