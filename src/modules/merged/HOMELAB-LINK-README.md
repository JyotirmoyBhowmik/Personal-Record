# Homelab Link (Merge F)

Links **Homelab Dashboard** (`homelab_nodes`) directly to network-device assets in **Assets & Items** (`asset_items` where `is_device = true`) so every server, router, switch, or NAS is entered once.

- **Single Device Source of Truth:** `AssetNetworkDevicesBanner.tsx` and `HomelabDashboardModule.tsx` read `is_device = true` records from `/api/assets-items` and allow one-click telemetry onboarding or automatic asset creation + `asset_item_id` linking whenever a new Homelab node is added.
- **Deterministic Migration (`0038_merge_homelab_assets_link.sql`):**
  1. Adds `homelab_nodes.asset_item_id` referencing `asset_items(id)`.
  2. Matches existing `homelab_nodes` to `asset_items` by IP (`host(ip_address) = trim(lan_ip)`) or case-insensitive name, setting `is_device = true` on matched assets.
  3. Inserts a new `asset_items` row flagged `is_device = true` for any unmatched Homelab node and links `asset_item_id` idempotently.
- **Telemetry Webhook Preserved:** `/api/ingest/homelab` and per-node SHA-256 `ingest_token_hash` continue working unmodified.
