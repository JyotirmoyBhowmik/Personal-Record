# Wardrobe Module

- **Route:** `/personal/wardrobe`
- **Group:** `home-and-things` (`Home and Things`)
- **Schema Version:** `1` (`WARDROBE_SCHEMA_VERSION`)
- **Storage:** Dedicated Dexie tables (`wardrobeItems`, `wardrobeOutfits`, `wardrobeWearLogs`, `wardrobeWishlist`, `wardrobePhotos`) in IndexedDB (`version(4)`).

## Key Workflows
- **Photo-First Gallery & Quick Add:** Local image compression to max 1024 px stored as `Blob` in `db.wardrobePhotos`, lazy-loaded via `IntersectionObserver` and revoked `ObjectURL`s to keep memory low. Filter by category, colour, season, occasion, status, and storage location; sort by recent, least worn, most worn, or price.
- **Wear Tracking & Laundry Flow:** One-tap `Wore Today` per item or per outfit updates `wearCount`, `lastWornAt`, and appends `WearLog` entries. Bulk select mode and laundry banner support marking items `In laundry` and bringing them `Back from laundry` in bulk with Undo toasts.
- **Outfit Builder:** Pick pieces by category, preview them together, and receive automatic availability warnings if any piece is in laundry, needs repair, or stored.
- **Rule-Based Packing Helper:** Suggests an editable packing checklist from your wardrobe by trip length, weather (`hot`/`mild`/`cold`/`rainy`), and occasions, then saves directly as a checklist in **Notes Vault**.
- **Insights & Declutter:** Cost-per-wear calculations, unworn 90+ days list, Recharts spend-per-category, spend-per-year, and colour distribution charts, plus 12-month declutter suggestions with non-destructive `Donate` and `Discard` records.
- **Wishlist & Care Reminders:** Push wardrobe wishlist items directly into Shopping via `addToShopping()`. Dry-clean, repair, laundry, scheduled care dates, and Indian seasonal rotation reminders surface in the Home **Needs Attention** card.
- **Export / Import:** Versioned JSON export/import and full `.zip` archive export/import storing each photo as a separate file under `photos/`.

## Unit Tests
See `tests/wardrobe.test.ts` for cost-per-wear, unworn/declutter rules, laundry flow, outfit validation, image compression, packing helper -> Notes Vault, wishlist -> Shopping, and JSON/ZIP export/import including photo Blobs.
