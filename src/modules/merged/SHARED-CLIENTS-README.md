# Shared Clients Directory (Merge E)

Consolidates client and supplier records from **GST Invoice**, **Appointment Booking**, and **Inventory Tracker (Suppliers)** into the single canonical `business_clients` directory (`clients-projects`).

- **Single Shared Directory (`SharedClientsWorkspace.tsx` + `SharedClientPicker.tsx`):** Clients and suppliers are created once with `client_role` (`client`, `supplier`, or `both`) and picked directly inside GST Invoice, Appointment Booking, and Inventory Tracker.
- **Deterministic Deduplication (`0037_merge_shared_clients_unified.sql`):** Backfills existing buyers from `gst_invoices`, clients from `appointments`, and suppliers from `inventory_skus`, merging exact matches on normalized **GSTIN**, **email**, or **phone** (last 10 digits) and linking each record via `client_id`.
- **Merge Review Screen:** Ambiguous duplicates (e.g. identical normalized names with missing or differing contact details) are queued in `client_merge_candidates` and surfaced in the **Merge Review** tab so the user can approve a merge (preserving all fields & archiving the duplicate) or dismiss the suggestion.
- **Redirects & Aliases:** `/professional/business/clients` and `/professional/business/shared-clients` redirect in 1 hop to `/professional/business/clients-projects`; API aliases `shared-clients` and `suppliers` resolve to `business_clients`.
