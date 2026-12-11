# Kitchen Module (`kitchen`)

**Access Level:** Level 1 (Standard Site Gate — non-sensitive daily module)  
**Canonical Route:** `/personal/kitchen-food/kitchen`  
**Legacy Routes (1-Hop 301):** `/personal/kitchen`, `/personal/kitchen-food/pantry`, `/personal/meal-planner`, `/personal/kitchen-food/meal-planner`, `/personal/shopping`, `/personal/kitchen-food/shopping`  
**Alias Module IDs:** `kitchen`, `shopping`, `meal-planner`

## Data Model & Tables
- **`kitchen_items` & `kitchen_stock_logs`** (`/api/kitchen`, `/api/kitchen-stock-logs`): Pantry staples, stock thresholds, expiry dates, `last_restocked_at`, and needed alerts.
- **`kitchen_recipes` & `meal_plan_slots`** (`/api/kitchen-recipes`, `/api/meal-planner`): Weekly meals and recipes with structured ingredient lines.
- **`shopping_lists`, `shopping_items`, `shopping_trips`, `shopping_catalogue`** (`/api/shopping-*`): Multi-list grocery runner, budget totals, learned catalogue prices, and trip history.
- **`kitchen_lpg_logs`** (`/api/kitchen-lpg`): Cylinder change logs and depletion countdown.

## Cross-Tab Integrations
- **`addToShopping()`** (`src/core/shoppingIntegration.ts`): Used by Pantry low-stock, Meal Planner, Wardrobe, and Wishlist modules to queue items directly into Postgres `shopping_items` with duplicate merging.
- **Meal Plan → Shopping:** Clicking **"Generate grocery list"** aggregates weekly recipe ingredients, subtracts current Pantry stock, and sends only the remaining deficit to Shopping.
- **Shopping → Pantry:** Completing a shopping list immediately offers **"Restock Pantry"** (`restockPantryFromShoppingItems`) directly in the Shopping view (plus pending restock prompts in Pantry).
