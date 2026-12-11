import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Link2, Lock, Plus, Tag, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/csrf-client';
import { resolveCanonicalModuleId } from '../lib/sensitive-modules';
import { REGISTRY } from '../core/registry';
import { Badge, Button, Card, Input } from './ui/primitives';

interface RecordLinkItem {
  id: string;
  direction: 'outgoing' | 'incoming';
  fromModule: string;
  fromId: string;
  toModule: string;
  toId: string;
  targetModule: string;
  targetId: string;
  targetTitle: string;
  targetLocked: boolean;
  kind: string;
  note: string | null;
}

interface GlobalTagItem {
  id: string;
  name: string;
  slug: string;
  color: string;
  description: string | null;
  usageCount: number;
}

interface TaggedRecordItem {
  assignmentId: string;
  tagId: string;
  tagName: string;
  tagSlug: string;
  tagColor: string;
  moduleId: string;
  recordId: string;
  title: string;
  locked: boolean;
}

const TAG_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b'];

function getModuleRoute(moduleId: string, recordId?: string): string {
  const canonicalId = resolveCanonicalModuleId(moduleId);
  const entry = REGISTRY.find(
    (m) => m.id === moduleId || m.id === canonicalId,
  );
  const base = entry?.route || '/';
  return recordId ? `${base}?record=${encodeURIComponent(recordId)}` : base;
}

