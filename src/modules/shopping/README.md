# Shopping Module (`src/modules/shopping/`)

- **Route:** `/personal/shopping`
- **Registry Group:** Daily (`daily`)
- **Icon:** `ShoppingCart`
- **Schema Version:** `1` (`SHOPPING_SCHEMA_VERSION`)
- **Offline:** 100% local-first in browser IndexedDB (Dexie v3); zero remote sync.

## Storage Tables (`src/lib/db.ts`, Version 3)
- `shoppingLists` — `id, status, updatedAt, archived`
- `shoppingItems` — `id, listId, category, priority, checked, source, updatedAt, archived`
- `shoppingCatalogue` — `id, nameKey, category, timesBought, updatedAt`
- `shoppingTrips` — `id, listId, completedAt`
- `shoppingWishlist` — `id, category, updatedAt, archived`
- `db.settings['shoppingCategories']` & `db.settings['shoppingAisleOrder']`

## Key Workflows
1. **Multiple Lists + Always-Ready Quick List:** Pinning `"Quick list"` first so everyday items and cross-module additions always have an active target. Create custom lists with optional store, planned date, INR budget, and colour, or start from templates (`Weekly groceries`, `Monthly essentials`, `Festival shopping`) or repeat the last completed trip.
2. **Fast Add, Catalogue Auto-Complete & Duplicate Detection:** Adding an item suggests learned entries from `shoppingCatalogue` (auto-filling usual unit, category, and last INR price) and warns when an identical item already exists on the list with a one-tap **Increase Qty** option.
3. **Touch-First Shopping UI:** `>=44px` hitboxes, swipe right/left on touch devices to check/uncheck items, inline quantity stepper, collapsed **"In cart"** drawer for bought items, and a sticky total bar tracking Estimated Total, Actual Total, Remaining Budget, and an explicit over-budget warning.
4. **Complete a Trip:** Mark all as bought or review item by item, record actual unit prices (INR), automatically learn/update prices and counts in `shoppingCatalogue`, and save a permanent trip record in `shoppingTrips`.
5. **History & Insights:** Monthly spend chart, category spend chart, most-bought items leaderboard, and per-item unit price change history (Recharts).
6. **Wishlist:** Track non-urgent items with target INR price, manual current price updates, validated `http(s)` links, and one-tap **Move to List**.
7. **Cross-Module Integration (`src/core/shoppingIntegration.ts`):** Exposes `addToShopping(item)` called by Kitchen (`kitchen-low-stock`), Wardrobe (`wardrobe-wishlist`), Home (`home-wishlist`), and Meal Planner.
8. **Share, Print & Import/Export:** Clean emoji-free WhatsApp-ready text share, print view (`@media print`), versioned JSON export/import, and CSV export/import.

## Test Coverage (`tests/shopping.test.ts`)
- Running totals, actual totals, and INR budget warning logic
- Duplicate detection (case/whitespace normalized)
- Category & custom store aisle ordering
- Catalogue learning & price history tracking
- End-to-end list completion updating Catalogue and storing Trip history
- Shared `addToShopping()` integration helper (for `kitchen-low-stock`, `wardrobe-wishlist`, `home-wishlist`, duplicate merging, and wishlist routing)
- Versioned JSON & CSV export/import round trips
- Clean emoji-free WhatsApp share formatter
