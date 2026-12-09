# Kitchen Module (`src/modules/kitchen/`)

Offline-first kitchen inventory, consumables, utensils/appliances, expiry tracking, LPG cylinder tracker, meal readiness check, and Shopping integration for Indian homes.

## Storage & Schema (`HubDatabase` v5)
- `kitchenItems`: `KitchenItem` (consumables + equipment with `baselineQuantity`, `currentQuantity`, `minimumQuantity`, `typicalPurchaseQuantity`, `storageLocation`, `expiryDate`, `openedOn`, `perishable`, equipment `condition` & `warrantyExpiry`).
- `kitchenLogs`: `KitchenLog` (`itemId`, signed `change`, `reason`: `purchased | used | wasted | expired | corrected`, `date`, optional `price` in INR). Every quantity change writes a log so `baselineQuantity + sum(logs.change) === currentQuantity`.
- `kitchenLpgEntries`: `LpgCylinderEntry` (`changedDate`, `price`, `provider`, `cylinderWeightKg`, `notes`).
- `kitchenRecipes`: `KitchenRecipe` (`name`, `servings`, `ingredients[]`, `notes`).

## Key Capabilities
- **Needed (default tab):** Groups `Out`, `Low`, `Expiring`, and `Expired` items by category with one-tap **Add all to Shopping** (`source: 'kitchen-low-stock'`, skipping duplicates already unchecked on any active Shopping list) and a printable Needed list.
- **Fast quantity adjustments:** Large `>= 44px` `+` / `-` steppers, `Used up` button, and horizontal mobile swipe gestures, all with Undo toasts.
- **Bulk restock after Shopping:** Detects completed Shopping trips matching Kitchen items and lets you confirm quantities and INR prices in one flow.
- **Expiry & LPG tracker:** Expiring soonest list with use-first tips + LPG cylinder cycle duration learned from past changes and rebook reminders.
- **Recipes ("Can I cook this?"):** Offline ingredient readiness check with unit conversion (`g↔kg`, `ml↔L`, `dozen↔pcs`) and one-tap missing-ingredient sync to Shopping.
- **Indian Starter Pack & Export/Import:** Editable 29-item starter pack, versioned JSON backup/import, and CSV inventory export/import.