export const RecordLinksAndTagsPanel: React.FC<{
  moduleId: string;
  recordId?: string;
  recordTitle?: string;
}> = ({ moduleId, recordId = 'module-root', recordTitle }) => {
  const [links, setLinks] = useState<RecordLinkItem[]>([]);
  const [tags, setTags] = useState<GlobalTagItem[]>([]);
  const [assignedTags, setAssignedTags] = useState<TaggedRecordItem[]>([]);
  const [loading, setLoading] = useState(false);

  // Add link form
  const [toModule, setToModule] = useState(REGISTRY[0]?.id || 'bills');
  const [toId, setToId] = useState('');
  const [linkKind, setLinkKind] = useState('related');
  const [linkNote, setLinkNote] = useState('');

  // Add tag form
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLORS[0]);
  const [browserOpen, setBrowserOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const linkQuery = new URLSearchParams({ module: moduleId });
      if (recordId && recordId !== 'module-root') linkQuery.set('recordId', recordId);

      const tagQuery = new URLSearchParams({ module: moduleId });
      if (recordId && recordId !== 'module-root') tagQuery.set('recordId', recordId);

      const [linksRes, tagsRes] = await Promise.all([
        apiFetch(`/api/links?${linkQuery.toString()}`),
        apiFetch(`/api/tags?${tagQuery.toString()}`),
      ]);
      if (linksRes.ok) {
        const lj = (await linksRes.json()) as { links?: RecordLinkItem[] };
        setLinks(lj.links || []);
      }
      if (tagsRes.ok) {
        const tj = (await tagsRes.json()) as {
          tags?: GlobalTagItem[];
          records?: TaggedRecordItem[];
        };
        setTags(tj.tags || []);
        setAssignedTags(tj.records || []);
      }
    } finally {
      setLoading(false);
    }
  }, [moduleId, recordId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = toId.trim() || 'module-root';
    const res = await apiFetch('/api/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromModule: moduleId,
        fromId: recordId,
        toModule,
        toId: targetId,
        kind: linkKind,
        note: linkNote.trim() || null,
      }),
    });
    if (res.ok) {
      setToId('');
      setLinkNote('');
      toast.success('Record link added.');
      await load();
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(err.error || 'Could not create link.');
    }
  };

  const handleDeleteLink = async (id: string) => {
    const res = await apiFetch(`/api/links?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success('Link removed.');
      await load();
    }
  };

  const handleAssignTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    const res = await apiFetch('/api/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'assign',
        name: newTagName.trim(),
        color: newTagColor,
        moduleId,
        recordId,
        recordTitle: recordTitle || moduleId,
      }),
    });
    if (res.ok) {
      setNewTagName('');
      toast.success('Tag assigned.');
      await load();
    } else {
      toast.error('Could not assign tag.');
    }
  };

  const handleQuickAssignExisting = async (tag: GlobalTagItem) => {
    const res = await apiFetch('/api/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'assign',
        tagId: tag.id,
        moduleId,
        recordId,
        recordTitle: recordTitle || moduleId,
      }),
    });
    if (res.ok) {
      toast.success(`Tagged with #${tag.name}`);
      await load();
    }
  };

  const handleUnassignTag = async (assignmentId: string) => {
    const res = await apiFetch(`/api/tags?assignmentId=${encodeURIComponent(assignmentId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      toast.success('Tag removed.');
      await load();
    }
  };

  return (
    <Card className="no-print p-4 space-y-4 bg-card/80">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Link2 className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>Linked Records &amp; Global Tags</span>
        </div>
        <Button size="sm" variant="outline" onClick={() => setBrowserOpen(true)}>
          <Tag className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Tag Browser ({tags.length})</span>
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Links Panel */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Linked Records ({links.length})
          </div>
          {loading ? (
            <p className="text-xs text-muted-foreground">Loading links...</p>
          ) : links.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No cross-module links yet. Link related documents, assets, invoices, or runbooks.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {links.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {l.targetLocked && (
                        <Lock
                          className="h-3 w-3 text-violet-500 shrink-0"
                          aria-label="Level 2 protected target"
                        />
                      )}
                      <Link
                        to={getModuleRoute(l.targetModule, l.targetId)}
                        className="font-medium text-foreground hover:underline truncate"
                      >
                        {l.targetTitle}
                      </Link>
                      <Badge tone="neutral">{l.kind}</Badge>
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {l.targetModule}
                      {l.targetLocked
                        ? ' · Level 2 locked (title only)'
                        : l.note
                          ? ` · ${l.note}`
                          : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteLink(l.id)}
                    aria-label="Remove link"
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={(e) => void handleAddLink(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <select
              aria-label="Target module"
              value={toModule}
              onChange={(e) => setToModule(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              {REGISTRY.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
            <Input
              value={toId}
              onChange={(e) => setToId(e.target.value)}
              placeholder="Target record UUID (optional)"
              className="h-8 text-xs"
            />
            <select
              aria-label="Relationship kind"
              value={linkKind}
              onChange={(e) => setLinkKind(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="related">Related</option>
              <option value="evidence">Evidence</option>
              <option value="warranty">Warranty</option>
              <option value="invoice">Invoice / Receipt</option>
              <option value="follow-up">Follow-up</option>
            </select>
            <div className="flex gap-1.5">
              <Input
                value={linkNote}
                onChange={(e) => setLinkNote(e.target.value)}
                placeholder="Note"
                className="h-8 text-xs"
              />
              <Button type="submit" size="sm">
                <Plus className="h-3.5 w-3.5" />
                <span>Link</span>
              </Button>
            </div>
          </form>
        </div>

        {/* Global Tags Panel */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Tags on this Module ({assignedTags.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {assignedTags.length === 0 ? (
              <span className="text-xs text-muted-foreground">No tags assigned yet.</span>
            ) : (
              assignedTags.map((t) => (
                <span
                  key={t.assignmentId}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-0.5 text-xs font-medium text-foreground"
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: t.tagColor }}
                    aria-hidden="true"
                  />
                  <span>{t.tagName}</span>
                  <button
                    type="button"
                    onClick={() => void handleUnassignTag(t.assignmentId)}
                    aria-label={`Remove tag ${t.tagName}`}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))
            )}
          </div>

          <form onSubmit={(e) => void handleAssignTag(e)} className="flex flex-wrap items-center gap-2 pt-1">
            <Input
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="New or existing tag name"
              className="h-8 text-xs flex-1 min-w-[140px]"
            />
            <div className="flex items-center gap-1" role="group" aria-label="Tag color">
              {TAG_COLORS.slice(0, 6).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewTagColor(c)}
                  aria-label={`Color ${c}`}
                  className={`h-5 w-5 rounded-full cursor-pointer border-2 ${
                    newTagColor === c ? 'border-foreground scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <Button type="submit" size="sm" disabled={!newTagName.trim()}>
              <Plus className="h-3.5 w-3.5" />
              <span>Tag</span>
            </Button>
          </form>

          {tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-muted-foreground">Quick apply:</span>
              {tags.slice(0, 8).map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => void handleQuickAssignExisting(tag)}
                  className="inline-flex items-center gap-1 rounded border border-border/80 bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: tag.color }}
                    aria-hidden="true"
                  />
                  <span>{tag.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {browserOpen && <GlobalTagBrowserModal onClose={() => setBrowserOpen(false)} />}
    </Card>
  );
};

export const GlobalTagBrowserModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [tags, setTags] = useState<GlobalTagItem[]>([]);
  const [selectedTagId, setSelectedTagId] = useState<string>('');
  const [records, setRecords] = useState<TaggedRecordItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadTags = useCallback(async (tagId?: string) => {
    setLoading(true);
    try {
      const qs = tagId ? `?tagId=${encodeURIComponent(tagId)}` : '';
      const res = await apiFetch(`/api/tags${qs}`);
      if (res.ok) {
        const data = (await res.json()) as {
          tags?: GlobalTagItem[];
          records?: TaggedRecordItem[];
        };
        setTags(data.tags || []);
        setRecords(data.records || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTags(selectedTagId || undefined);
  }, [loadTags, selectedTagId]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Global Tag Browser"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl border border-border bg-card shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 font-semibold text-sm text-foreground">
            <Tag className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Global Tag Browser</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tag browser"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 min-h-[320px] max-h-[70vh]">
          <div className="sm:col-span-5 border-b sm:border-b-0 sm:border-r border-border p-3 overflow-y-auto space-y-1.5">
            {tags.length === 0 ? (
              <p className="text-xs text-muted-foreground p-2">No global tags created yet.</p>
            ) : (
              tags.map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => setSelectedTagId(tag.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors cursor-pointer ${
                    selectedTagId === tag.id
                      ? 'bg-primary/10 text-foreground font-semibold'
                      : 'hover:bg-muted/60 text-foreground'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: tag.color }}
                    />
                    <span className="truncate">{tag.name}</span>
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {tag.usageCount}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="sm:col-span-7 p-3 overflow-y-auto space-y-2">
            {!selectedTagId ? (
              <p className="text-xs text-muted-foreground p-2">
                Select a tag on the left to browse every linked record across all Personal and Professional modules.
              </p>
            ) : loading ? (
              <p className="text-xs text-muted-foreground p-2">Loading tagged records...</p>
            ) : records.length === 0 ? (
              <p className="text-xs text-muted-foreground p-2">No records tagged with this label.</p>
            ) : (
              records.map((rec) => (
                <Link
                  key={rec.assignmentId}
                  to={getModuleRoute(rec.moduleId, rec.recordId)}
                  onClick={onClose}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs hover:border-primary/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-foreground truncate">
                      {rec.locked && <Lock className="h-3 w-3 text-violet-500 shrink-0" />}
                      <span className="truncate">{rec.title}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {rec.moduleId}
                      {rec.locked ? ' · Level 2 locked (title only)' : ''}
                    </div>
                  </div>
                  <Badge tone="neutral">Open</Badge>
                </Link>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
