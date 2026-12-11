# Assets & Items Module (`assets-items`)

**Access Level:** Level 2 (`sensitive = true` — 5-minute idle lock)  
**Canonical Route:** `/personal/home-things/assets-items`  
**Legacy Routes (1-Hop 301):** `/personal/home-inventory`, `/personal/home/rooms-items`, `/personal/home-maintenance`, `/personal/home/maintenance`, `/personal/personal-things`, `/personal/wardrobe-things/personal-things`  
**Alias Module IDs:** `home-inventory`, `home-maintenance`, `personal-things`

## Data Model & Tables
- **`asset_items`** (`/api/assets-items`): Unified inventory model spanning room assets (`room_id`, `zone`) and carried personal belongings (`current_location`, `carry_item`), plus encrypted serial numbers (`serial_encrypted`, `serial_iv`, `serial_salt` via client-side AES-256-GCM), invoice & photo attachments (`attachment_id`, `photo_attachment_ids`), warranty expiry, lending status, and Network/IT hardware metadata (`is_device`, `lan_ip`, `vlan`, `firmware`, `port_map`).
- **`asset_maintenance_tasks`** (`/api/asset-maintenance`): Service & AMC schedules strictly linked to `item_id` (`asset_items.id`).
- **`asset_lends`** (`/api/asset-lends`): Lent-out and borrowed tracking with overdue reminders.
- **`asset_carry_checklists`** (`/api/asset-carry-checklists`): Reusable carry lists.
- **One-release read-only legacy tables:** `home_items`, `personal_things`, `personal_thing_wishlist`, `home_maintenance_tasks`, `personal_thing_lends`, `personal_thing_checklists` (frozen via `enforce_legacy_table_readonly()` after backfill in migrations `0024` and `0029`).

## Cross-Module & Alerts
- **Homelab & IPAM Integration:** [AssetNetworkDevicesBanner.tsx](file:///c:/Users/Administrator/antigravity/personal.jyotirmoyb.com/src/modules/shared/AssetNetworkDevicesBanner.tsx) exposes `is_device = true` assets (`lan_ip`, `vlan`, `firmware`, `port_map`) directly inside Homelab Dashboard and IPAM & VLAN Planner.
- **Needs Attention Hooks:** Surfaces asset warranties expiring within **60 days**, overdue/due maintenance schedules, and overdue lends.
