import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  History,
  Link2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { apiFetch } from '../../lib/csrf-client';
import {
  KB_TEMPLATES,
  parseMermaidDiagram,
  type KbTemplateKind,
} from '../../lib/engines/professionalModulesEngine';

interface KbArticle {
  id: string;
  title: string;
  slug?: string | null;
  category: string;
  templateKind: KbTemplateKind;
  versionNumber: number;
  bodyMarkdown: string;
  linkedRunbookIds: string[];
  linkedAssetIds: string[];
  status: string;
  tags: string[];
  snippet?: string;
  rank?: number;
  updatedAt?: string;
}

interface KbVersionRow {
  id: string;
  articleId: string;
  versionNumber: number;
  title: string;
  bodyMarkdown: string;
  changeSummary?: string | null;
  createdAt?: string;
}

interface LinkOption {
  id: string;
  label: string;
}

/**
 * Pure React SVG Mermaid renderer (strictly sanitised via parseMermaidDiagram — ZERO dangerouslySetInnerHTML).
 */
const SanitisedMermaidSvg: React.FC<{ source: string }> = ({ source }) => {
  const parsed = useMemo(() => parseMermaidDiagram(source), [source]);

  if (parsed.kind === 'unsupported') {
    return (
      <div className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
        <div className="font-semibold text-foreground">Mermaid Preview</div>
        <p>{parsed.reason}</p>
      </div>
    );
  }

  return (
    <div className="rounded-md border border-border bg-card p-3 space-y-2 overflow-x-auto">
      {parsed.warnings.length > 0 && (
        <div className="text-[11px] text-amber-600">
          Sanitizer notice: {parsed.warnings.join(' ')}
        </div>
      )}
      {parsed.kind === 'flowchart' ? (
        <svg
          width={parsed.width}
          height={parsed.height}
          viewBox={`0 0 ${parsed.width} ${parsed.height}`}
          className="max-w-full h-auto"
          role="img"
          aria-label="Sanitised Mermaid flowchart"
        >
          <defs>
            <marker id="kb-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,0 L8,4 L0,8 Z" className="fill-muted-foreground" />
            </marker>
          </defs>
          {parsed.edges.map((edge, idx) => {
            if (edge.points.length < 2) return null;
            const d = edge.points
              .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
              .join(' ');
            const mid = edge.points[Math.floor(edge.points.length / 2)];
            return (
              <g key={`${edge.from}-${edge.to}-${idx}`}>
                <path
                  d={d}
                  fill="none"
                  className="stroke-muted-foreground"
                  strokeWidth={1.5}
                  strokeDasharray={edge.dashed ? '4 4' : undefined}
                  markerEnd="url(#kb-arrow)"
                />
                {edge.label && mid && (
                  <text
                    x={mid.x}
                    y={mid.y - 6}
                    textAnchor="middle"
                    className="fill-foreground text-[10px] font-medium"
                  >
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}
          {parsed.nodes.map((node) => {
            const x = node.x - node.width / 2;
            const y = node.y - node.height / 2;
            return (
              <g key={node.id}>
                {node.shape === 'diamond' ? (
                  <polygon
                    points={`${node.x},${y} ${x + node.width},${node.y} ${node.x},${y + node.height} ${x},${node.y}`}
                    className="fill-primary/10 stroke-primary"
                    strokeWidth={1.5}
                  />
                ) : node.shape === 'circle' ? (
                  <ellipse
                    cx={node.x}
                    cy={node.y}
                    rx={node.width / 2}
                    ry={node.height / 2}
                    className="fill-primary/10 stroke-primary"
                    strokeWidth={1.5}
                  />
                ) : (
                  <rect
                    x={x}
                    y={y}
                    width={node.width}
                    height={node.height}
                    rx={node.shape === 'rounded' || node.shape === 'database' ? 10 : 4}
                    className="fill-muted/60 stroke-border"
                    strokeWidth={1.5}
                  />
                )}
                <text
                  x={node.x}
                  y={node.y + 4}
                  textAnchor="middle"
                  className="fill-foreground text-[11px] font-medium"
                >
                  {node.label}
                </text>
              </g>
            );
          })}
        </svg>
      ) : (
        <svg
          width={parsed.width}
          height={parsed.height}
          viewBox={`0 0 ${parsed.width} ${parsed.height}`}
          className="max-w-full h-auto"
          role="img"
          aria-label="Sanitised Mermaid sequence diagram"
        >
          <defs>
            <marker id="kb-seq-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,0 L8,4 L0,8 Z" className="fill-primary" />
            </marker>
          </defs>
          {parsed.participants.map((p, idx) => {
            const cx = 90 + idx * 160;
            return (
              <g key={p.id}>
                <rect x={cx - 58} y={14} width={116} height={30} rx={5} className="fill-muted/70 stroke-border" strokeWidth={1.2} />
                <text x={cx} y={33} textAnchor="middle" className="fill-foreground text-[11px] font-semibold">
                  {p.label}
                </text>
                <line
                  x1={cx}
                  y1={44}
                  x2={cx}
                  y2={parsed.height - 14}
                  className="stroke-border"
                  strokeDasharray="4 4"
                />
              </g>
            );
          })}
          {parsed.messages.map((m, idx) => {
            const fromIdx = parsed.participants.findIndex((p) => p.id === m.from);
            const toIdx = parsed.participants.findIndex((p) => p.id === m.to);
            if (fromIdx < 0 || toIdx < 0) return null;
            const x1 = 90 + fromIdx * 160;
            const x2 = 90 + toIdx * 160;
            const y = 78 + idx * 44;
            return (
              <g key={`${m.from}-${m.to}-${idx}`}>
                <line
                  x1={x1}
                  y1={y}
                  x2={x2}
                  y2={y}
                  className="stroke-primary"
                  strokeWidth={1.5}
                  strokeDasharray={m.dashed ? '5 4' : undefined}
                  markerEnd="url(#kb-seq-arrow)"
                />
                <text x={(x1 + x2) / 2} y={y - 7} textAnchor="middle" className="fill-foreground text-[10px]">
                  {m.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
};

/**
 * Safe React-only Markdown renderer (no raw HTML injection) supporting fenced mermaid diagrams.
 */
const SafeMarkdownPreview: React.FC<{ markdown: string }> = ({ markdown }) => {
  const blocks = useMemo(() => {
    const parts: Array<{ type: 'text' | 'code' | 'mermaid'; lang?: string; content: string }> = [];
    const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(markdown)) !== null) {
      if (match.index > lastIndex) {
        parts.push({ type: 'text', content: markdown.slice(lastIndex, match.index) });
      }
      const lang = (match[1] || '').toLowerCase();
      parts.push({
        type: lang === 'mermaid' ? 'mermaid' : 'code',
        lang,
        content: match[2].trim(),
      });
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < markdown.length) {
      parts.push({ type: 'text', content: markdown.slice(lastIndex) });
    }
    return parts;
  }, [markdown]);

  return (
    <div className="space-y-3 text-sm leading-relaxed text-foreground">
      {blocks.map((block, bIdx) => {
        if (block.type === 'mermaid') {
          return <SanitisedMermaidSvg key={bIdx} source={block.content} />;
        }
        if (block.type === 'code') {
          return (
            <pre key={bIdx} className="rounded-md border border-border bg-muted/50 p-3 text-xs font-mono overflow-x-auto">
              <code>{block.content}</code>
            </pre>
          );
        }
        return (
          <div key={bIdx} className="space-y-1.5">
            {block.content.split(/\r?\n/).map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lIdx} className="h-1" />;
              if (trimmed.startsWith('### ')) {
                return <h4 key={lIdx} className="text-sm font-semibold pt-2">{trimmed.slice(4)}</h4>;
              }
              if (trimmed.startsWith('## ')) {
                return <h3 key={lIdx} className="text-base font-semibold pt-2 border-b border-border/60 pb-1">{trimmed.slice(3)}</h3>;
              }
              if (trimmed.startsWith('# ')) {
                return <h2 key={lIdx} className="text-lg font-bold">{trimmed.slice(2)}</h2>;
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex gap-2 pl-2 text-xs text-muted-foreground">
                    <span>•</span>
                    <span className="text-foreground">{trimmed.replace(/^[-*]\s+/, '')}</span>
                  </div>
                );
              }
              return <p key={lIdx} className="text-xs text-muted-foreground">{trimmed}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
};

export const KnowledgeBaseWorkspace: React.FC = () => {
  const [articles, setArticles] = useState<KbArticle[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [templateFilter, setTemplateFilter] = useState('');
  const [loading, setLoading] = useState(false);

  // Editor state
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Architecture');
  const [templateKind, setTemplateKind] = useState<KbTemplateKind>('hld');
  const [tagsText, setTagsText] = useState('');
  const [bodyMarkdown, setBodyMarkdown] = useState(KB_TEMPLATES.hld.body);
  const [linkedRunbookIds, setLinkedRunbookIds] = useState<string[]>([]);
  const [linkedAssetIds, setLinkedAssetIds] = useState<string[]>([]);
  const [changeSummary, setChangeSummary] = useState('');
  const [viewMode, setViewMode] = useState<'split' | 'edit' | 'preview'>('split');

  // Version history + linkable Runbooks & Assets
  const [versions, setVersions] = useState<KbVersionRow[]>([]);
  const [runbooks, setRunbooks] = useState<LinkOption[]>([]);
  const [assets, setAssets] = useState<LinkOption[]>([]);

  const loadArticles = useCallback(async (q = searchQuery, tpl = templateFilter) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (tpl) qs.set('templateKind', tpl);
      const res = await apiFetch(`/api/kb/search?${qs.toString()}`);
      if (!res.ok) return;
      const json = (await res.json()) as { items?: KbArticle[] };
      setArticles(json.items ?? []);
    } finally {
      setLoading(false);
    }
  }, [searchQuery, templateFilter]);

  const loadLinks = useCallback(async () => {
    try {
      const [rbRes, asRes] = await Promise.all([
        apiFetch('/api/runbook-assistant?pageSize=100'),
        apiFetch('/api/assets-items?pageSize=100'),
      ]);
      if (rbRes.ok) {
        const j = (await rbRes.json()) as { items?: Array<Record<string, unknown>> };
        setRunbooks((j.items ?? []).map((r) => ({ id: String(r.id), label: String(r.title ?? r.slug ?? 'Runbook') })));
      }
      if (asRes.ok) {
        const j = (await asRes.json()) as { items?: Array<Record<string, unknown>> };
        setAssets((j.items ?? []).map((a) => ({ id: String(a.id), label: String(a.name ?? 'Asset') })));
      }
    } catch {
      // Ignore Level 2 locked assets gracefully
    }
  }, []);

  const loadVersions = useCallback(async (articleId: string) => {
    try {
      const res = await apiFetch(`/api/kb-article-versions?pageSize=50&filter[article_id]=${encodeURIComponent(articleId)}`);
      if (!res.ok) return;
      const j = (await res.json()) as { items?: KbVersionRow[] };
      setVersions(j.items ?? []);
    } catch {
      setVersions([]);
    }
  }, []);

  useEffect(() => {
    void loadArticles('', '');
    void loadLinks();
  }, [loadArticles, loadLinks]);

  const selectArticle = (art: KbArticle) => {
    setSelectedId(art.id);
    setTitle(art.title);
    setCategory(art.category || 'Architecture');
    setTemplateKind((art.templateKind as KbTemplateKind) || 'blank');
    setTagsText((art.tags ?? []).join(', '));
    setBodyMarkdown(art.bodyMarkdown || '');
    setLinkedRunbookIds(art.linkedRunbookIds ?? []);
    setLinkedAssetIds(art.linkedAssetIds ?? []);
    void loadVersions(art.id);
  };

  const startNewFromTemplate = (kind: KbTemplateKind) => {
    setSelectedId(null);
    setTemplateKind(kind);
    setCategory(KB_TEMPLATES[kind].category);
    setTitle('');
    setTagsText(kind === 'blank' ? '' : kind);
    setBodyMarkdown(KB_TEMPLATES[kind].body);
    setLinkedRunbookIds([]);
    setLinkedAssetIds([]);
    setVersions([]);
  };

  const handleSaveArticle = async (snapshotBeforeSave = false) => {
    if (!title.trim()) return toast.error('Article title is required.');
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const payload = {
      title: title.trim(),
      category: category.trim() || 'Architecture',
      templateKind,
      bodyMarkdown,
      tags,
      linkedRunbookIds,
      linkedAssetIds,
      status: 'published',
    };

    if (selectedId) {
      if (snapshotBeforeSave) {
        await apiFetch('/api/kb/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            articleId: selectedId,
            changeSummary: changeSummary.trim() || 'Manual revision snapshot',
          }),
        });
      }
      const res = await apiFetch(`/api/knowledge-base/${selectedId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return toast.error('Failed to update article.');
      setChangeSummary('');
      toast.success(snapshotBeforeSave ? 'Version snapshot saved & article updated.' : 'Article updated.');
      await loadVersions(selectedId);
    } else {
      const res = await apiFetch('/api/knowledge-base', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return toast.error('Failed to create article.');
      const created = (await res.json()) as { id?: string; record?: { id?: string } };
      const newId = created.id ?? created.record?.id ?? null;
      if (newId) setSelectedId(newId);
      toast.success('Knowledge Base article created.');
    }
    await loadArticles(searchQuery, templateFilter);
  };

  const handleDeleteArticle = async (id: string) => {
    const res = await apiFetch(`/api/knowledge-base/${id}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success('Article archived.');
      if (selectedId === id) startNewFromTemplate('blank');
      await loadArticles(searchQuery, templateFilter);
    }
  };

  return (
    <ModuleShell moduleId="knowledge-base">
      <div className="space-y-4">
        {/* Top Postgres FTS Bar & Templates */}
        <Card className="p-3.5 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void loadArticles(searchQuery, templateFilter);
              }}
              placeholder="Postgres full-text search (tsvector) across titles, tags & markdown..."
              className="pl-8"
            />
          </div>
          <Select
            value={templateFilter}
            onChange={(e) => {
              setTemplateFilter(e.target.value);
              void loadArticles(searchQuery, e.target.value);
            }}
            className="w-40"
          >
            <option value="">All Templates</option>
            <option value="hld">HLD</option>
            <option value="lld">LLD</option>
            <option value="adr">Decision Record (ADR)</option>
            <option value="pir">Post-Incident (PIR)</option>
            <option value="blank">General Note</option>
          </Select>
          <Button type="button" size="sm" variant="outline" onClick={() => void loadArticles(searchQuery, templateFilter)}>
            {loading ? 'Searching...' : 'Search FTS'}
          </Button>
          <div className="flex items-center gap-1 border-l border-border pl-2">
            {(['hld', 'lld', 'adr', 'pir', 'blank'] as KbTemplateKind[]).map((k) => (
              <Button key={k} type="button" size="sm" variant="outline" onClick={() => startNewFromTemplate(k)}>
                <Plus className="h-3 w-3" />
                <span>{k.toUpperCase()}</span>
              </Button>
            ))}
          </div>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Article List */}
          <Card className="lg:col-span-4 p-3 space-y-2 max-h-[680px] overflow-y-auto">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground px-1">
              <span>Articles ({articles.length})</span>
              <span>Ranked by FTS</span>
            </div>
            <div className="divide-y divide-border">
              {articles.map((art) => (
                <button
                  key={art.id}
                  type="button"
                  onClick={() => selectArticle(art)}
                  className={`w-full text-left p-2.5 rounded transition ${
                    selectedId === art.id ? 'bg-primary/10' : 'hover:bg-muted/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground truncate">{art.title}</span>
                    <Badge tone="neutral">v{art.versionNumber}</Badge>
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1.5">
                    <span>{art.category}</span>
                    <span>·</span>
                    <span>{art.templateKind.toUpperCase()}</span>
                    {art.tags.length > 0 && <span>· #{art.tags.slice(0, 2).join(' #')}</span>}
                  </div>
                  {art.snippet && (
                    <p className="text-[11px] text-muted-foreground line-clamp-2 mt-1">{art.snippet}</p>
                  )}
                </button>
              ))}
              {articles.length === 0 && (
                <p className="p-4 text-xs text-muted-foreground text-center">
                  No matching articles. Start one from an HLD, LLD, ADR, or PIR template.
                </p>
              )}
            </div>
          </Card>

          {/* Right Editor & Sanitised Preview */}
          <div className="lg:col-span-8 space-y-4">
            <Card className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-primary" />
                  <span className="text-sm font-semibold text-foreground">
                    {selectedId ? 'Edit Article' : `New ${KB_TEMPLATES[templateKind].label}`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {(['split', 'edit', 'preview'] as const).map((m) => (
                    <Button key={m} type="button" size="sm" variant={viewMode === m ? 'default' : 'outline'} onClick={() => setViewMode(m)}>
                      {m}
                    </Button>
                  ))}
                  {selectedId && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => void handleDeleteArticle(selectedId)}>
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Article Title" />
                <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" />
                <Input value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="Tags (comma separated)" />
              </div>

              <div className={`grid gap-3 ${viewMode === 'split' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
                {viewMode !== 'preview' && (
                  <Textarea
                    rows={15}
                    value={bodyMarkdown}
                    onChange={(e) => setBodyMarkdown(e.target.value)}
                    className="font-mono text-xs"
                    placeholder="Write Markdown with ```mermaid blocks..."
                  />
                )}
                {viewMode !== 'edit' && (
                  <div className="rounded-md border border-border bg-muted/20 p-3.5 max-h-[380px] overflow-y-auto">
                    <SafeMarkdownPreview markdown={bodyMarkdown} />
                  </div>
                )}
              </div>

              {/* Links to Runbooks & Assets */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border text-xs">
                <div className="space-y-1">
                  <Label className="flex items-center gap-1">
                    <Link2 className="h-3 w-3" /> Linked Runbooks ({linkedRunbookIds.length})
                  </Label>
                  <Select
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val && !linkedRunbookIds.includes(val)) setLinkedRunbookIds([...linkedRunbookIds, val]);
                    }}
                  >
                    <option value="">Attach a Runbook...</option>
                    {runbooks.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </Select>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {linkedRunbookIds.map((id) => {
                      const label = runbooks.find((r) => r.id === id)?.label ?? id.slice(0, 8);
                      return (
                        <span key={id} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px]">
                          <Link to={`/professional/cloud-platform/operations?record=${id}`} className="text-primary hover:underline">
                            {label}
                          </Link>
                          <button type="button" onClick={() => setLinkedRunbookIds(linkedRunbookIds.filter((x) => x !== id))}>
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="flex items-center gap-1">
                    <Link2 className="h-3 w-3" /> Linked Assets ({linkedAssetIds.length})
                  </Label>
                  <Select
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val && !linkedAssetIds.includes(val)) setLinkedAssetIds([...linkedAssetIds, val]);
                    }}
                  >
                    <option value="">Attach an Asset...</option>
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </Select>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {linkedAssetIds.map((id) => {
                      const label = assets.find((a) => a.id === id)?.label ?? id.slice(0, 8);
                      return (
                        <span key={id} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px]">
                          <Link to={`/personal/home-things/assets-items?record=${id}`} className="text-primary hover:underline">
                            {label}
                          </Link>
                          <button type="button" onClick={() => setLinkedAssetIds(linkedAssetIds.filter((x) => x !== id))}>
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Save & Version Snapshot Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                {selectedId ? (
                  <Input
                    value={changeSummary}
                    onChange={(e) => setChangeSummary(e.target.value)}
                    placeholder="Change summary for version snapshot..."
                    className="flex-1 min-w-[200px]"
                  />
                ) : (
                  <span className="text-xs text-muted-foreground">Indexed automatically in Postgres tsvector</span>
                )}
                <div className="flex items-center gap-2">
                  {selectedId && (
                    <Button type="button" size="sm" variant="outline" onClick={() => void handleSaveArticle(true)}>
                      <History className="h-3.5 w-3.5" />
                      <span>Save + Snapshot Version</span>
                    </Button>
                  )}
                  <Button type="button" size="sm" onClick={() => void handleSaveArticle(false)}>
                    <Save className="h-3.5 w-3.5" />
                    <span>{selectedId ? 'Save Changes' : 'Create Article'}</span>
                  </Button>
                </div>
              </div>
            </Card>

            {/* Version History Panel */}
            {selectedId && (
              <Card className="p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <History className="h-4 w-4 text-primary" />
                  <span>Version History ({versions.length} snapshots)</span>
                </div>
                {versions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Click "Save + Snapshot Version" before major edits to record revision history.
                  </p>
                ) : (
                  <div className="divide-y divide-border text-xs">
                    {versions.map((v) => (
                      <div key={v.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold mr-2">v{v.versionNumber}</span>
                          <span className="font-medium text-foreground">{v.title}</span>
                          {v.changeSummary && <span className="text-muted-foreground ml-2">— {v.changeSummary}</span>}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setTitle(v.title);
                            setBodyMarkdown(v.bodyMarkdown);
                            toast.info(`Loaded v${v.versionNumber} into editor. Click Save to apply.`);
                          }}
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Restore</span>
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}
          </div>
        </div>
      </div>
    </ModuleShell>
  );
};

export default KnowledgeBaseWorkspace;
