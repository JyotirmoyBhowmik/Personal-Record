# Personal Things Module

Offline-first personal belongings tracker in `src/modules/personal-things/` (route `/personal/personal-things`, group `home-and-things`).

## Data Tables (Dexie v6)
- `personalThings`: owned and borrowed personal belongings, locations, warranty dates, recurring maintenance tasks/logs, and optional AES-256-GCM encrypted serial numbers.
- `personalThingLends`: lent-out and borrowed item history with expected return dates and overdue tracking.
- `personalThingChecklists`: named carry checklists (Office bag, Travel bag, Gym bag, trip copies) linking catalog items and free-text lines.
- `personalThingWishlist`: planned purchases with one-tap handoff to the Shopping module via `addToShopping()`.
- `personalThingAttachments`: local IndexedDB Blob store for compressed photos (`<=1024px`) and PDF/image invoices.

## Key Capabilities
- **"Where is it?" instant lookup**: displays `currentLocation` first in large contrast text, plus active lend/borrow status.
- **Encrypted serial numbers**: reuses PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM from `notes-vault/crypto.ts`; plaintext is never stored, indexed, or exported in CSV/ICS.
- **Warranty tracker & `.ics` calendar export**: highlights warranties expiring within 60 days, tracks invoice presence, and exports RFC 5545 `.ics` events with 30-day and 7-day alarms.
- **Insurance-ready exports**: INR value summary by category, missing photo/invoice audit, CSV export, printable photo catalog (`window.print()`), and JSON / ZIP (with attachments) backup & restore.
