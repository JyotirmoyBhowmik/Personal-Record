# New Personal Modules (`src/modules/personal-new`)

Postgres-authoritative modules introduced under Personal (Migration `0026_new_personal_modules.sql`):

| Module ID | Route | Level | Primary Tables |
| :--- | :--- | :--- | :--- |
| `insurance` | `/personal/money/insurance` | Level 2 | `insurance_policies`, `insurance_claims` |
| `loans-lending` | `/personal/money/loans-lending` | Level 2 | `loan_accounts`, `loan_repayments` |
| `net-worth` | `/personal/money/net-worth` | Level 2 | `net_worth_manual_accounts`, `net_worth_snapshots` (aggregates `investments` & `loans-lending`) |
| `income-payslips` | `/personal/money/income-payslips` | Level 2 | `income_records`, `payslip_entries` |
| `vehicles` | `/personal/home-things/vehicles` | Level 2 | `vehicles`, `vehicle_service_logs`, `vehicle_fuel_logs` |
| `health` | `/personal/vault-health/health` | Level 2 | `health_profiles`, `health_vitals_logs`, `health_prescriptions`, `health_checkups` |
| `calendar-reminders` | `/personal/plan-learn/calendar-reminders` | Level 1 | `calendar_events`, `recurring_reminders` |
| `travel` | `/personal/plan-learn/travel` | Level 2 | `travel_trips`, `travel_itinerary_items`, `travel_packing_items` |
| `people-occasions` | `/personal/plan-learn/people-occasions` | Level 1 | `people_directory`, `occasion_reminders` |
