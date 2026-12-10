# Personal Group 3 — Kitchen & Food

Covers three integrated India-first household modules backed by Postgres (Neon / PGlite) with offline-first Dexie caching, exact Decimal arithmetic, and shared `addToShopping()` integration.

## Modules

### 1. Kitchen Pantry & Stock (`/personal/kitchen`)
- Tracks consumables and kitchen equipment with unit (`kg`, `g`, `L`, `ml`, `pcs`, `pack`, `bottle`, `jar`, `dozen`, `cylinder`), current quantity, minimum threshold, typical purchase quantity, storage location, expiry date, and INR prices.
- **Stock Ledger (`kitchen_stock_logs`)**: every purchase, use, waste, expiry, or manual correction writes a signed ledger entry so `baselineQuantity + sum(logs) === currentQuantity`, with undo support.
- **Status engine**: automatically classifies items into `OK`, `Low`, `Out`, `Expiring`, or `Expired`, surfacing them in the **Needed** tab with one-tap **Add to Shopping**.
- **LPG Cylinder Tracker (`kitchen_lpg_logs`)**: logs 14.2 kg refills (provider, INR cost, date), calculates average cylinder life, and warns before depletion.
- **Indian Starter Pack**: one-tap seeding of everyday staples (atta, basmati rice, toor/moong dal, mustard oil, ghee, spices, dairy, LPG).
- **Post-Trip Restock**: detects completed Shopping trips and offers bulk Pantry restock in one tap.

### 2. Meal Planner & Grocery List (`/personal/meal-planner`)
- Weekly Monday–Sunday grid across **Breakfast**, **Lunch**, and **Dinner** persisted in `meal_plans`.
- **Recipe Library & Favourites (`kitchen_recipes`)**: stores recipes with structured ingredient quantities & units (`g`, `kg`, `ml`, `L`, `pcs`), cuisine, prep time, servings, and `is_favourite` stars, plus one-tap Indian starter recipes.
- **Repeat Last Week**: clones all active meal slots from the preceding Monday week into the current week.
- **Pantry-Subtracted Grocery Generator**: aggregates ingredient requirements across planned meals (with exact `Decimal` unit conversion between `g <-> kg` and `ml <-> L`), subtracts live Pantry stock, separates **Need to Buy** from **Already in Pantry**, and sends only deficits to Shopping via `addToShopping()`.

### 3. Shopping Lists (`/personal/shopping`)
- Multi-list organizer with an always-ready **Quick list**, customizable store-aisle ordering, INR budgets, and built-in Indian templates (*Weekly groceries*, *Monthly essentials*, *Festival shopping*).
- **Learned Catalogue & Price History (`shopping_catalogue`)**: automatically learns usual units, aisles, and INR price history from completed trips (`shopping_trips`).
- **Wishlist (`shopping_items.is_wishlist = true`)**: tracks target vs. current INR prices with one-tap move to any active list.
- **Single Cross-Module Entry Point (`addToShopping()`)**: shared helper used by Pantry, Meal Planner, Wardrobe, Personal Things, and Home Inventory, with duplicate detection and catalogue auto-enrichment.

## Database Schema & API Slugs
- Base migration: `db/migrations/0004_personal_kitchen_food.sql`
- Extension migration: `db/migrations/0016_personal_kitchen_food_ext.sql`
- Tables & API routes (all behind site session authentication):
  - `kitchen_items` → `/api/kitchen`
  - `kitchen_stock_logs` → `/api/kitchen-logs`
  - `kitchen_lpg_logs` → `/api/kitchen-lpg`
  - `kitchen_recipes` → `/api/kitchen-recipes`
  - `meal_plans` → `/api/meal-planner`
  - `shopping_lists` → `/api/shopping-lists`
  - `shopping_items` (regular + wishlist) → `/api/shopping-items`
  - `shopping_catalogue` → `/api/shopping-catalogue`
  - `shopping_trips` → `/api/shopping-trips`

## Daily Outbox Alerts (`src/lib/outbox-worker.ts`)
- **Pantry Expiry**: triggers when any active Pantry item is expired or expires within 7 days.
- **Pantry Low Stock**: summarizes items that are out of stock or at/below their `min_threshold`.
- **LPG Refill Due**: estimates remaining days from historical cylinder intervals (default 45d) and alerts when ≤ 5 days remain.
