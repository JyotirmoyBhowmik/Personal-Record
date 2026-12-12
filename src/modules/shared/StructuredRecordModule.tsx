import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection, type DbCollectionItem } from '../../hooks/useDbModuleCollection';
import { generateId } from '../../lib/utils';

export type FieldKind =
  | 'text'
  | 'number'
  | 'date'
  | 'datetime-local'
  | 'select'
  | 'textarea'
  | 'checkbox';

export interface StructuredFieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  placeholder?: string;
  defaultValue?: string | number | boolean;
  options?: Array<{ value: string; label: string }>;
  step?: string;
}

export interface StructuredMetricDef {
  label: string;
  compute: (rows: Record<string, unknown>[]) => string;
  tone?: 'default' | 'primary' | 'amber' | 'rose' | 'emerald';
}

export interface StructuredCollectionPanelProps {
  apiSlug: string;
  isSensitive?: boolean;
  itemLabel: string;
  primaryField: string;
  subtitleField?: string;
  statusField?: string;
  fields: StructuredFieldDef[];
  metrics?: StructuredMetricDef[];
  extraPayload?: Record<string, unknown>;
  renderExtraHeader?: (rows: Record<string, unknown>[]) => React.ReactNode;
  beforeSave?: (draft: Record<string, unknown>) => Record<string, unknown> | string;
}

