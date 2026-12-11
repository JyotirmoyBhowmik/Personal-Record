# New Professional Modules (`src/modules/professional-new`)

Postgres-authoritative modules introduced under Professional (Migration `0027_new_professional_modules.sql`):

| Module ID | Route | Level | Primary Tables |
| :--- | :--- | :--- | :--- |
| `ipam-vlan` | `/professional/network-security/ipam-vlan` | Level 2 | `ipam_vlans`, `ipam_subnets`, `ipam_allocations` |
| `risk-compliance` | `/professional/network-security/risk-compliance` | Level 2 | `risk_register_items`, `compliance_controls` |
| `knowledge-base` | `/professional/productivity-knowledge/knowledge-base` | Level 1 | `kb_articles` (PostgreSQL `tsvector` GIN full-text index) |
| `certifications-cpe` | `/professional/productivity-knowledge/certifications-cpe` | Level 1 | `cert_cpe_entries` |
| `work-journal` | `/professional/productivity-knowledge/work-journal` | Level 1 | `work_journal_entries` |
| `clients-projects` | `/professional/business/clients-projects` | Level 1 | `business_clients`, `business_projects` |
| `business-expenses` | `/professional/business/business-expenses` | Level 2 | `business_expenses` |
