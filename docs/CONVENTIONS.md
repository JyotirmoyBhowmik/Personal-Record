# Engineering Conventions — `personal.jyotirmoyb.com`

These conventions govern all future refactors and new modules in this repository.

---

## 1. Module Folder Structure

Every module lives in its own self-contained directory under `src/modules/<module-id>/`:

```text
src/modules/<module-id>/
├── index.tsx           # Route entry component wrapped in <ModuleShell>
├── components/         # Module-specific presentational & form components
├── hooks/              # Module-specific hooks (derived calculations, undo actions)
├── types.ts            # Zod schemas, TypeScript interfaces, and SCHEMA_VERSION constant
├── storage.ts          # Typed Dexie adapter, soft-delete/restore helpers, versioned import/export
├── engine.ts           # (Optional) Pure deterministic logic/parsers/calculators for unit testing
└── README.md           # Purpose, schema version, key workflows, and test coverage notes
```

- Keep business logic and calculations out of `.tsx` files so they are trivially unit-tested in Vitest.

---

## 2. Single Central Module Registry

Every module registers itself once in `src/lib/registry.ts` (replacing split registration between `src/lib/modules.ts` and `src/App.tsx`). Each entry defines:

```ts
export interface ModuleRegistryEntry {
  id: string;
  title: string;
  icon: LucideIcon;
  route: string;                        // /personal/<id> or /professional/<id>
  group: 'personal' | 'professional';
  category: string;
  description: string;
  accentColor: string;                  // Controlled semantic accent token
  searchableFields: string[];           // Indexed keywords & record fields for global search
  schemaVersion: number;
  sensitive?: boolean;
  offlineCapable: boolean;
  aiPowered?: boolean;
  component: React.LazyExoticComponent<React.ComponentType>;
  help: { summary: string; tips: string[] };
}
```

- **Single Source of Truth:** React Router routes (`App.tsx`), Sidebar navigation (`AppLayout.tsx`), Home Dashboard cards (`DashboardPage.tsx`), `Ctrl+K` Command Palette search, and global backup/restore MUST all be generated from this registry—never duplicated manually.

---

## 3. Shared Component Reuse

- Always reuse components from `src/components/ui/` and `src/components/layout/` (`Button`, `Card`, `Input`, `Textarea`, `Select`, `Label`, `SegmentedTabs`, `EmptyState`, `StatusText`, `ModuleShell`).
- If a needed UI pattern is missing (e.g., accessible focus-trapped `Dialog`, `FormField` with inline error display, `DataTable`, `TagInput`, `ArchiveToggle`), build it once in `src/components/ui/` and reuse it across modules rather than duplicating markup inside a module.

---

## 4. Universal Record Contract & Soft Delete

Every stored record in every collection-based module MUST extend `BaseRecord`:

```ts
export interface BaseRecord {
  id: string;            // crypto.randomUUID()
  createdAt: string;     // ISO-8601 UTC timestamp
  updatedAt: string;     // ISO-8601 UTC timestamp
  tags: string[];        // Lowercase trimmed tags for filtering & search
  archived: boolean;     // Soft-delete flag (default: false)
}
```

- **Soft Delete Only:** Clicking delete sets `archived: true` and `updatedAt: new Date().toISOString()` instead of removing the row permanently.
- **Undo Toast:** Immediately show a `sonner` toast (`"Item archived"` with an **Undo** action button that restores `archived: false`).
- Provide an optional **"Show Archived"** toggle so users can inspect, restore, or explicitly purge archived records.

---

## 5. Form Validation & Keyboard Accessibility

- Validate all form inputs with **Zod** schemas from `types.ts` before saving.
- Display clear **inline error messages** beneath invalid fields wired with `aria-invalid="true"` and `aria-describedby`.
- Full keyboard operability:
  - Logical tab order, visible `focus-visible` rings, `Enter` submits forms, `Escape` closes modals.
  - Modals and command palettes trap focus while open and restore focus to the trigger element on close.
  - `Ctrl+K` / `/` Command Palette supports `ArrowUp`, `ArrowDown`, and `Enter`.
- Maintain **WCAG AA contrast** (`>= 4.5:1` body text, `>= 3:1` large text/UI controls) in both **Light** and **Dark** themes, mobile-first (`>= 44px` touch targets on mobile), and never signal state by color alone.

---

## 6. Local-First Storage & Versioned Import/Export

- Data stays local in browser **IndexedDB (Dexie)** by default—no cloud database or paid service required.
- Every module's JSON export envelope MUST include a `schemaVersion`:

```json
{
  "moduleId": "example-module",
  "schemaVersion": 1,
  "exportedAt": "2026-12-09T00:00:00.000Z",
  "data": []
}
```

- Every module's `storage.ts` validates imported JSON with its Zod schema and runs a version migration function when `incoming.schemaVersion < CURRENT_SCHEMA_VERSION`.

---

## 7. Security & Privacy Rules

- **Zero secrets in client code:** Never prefix private secrets with `VITE_` or bundle keys in `src/`. All AI (`GEMINI_API_KEY`) and outbound alert tokens (`TELEGRAM_BOT_TOKEN`) live exclusively in server-side `process.env`.
- **No new paid services:** Keep hosting free on Vercel Hobby + GitHub, India-only (`INR`, `GST`, `UPI`, Indian tax rules) or location-neutral.
- **Server hardening:** Every `/api/*` route validates payloads with Zod, enforces payload size limits and rate limiting, blocks private/loopback/metadata IPs on URL/host inspections, and returns explicit TLS trust status (`authorized`).
- **Encryption at rest:** Sensitive vault payloads and encrypted JSON backups use Web Crypto `AES-256-GCM` with `PBKDF2-SHA256` key derivation and per-item random salt/IV.

---

## 8. Testing & Type Safety

- Enable `"strict": true` in `tsconfig.json` during restructure and keep `npm run lint` (`tsc --noEmit`) at zero errors.
- Every module MUST include Vitest unit tests (`src/modules/<name>/<name>.test.ts` or `tests/<name>.test.ts`) covering:
  1. Schema & form validation (valid + invalid edge cases)
  2. Core calculations / parsers / domain rules
  3. Versioned JSON export/import and soft-delete/undo transitions
- Run `npm test`, `npm run lint`, and `npm run build` before finishing any milestone.