export const StructuredCollectionPanel: React.FC<StructuredCollectionPanelProps> = ({
  apiSlug,
  isSensitive = false,
  itemLabel,
  primaryField,
  subtitleField,
  statusField = 'status',
  fields,
  metrics = [],
  extraPayload,
  renderExtraHeader,
  beforeSave,
}) => {
  const col = useDbModuleCollection<DbCollectionItem & Record<string, unknown>>({
    moduleId: apiSlug,
    apiSlug,
    mirrorToDexie: !isSensitive,
    includeArchived: true,
    fromApiRow: (row: Record<string, unknown>) => ({ ...row, id: String(row.id) }),
    toApiPayload: (item: DbCollectionItem & Record<string, unknown>) => ({ ...item }),
  });

  const buildEmptyDraft = () => {
    const d: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.defaultValue !== undefined) {
        d[f.key] = f.defaultValue;
      } else if (f.kind === 'checkbox') {
        d[f.key] = false;
      } else if (f.kind === 'number') {
        d[f.key] = '';
      } else if (f.kind === 'select' && f.options?.length) {
        d[f.key] = f.options[0].value;
      } else {
        d[f.key] = '';
      }
    }
    d.tags = '';
    return d;
  };

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>(() => buildEmptyDraft());
  const [searchQ, setSearchQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeRows = useMemo(
    () => col.items.filter((r) => !r.archivedAt && !r.archived),
    [col.items],
  );
  const visibleRows = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return col.items
      .filter((r) => (showArchived ? Boolean(r.archivedAt || r.archived) : !r.archivedAt && !r.archived))
      .filter((r) => {
        if (!q) return true;
        return JSON.stringify(r).toLowerCase().includes(q);
      });
  }, [col.items, searchQ, showArchived]);

  const startEdit = (row: Record<string, unknown>) => {
    const next: Record<string, unknown> = {};
    for (const f of fields) {
      const val = row[f.key];
      if (f.kind === 'date' && typeof val === 'string') {
        next[f.key] = val.slice(0, 10);
      } else if (f.kind === 'datetime-local' && typeof val === 'string') {
        next[f.key] = val.slice(0, 16);
      } else {
        next[f.key] = val ?? (f.defaultValue ?? '');
      }
    }
    next.tags = Array.isArray(row.tags) ? row.tags.map(String).join(', ') : '';
    setEditingId(String(row.id));
    setDraft(next);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, unknown> = { ...(extraPayload ?? {}) };

    for (const f of fields) {
      const val = draft[f.key];
      if (f.required && (val === undefined || val === null || String(val).trim() === '')) {
        toast.error(`${f.label} is required.`);
        return;
      }
      if (f.kind === 'number') {
        payload[f.key] = val === '' || val === null || val === undefined ? 0 : Number(val);
      } else if (f.kind === 'checkbox') {
        payload[f.key] = Boolean(val);
      } else if (f.kind === 'date' || f.kind === 'datetime-local') {
        payload[f.key] = typeof val === 'string' && val.trim() ? val.trim() : null;
      } else {
        payload[f.key] = typeof val === 'string' ? val.trim() : (val ?? null);
      }
    }

    const rawTags = String(draft.tags ?? '').trim();
    payload.tags = rawTags
      ? rawTags.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

    if (beforeSave) {
      const res = beforeSave(payload);
      if (typeof res === 'string') {
        toast.error(res);
        return;
      }
      Object.assign(payload, res);
    }

    setSaving(true);
    try {
      const record = {
        ...payload,
        id: editingId ?? generateId(),
      } as unknown as DbCollectionItem & Record<string, unknown>;
      if (editingId) {
        await col.updateItem(editingId, record);
      } else {
        await col.createItem(record);
      }
      toast.success(editingId ? `${itemLabel} updated` : `${itemLabel} saved to Postgres`);
      setFormOpen(false);
      setEditingId(null);
      setDraft(buildEmptyDraft());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to save ${itemLabel}.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {col.dbError && (
        <Card className="p-3 border-destructive/40 bg-destructive/10 text-xs text-destructive">
          {col.dbError}
        </Card>
      )}

      {metrics.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {metrics.map((m) => (
            <Card key={m.label} className="p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                {m.label}
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-foreground">
                {m.compute(activeRows)}
              </div>
            </Card>
          ))}
        </div>
      )}

      {renderExtraHeader && renderExtraHeader(activeRows)}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search
            className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder={`Search ${itemLabel.toLowerCase()}s...`}
            className="pl-8 h-9"
          />
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={showArchived ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setShowArchived((v) => !v)}
          >
            <Archive className="h-3.5 w-3.5" />
            <span>{showArchived ? 'Viewing Archived' : 'Archived'}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingId(null);
              setDraft(buildEmptyDraft());
              setFormOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add {itemLabel}</span>
          </Button>
        </div>
      </div>

      {formOpen && (
        <Card className="p-4 border-primary/30 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">
              {editingId ? `Edit ${itemLabel}` : `New ${itemLabel}`}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label="Close form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <form onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {fields.map((f) => (
              <div
                key={f.key}
                className={f.kind === 'textarea' ? 'sm:col-span-2 lg:col-span-3 space-y-1' : 'space-y-1'}
              >
                {f.kind !== 'checkbox' && (
                  <Label htmlFor={`field-${f.key}`}>
                    {f.label}
                    {f.required ? ' *' : ''}
                  </Label>
                )}
                {f.kind === 'select' ? (
                  <Select
                    id={`field-${f.key}`}
                    value={String(draft[f.key] ?? '')}
                    onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.value }))}
                  >
                    {(f.options ?? []).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                ) : f.kind === 'textarea' ? (
                  <Textarea
                    id={`field-${f.key}`}
                    rows={3}
                    value={String(draft[f.key] ?? '')}
                    placeholder={f.placeholder}
                    onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.value }))}
                  />
                ) : f.kind === 'checkbox' ? (
                  <label className="flex items-center gap-2 pt-6 text-sm font-medium text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft[f.key])}
                      onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.checked }))}
                      className="h-4 w-4 rounded border-border"
                    />
                    <span>{f.label}</span>
                  </label>
                ) : (
                  <Input
                    id={`field-${f.key}`}
                    type={f.kind}
                    step={f.step ?? (f.kind === 'number' ? 'any' : undefined)}
                    value={String(draft[f.key] ?? '')}
                    placeholder={f.placeholder}
                    required={f.required}
                    onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.value }))}
                  />
                )}
              </div>
            ))}
            <div className="space-y-1">
              <Label htmlFor="field-tags">Tags (comma-separated)</Label>
              <Input
                id="field-tags"
                value={String(draft.tags ?? '')}
                placeholder="e.g. important, 2026"
                onChange={(e) => setDraft((p) => ({ ...p, tags: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? 'Saving to Postgres...' : editingId ? 'Update Record' : 'Save Record'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {!col.loaded ? (
        <Card className="p-6 text-sm text-muted-foreground">Loading from Postgres...</Card>
      ) : visibleRows.length === 0 ? (
        <EmptyState
          title={`No ${itemLabel.toLowerCase()}s ${showArchived ? 'in archive ' : ''}yet`}
          description={
            showArchived
              ? 'Archived records appear here and can be restored anytime.'
              : `No data yet. Add your first ${itemLabel.toLowerCase()} to persist it in Postgres.`
          }
          action={
            !showArchived ? (
              <Button
                size="sm"
                onClick={() => {
                  setEditingId(null);
                  setDraft(buildEmptyDraft());
                  setFormOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add {itemLabel}</span>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-2.5">
          {visibleRows.map((row) => {
            const title = String(row[primaryField] ?? 'Untitled');
            const sub = subtitleField && row[subtitleField] ? String(row[subtitleField]) : '';
            const status = row[statusField] ? String(row[statusField]) : '';
            const tags = Array.isArray(row.tags) ? row.tags.map(String) : [];
            const isArchived = Boolean(row.archivedAt || row.archived);

            return (
              <Card key={String(row.id)} className="p-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-foreground truncate">{title}</span>
                      {sub && <Badge>{sub}</Badge>}
                      {status && <StatusText tone="neutral">{status}</StatusText>}
                      {tags.map((t) => (
                        <span
                          key={t}
                          className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {fields
                        .filter((f) => f.key !== primaryField && f.key !== subtitleField && f.key !== statusField)
                        .slice(0, 6)
                        .map((f) => {
                          const v = row[f.key];
                          if (v === undefined || v === null || v === '') return null;
                          const display =
                            typeof v === 'boolean'
                              ? v
                                ? 'Yes'
                                : 'No'
                              : f.kind === 'date' && typeof v === 'string'
                                ? v.slice(0, 10)
                                : String(v);
                          return (
                            <div key={f.key} className="truncate">
                              <span className="font-medium text-foreground/80">{f.label}:</span> {display}
                            </div>
                          );
                        })}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => startEdit(row)}
                      aria-label={`Edit ${title}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void col.archiveItem(String(row.id), !isArchived)}
                      aria-label={isArchived ? `Restore ${title}` : `Archive ${title}`}
                    >
                      {isArchived ? (
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      ) : (
                        <Archive className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void col.deleteItem(String(row.id))}
                      aria-label={`Delete ${title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

export interface StructuredModuleTab {
  id: string;
  label: string;
  panel: StructuredCollectionPanelProps;
}

export interface StructuredRecordModuleProps {
  moduleId: string;
  isSensitive?: boolean;
  tabs: StructuredModuleTab[];
  topBanner?: React.ReactNode;
  embedded?: boolean;
}

const StandaloneStructuredRecordShell: React.FC<StructuredRecordModuleProps> = ({
  moduleId,
  isSensitive = false,
  tabs,
  topBanner,
}) => {
  const [activeTab, setActiveTab] = useState(tabs[0]?.id ?? '');
  const current = tabs.find((t) => t.id === activeTab) ?? tabs[0];

  const primaryCol = useDbModuleCollection<DbCollectionItem & Record<string, unknown>>({
    moduleId,
    apiSlug: current?.panel.apiSlug ?? moduleId,
    mirrorToDexie: !isSensitive,
    includeArchived: true,
    fromApiRow: (r: Record<string, unknown>) => ({ ...r, id: String(r.id) }),
    toApiPayload: (i: DbCollectionItem & Record<string, unknown>) => ({ ...i }),
  });

  return (
    <ModuleShell
      moduleId={moduleId}
      exportData={isSensitive ? undefined : primaryCol.items}
      getCsvRows={() =>
        primaryCol.items.map((item) => {
          const out: Record<string, unknown> = {};
          for (const f of current.panel.fields) {
            out[f.key] = item[f.key] ?? '';
          }
          return out;
        })
      }
      onImportCsv={
        current
          ? async (rows) => {
              for (const row of rows) {
                const payload: Record<string, unknown> = { ...(current.panel.extraPayload ?? {}) };
                for (const f of current.panel.fields) {
                  if (row[f.key] !== undefined) {
                    payload[f.key] =
                      f.kind === 'number' ? Number(row[f.key] || 0) : row[f.key];
                  }
                }
                await primaryCol.createItem({
                  ...payload,
                  id: row.id || generateId(),
                } as unknown as DbCollectionItem & Record<string, unknown>);
              }
            }
          : undefined
      }
    >
      <div className="space-y-5">
        {topBanner}
        {tabs.length > 1 && (
          <div className="flex flex-wrap gap-1.5 border-b border-border pb-3">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  current?.id === t.id
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        {current && <StructuredCollectionPanel key={current.id} {...current.panel} />}
      </div>
    </ModuleShell>
  );
};

export const StructuredRecordModule: React.FC<StructuredRecordModuleProps> = ({
  embedded = false,
  ...props
}) => {
  const [activeTab, setActiveTab] = useState(props.tabs[0]?.id ?? '');
  const current = props.tabs.find((t) => t.id === activeTab) ?? props.tabs[0];

  if (!embedded) {
    return <StandaloneStructuredRecordShell {...props} />;
  }

  return (
    <div className="space-y-5">
      {props.topBanner}
      {props.tabs.length > 1 && (
        <div className="flex flex-wrap gap-1.5 border-b border-border pb-3">
          {props.tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                current?.id === t.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      {current && <StructuredCollectionPanel key={current.id} {...current.panel} />}
    </div>
  );
};
