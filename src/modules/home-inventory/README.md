# Home Inventory Module

Room-by-room household asset and Study Room IT/network inventory stored locally in IndexedDB (Dexie v7), fully offline-capable.

## Capabilities
- **Default Rooms & Zones**: Seeds 7 rooms on first run (Bedroom, Study Room, Drawing Room, Kitchen linked directly to `/personal/kitchen`, Bathroom, Balcony, Storage) plus custom rooms and sub-room Zones.
- **Room-Specific Templates**:
  - **Bedroom**: Mattress size & replace-by reminder, bedding wash tracking, and live Wardrobe almirah/shelf location links.
  - **Study Room (IT & Network)**: 19 device types (Computers, Network gear, Power/UPS), computer hardware specs, network LAN IP / MAC / VLAN / port mapping, auto-generated Dagre SVG topology diagram, UPS & power strip wattage load calculator, and AES-256-GCM encrypted secure notes (never plaintext) or Notes Vault links.
  - **Drawing Room**: TV/media specs, inputs, remotes, and streaming boxes.
- **Maintenance & Warranties**: Recurring per-item maintenance schedules with Study IT defaults (90d firmware, 180d UPS battery, 180d dust clean, 30d backup test), 60-day warranty alerts, room move history, and persisted per-room checklist audit mode.
- **Reports, Shopping & Backups**: INR insurance valuation by room/category, full CSV export, printable per-room and insurance photo sheets, room wishlist with one-tap `Add to Shopping`, and versioned JSON + ZIP (with compressed photos and PDF invoices) import/export.

## IndexedDB Tables (Dexie v7)
- `homeRooms`, `homeItems`, `homeMaintenanceTasks`, `homeMoveLogs`, `homeWishlists`, `homeAttachments`
