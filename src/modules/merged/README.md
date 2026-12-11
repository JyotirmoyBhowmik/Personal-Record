# Consolidated Workspaces (`src/modules/merged`)

Merged domain workspaces built per [docs/MERGE-RULES.md](file:///C:/Users/Administrator/antigravity/personal.jyotirmoyb.com/docs/MERGE-RULES.md) and [docs/RESTRUCTURE-2.md](file:///C:/Users/Administrator/antigravity/personal.jyotirmoyb.com/docs/RESTRUCTURE-2.md):

| Canonical ID | Merged Workspace | Access Level | Postgres Tables |
| :--- | :--- | :--- | :--- |
| `investments` | `InvestmentsWorkspace` | Level 2 | `investment_accounts`, `investment_goals` |
| `assets-items` | `AssetsItemsWorkspace` | Level 2 | `home_rooms`, `asset_items`, `asset_maintenance_tasks`, `asset_lends`, `asset_carry_checklists` |
| `kitchen` | `KitchenWorkspace` | Level 1 | `kitchen_items`, `kitchen_recipes`, `kitchen_stock_logs`, `kitchen_lpg_logs`, `meal_plans`, `shopping_*` |
| `vault` | `VaultWorkspace` | Level 2 | `vault_documents`, `vault_notes`, `vault_contacts` (+ stateless CSPRNG generator) |
| `learn` | `LearnWorkspace` | Level 1 | `language_flashcards`, `cert_prep_tracks`, `cert_prep_flashcards`, `learn_custom_decks`, `learn_custom_cards` |
| `config-analyzer` | `ConfigAnalyzerWorkspace` | Level 2 | `config_analysis_reports` |
| `security-toolbox` | `SecurityToolboxWorkspace` | Level 2 | `phishing_inspections`, `secret_scan_audits` (+ CIDR & JWT utilities) |
| `operations` | `OperationsWorkspace` | Level 2 | `sre_runbooks`, `network_changes`, `dr_services` |
| `ai-assistant` | `AiAssistantWorkspace` | Level 1 | `inbox_triage_items`, `inbox_writing_samples`, `meeting_records`, `meeting_action_items`, `ai_assistant_runs` |
| `iac-drift-cost` | `IacFinopsWorkspace` | Level 1 | `iac_resources`, `finops_budgets` |
