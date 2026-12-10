import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  Paperclip,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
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
  SegmentedTabs,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { db, type VaultItemRecord } from '../../lib/db';
import { decryptString, encryptString } from '../../lib/crypto';
import {
  classifyVaultExpiryBuckets,
  daysUntilExpiry,
  DOCUMENT_PACK_PRESETS,
  deleteVaultDocFromPostgres,
  evaluateDocumentPack,
  exportVaultMetadataCsv,
  hydrateVaultDocsFromPostgres,
  syncVaultDocToPostgres,
} from '../../lib/engines/documentVaultEngine';
import { downloadTextFile, formatDate, generateId } from '../../lib/utils';

const VAULT_IDLE_LOCK_MS = 5 * 60 * 1000; // 5-minute idle auto-lock

interface VaultSecretPayload {
  documentNumber: string;
  issuer: string;
  notes: string;
  attachmentName?: string;
  attachmentMime?: string;
  attachmentBase64?: string;
}

type VaultTab = 'all' | 'expiring' | 'packs';

export const DocumentVaultModule: React.FC = () => {
  const items = useLiveQuery(() => db.vaultItems.orderBy('expiryDate').toArray(), [], []);
  const [tab, setTab] = useState<VaultTab>('all');
  const [passphrase, setPassphrase] = useState('');
  const [unlockedMap, setUnlockedMap] = useState<Record<string, VaultSecretPayload>>({});
  const [idleRemainingSec, setIdleRemainingSec] = useState<number>(300);
  const [attachment, setAttachment] = useState<{ name: string; mime: string; base64: string } | null>(null);
  const attachRef = useRef<HTMLInputElement>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const clipboardTimerRef = useRef<number | null>(null);

  const [form, setForm] = useState({
    title: '',
    category: 'Passport' as VaultItemRecord['category'],
    holderName: '',
    issueDate: '',
    expiryDate: '2029-12-31',
    reminderDays: 90,
    packs: ['international-travel'] as string[],
    documentNumber: '',
    issuer: '',
    notes: '',
  });

  // Hydrate encrypted envelopes from Postgres on mount
  useEffect(() => {
    void hydrateVaultDocsFromPostgres();
  }, []);

  const handleLockAll = useCallback((silent = false) => {
    setUnlockedMap({});
    setPassphrase('');
    if (!silent) {
      toast.success('Vault locked — passphrase and decrypted contents cleared from memory.');
    }
  }, []);

  // 5-minute idle auto-lock whenever passphrase or decrypted entries are held in memory
  const hasSensitiveInMemory = Boolean(passphrase) || Object.keys(unlockedMap).length > 0;

  useEffect(() => {
    if (!hasSensitiveInMemory) return;
    lastActivityRef.current = Date.now();
    setIdleRemainingSec(Math.ceil(VAULT_IDLE_LOCK_MS / 1000));

    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'mousemove', 'touchstart'];
    for (const ev of events) {
      window.addEventListener(ev, bump, { passive: true });
    }

    const timer = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const left = Math.max(0, Math.ceil((VAULT_IDLE_LOCK_MS - elapsed) / 1000));
      setIdleRemainingSec(left);
      if (elapsed >= VAULT_IDLE_LOCK_MS) {
        handleLockAll(true);
        toast.info('Document Vault auto-locked after 5 minutes of inactivity.');
      }
    }, 1000);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, bump);
      }
      window.clearInterval(timer);
    };
  }, [hasSensitiveInMemory, handleLockAll]);

  useEffect(() => {
    return () => {
      if (clipboardTimerRef.current !== null) {
        window.clearTimeout(clipboardTimerRef.current);
      }
    };
  }, []);

  const buckets = useMemo(() => classifyVaultExpiryBuckets(items), [items]);
  const packReadiness = useMemo(
    () =>
      DOCUMENT_PACK_PRESETS.map((p) => evaluateDocumentPack(p.id, items)).filter(
        (x): x is NonNullable<typeof x> => Boolean(x),
      ),
    [items],
  );

  const visibleItems = useMemo(() => {
    if (tab === 'expiring') {
      return [...buckets.expired, ...buckets.urgent7d, ...buckets.soon30d, ...buckets.upcoming90d];
    }
    return items;
  }, [tab, items, buckets]);

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) {
      toast.error('Keep encrypted file attachments under 2 MB for fast browser decryption.');
      return;
    }
    const buf = await f.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    setAttachment({ name: f.name, mime: f.type || 'application/octet-stream', base64: btoa(binary) });
    if (attachRef.current) attachRef.current.value = '';
  };

  const handleDownloadAttachment = (payload: VaultSecretPayload) => {
    if (!payload.attachmentBase64 || !payload.attachmentName) return;
    const binary = atob(payload.attachmentBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: payload.attachmentMime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = payload.attachmentName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopySecretNumber = async (docNumber: string) => {
    if (!docNumber) return;
    try {
      await navigator.clipboard.writeText(docNumber);
      if (clipboardTimerRef.current !== null) {
        window.clearTimeout(clipboardTimerRef.current);
      }
      toast.success('Document number copied — clipboard will auto-clear in 30s.');
      clipboardTimerRef.current = window.setTimeout(() => {
        void navigator.clipboard.writeText('').catch(() => {
          // Browser may disallow clearing when tab is unfocused
        });
      }, 30_000);
    } catch {
      toast.error('Clipboard access denied.');
    }
  };

  const toggleFormPack = (packId: string) => {
    setForm((prev) => ({
      ...prev,
      packs: prev.packs.includes(packId)
        ? prev.packs.filter((p) => p !== packId)
        : [...prev.packs, packId],
    }));
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase || passphrase.length < 6) {
      toast.error('Set a vault passphrase (at least 6 characters) to encrypt this document.');
      return;
    }
    if (!form.title.trim()) return;
    try {
      const secretPayload: VaultSecretPayload = {
        documentNumber: form.documentNumber.trim(),
        issuer: form.issuer.trim(),
        notes: form.notes.trim(),
        ...(attachment
          ? {
              attachmentName: attachment.name,
              attachmentMime: attachment.mime,
              attachmentBase64: attachment.base64,
            }
          : {}),
      };
      const envelope = await encryptString(JSON.stringify(secretPayload), passphrase);
      const now = new Date().toISOString();
      const record: VaultItemRecord = {
        id: generateId(),
        title: form.title.trim(),
        category: form.category,
        holderName: form.holderName.trim() || undefined,
        issueDate: form.issueDate || undefined,
        expiryDate: form.expiryDate,
        reminderDays: form.reminderDays,
        packs: form.packs,
        hasAttachment: Boolean(attachment),
        attachmentName: attachment?.name,
        envelope,
        createdAt: now,
        updatedAt: now,
      };
      await db.vaultItems.put(record);
      void syncVaultDocToPostgres(record);
      setForm({
        title: '',
        category: 'Passport',
        holderName: '',
        issueDate: '',
        expiryDate: '2029-12-31',
        reminderDays: 90,
        packs: ['international-travel'],
        documentNumber: '',
        issuer: '',
        notes: '',
      });
      setAttachment(null);
      toast.success('Document encrypted with AES-256-GCM and synced to Postgres (ciphertext only).');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Encryption failed.');
    }
  };

  const handleAddSampleDocument = async () => {
    if (!passphrase || passphrase.length < 6) {
      toast.error('Enter a passphrase (min 6 characters) above before loading an encrypted sample.');
      return;
    }
    try {
      const now = new Date();
      const in24Days = new Date(now.getTime() + 24 * 86_400_000).toISOString().slice(0, 10);
      const in2Years = new Date(now.getTime() + 730 * 86_400_000).toISOString().slice(0, 10);
      const samples: Array<{
        title: string;
        category: VaultItemRecord['category'];
        expiryDate: string;
        reminderDays: number;
        packs: string[];
        payload: VaultSecretPayload;
      }> = [
        {
          title: 'Indian Passport — Primary',
          category: 'Passport',
          expiryDate: in2Years,
          reminderDays: 90,
          packs: ['international-travel'],
          payload: {
            documentNumber: 'Z1234567 (Sample)',
            issuer: 'Ministry of External Affairs, India',
            notes: 'Keep 6 months validity before international visas.',
          },
        },
        {
          title: 'Family Floater Health Insurance',
          category: 'Insurance',
          expiryDate: in24Days,
          reminderDays: 30,
          packs: ['international-travel', 'domestic-travel', 'tax-banking-kyc'],
          payload: {
            documentNumber: 'HDFC-ERGO-994021 (Sample)',
            issuer: 'HDFC ERGO General Insurance',
            notes: 'Cashless TPA helpline: 1800-2700-700 · Section 80D eligible',
          },
        },
      ];
      const nowIso = now.toISOString();
      for (const s of samples) {
        const envelope = await encryptString(JSON.stringify(s.payload), passphrase);
        const rec: VaultItemRecord = {
          id: generateId(),
          title: s.title,
          category: s.category,
          expiryDate: s.expiryDate,
          reminderDays: s.reminderDays,
          packs: s.packs,
          envelope,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await db.vaultItems.put(rec);
        void syncVaultDocToPostgres(rec);
      }
      toast.success('Added 2 encrypted Indian starter documents.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create starter documents.');
    }
  };

  const handleDecrypt = async (item: VaultItemRecord) => {
    if (!passphrase) {
      toast.error('Enter your vault passphrase at the top first.');
      return;
    }
    try {
      const raw = await decryptString(item.envelope, passphrase);
      const parsed = JSON.parse(raw) as VaultSecretPayload;
      setUnlockedMap((prev) => ({ ...prev, [item.id]: parsed }));
      lastActivityRef.current = Date.now();
    } catch {
      toast.error('Passphrase could not decrypt this item.');
    }
  };

  const handleDelete = async (item: VaultItemRecord) => {
    await db.vaultItems.delete(item.id);
    void deleteVaultDocFromPostgres(item.id);
    setUnlockedMap((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    toast.success(`Removed "${item.title}" from Document Vault.`);
  };

  const handleExportMetadataCsv = () => {
    const csv = exportVaultMetadataCsv(items);
    const today = new Date().toISOString().slice(0, 10);
    downloadTextFile(`document-vault-index-${today}.csv`, csv, 'text/csv;charset=utf-8');
    toast.success('Exported metadata-only CSV index (no secret numbers included).');
  };

  const countdownLabel = `${Math.floor(idleRemainingSec / 60)}:${String(idleRemainingSec % 60).padStart(2, '0')}`;
  const expiringCount =
    buckets.expired.length + buckets.urgent7d.length + buckets.soon30d.length + buckets.upcoming90d.length;

  return (
    <ModuleShell
      moduleId="document-vault"
      exportData={items}
      onImportData={async (inc) => {
        if (Array.isArray(inc)) {
          const valid = (inc as VaultItemRecord[]).filter(
            (r) => r && r.id && r.title && r.envelope?.ciphertext,
          );
          await db.vaultItems.bulkPut(valid);
          for (const doc of valid) void syncVaultDocToPostgres(doc);
          toast.success(`Imported ${valid.length} encrypted document(s).`);
        }
      }}
      actions={
        <Button variant="outline" size="sm" onClick={handleExportMetadataCsv} disabled={items.length === 0}>
          <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Index CSV</span>
        </Button>
      }
    >
      {/* Passphrase & Zero-Knowledge Security Bar */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="flex-1 max-w-md">
            <Label htmlFor="vault-pass">Vault Passphrase (Browser AES-256-GCM · PBKDF2 310k)</Label>
            <Input
              id="vault-pass"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Min 6 chars — never sent to server or saved on disk"
              autoComplete="off"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasSensitiveInMemory && (
              <Badge tone="warn">Auto-locks in {countdownLabel}</Badge>
            )}
            <Button variant="outline" size="sm" onClick={() => handleLockAll(false)}>
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Lock &amp; Clear Memory
            </Button>
          </div>
        </div>
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong>Zero-knowledge warning:</strong> Document numbers, issuer notes, and attached scans are encrypted in your browser before syncing to Postgres. Your passphrase is never stored anywhere — <strong>if you lose it, encrypted documents cannot be recovered.</strong>
          </div>
        </div>
      </Card>

      {/* Expiry Summary Strip (90 / 30 / 7 day buckets) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <div className="text-[11px] text-muted-foreground">Expired / ≤7d</div>
          <div className="text-lg font-semibold font-mono text-rose-600 dark:text-rose-400">
            {buckets.expired.length + buckets.urgent7d.length}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-muted-foreground">Expiring ≤30d</div>
          <div className="text-lg font-semibold font-mono text-amber-600 dark:text-amber-400">
            {buckets.soon30d.length}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-muted-foreground">Expiring ≤90d</div>
          <div className="text-lg font-semibold font-mono text-foreground">
            {buckets.upcoming90d.length}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-muted-foreground">Total Encrypted</div>
          <div className="text-lg font-semibold font-mono text-foreground">{items.length}</div>
        </Card>
      </div>

      {/* Add Encrypted Document */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Encrypt &amp; Store New Document</h2>
        <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div className="sm:col-span-2">
            <Label htmlFor="v-title">Document Title (Unencrypted for reminders)</Label>
            <Input
              id="v-title"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Indian Passport — Primary"
              required
            />
          </div>
          <div>
            <Label htmlFor="v-cat">Category</Label>
            <Select
              id="v-cat"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value as VaultItemRecord['category'] })}
            >
              <option value="Passport">Passport</option>
              <option value="Insurance">Insurance</option>
              <option value="PAN / Aadhaar">PAN / Aadhaar</option>
              <option value="Vehicle">Vehicle RC / PUC / DL</option>
              <option value="Warranty">Warranty / Certificate</option>
              <option value="Other">Other</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="v-holder">Holder / Family Member</Label>
            <Input
              id="v-holder"
              value={form.holderName}
              onChange={(e) => setForm({ ...form, holderName: e.target.value })}
              placeholder="e.g. Self / Spouse"
            />
          </div>
          <div>
            <Label htmlFor="v-exp">Expiry / Renewal Date</Label>
            <Input
              id="v-exp"
              type="date"
              value={form.expiryDate}
              onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
              required
            />
          </div>
          <div>
            <Label htmlFor="v-rem">Primary Reminder Lead</Label>
            <Select
              id="v-rem"
              value={String(form.reminderDays)}
              onChange={(e) => setForm({ ...form, reminderDays: Number(e.target.value) || 90 })}
            >
              <option value="90">90 days before (Passport / Insurance)</option>
              <option value="30">30 days before (Standard)</option>
              <option value="7">7 days before (Short lead)</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="v-num">Document / Policy Number (Encrypted)</Label>
            <Input
              id="v-num"
              value={form.documentNumber}
              onChange={(e) => setForm({ ...form, documentNumber: e.target.value })}
              placeholder="Encrypted inside AES-256-GCM"
            />
          </div>
          <div>
            <Label htmlFor="v-iss">Issuer / Provider (Encrypted)</Label>
            <Input
              id="v-iss"
              value={form.issuer}
              onChange={(e) => setForm({ ...form, issuer: e.target.value })}
              placeholder="MEA / UIDAI / HDFC Ergo / LIC"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-4 space-y-1.5">
            <Label>Include in Document Packs</Label>
            <div className="flex flex-wrap gap-2">
              {DOCUMENT_PACK_PRESETS.map((preset) => {
                const selected = form.packs.includes(preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => toggleFormPack(preset.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      selected
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="sm:col-span-2 lg:col-span-2">
            <Label htmlFor="v-notes">Private Notes / Nominee / Helpline (Encrypted)</Label>
            <Textarea
              id="v-notes"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Stored strictly as AES-256-GCM ciphertext"
            />
          </div>
          <div>
            <input ref={attachRef} type="file" onChange={(e) => void handleAttachFile(e)} className="hidden" />
            <Button type="button" variant="outline" className="w-full" onClick={() => attachRef.current?.click()}>
              <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
              {attachment ? attachment.name.slice(0, 18) : 'Encrypt Scan (≤2 MB)'}
            </Button>
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Encrypt &amp; Save
          </Button>
        </form>
      </Card>

      {/* View Switcher */}
      <SegmentedTabs<VaultTab>
        value={tab}
        onChange={setTab}
        options={[
          { value: 'all', label: `All Documents (${items.length})` },
          { value: 'expiring', label: `Renewals ≤90d (${expiringCount})` },
          { value: 'packs', label: 'Travel & KYC Packs' },
        ]}
      />

      {/* Packs View */}
      {tab === 'packs' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {packReadiness.map((pack) => (
            <Card key={pack.preset.id} className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <Briefcase className="h-4 w-4 text-primary" aria-hidden="true" />
                    {pack.preset.name}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">{pack.preset.description}</p>
                </div>
                <Badge tone={pack.ready ? 'ok' : 'warn'}>
                  {pack.ready ? 'Ready' : 'Needs Check'}
                </Badge>
              </div>

              {pack.warnings.length > 0 && (
                <div className="rounded-md bg-amber-500/10 border border-amber-500/25 p-2.5 space-y-1 text-xs text-amber-800 dark:text-amber-200">
                  {pack.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {pack.missingCategories.length > 0 && (
                <div className="text-xs text-muted-foreground">
                  Missing recommended docs:{' '}
                  <span className="font-medium text-foreground">
                    {pack.missingCategories.join(', ')}
                  </span>
                </div>
              )}

              <div className="space-y-1.5 pt-1 border-t border-border">
                {pack.matchedDocs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No encrypted documents linked yet.</p>
                ) : (
                  pack.matchedDocs.map((doc) => {
                    const d = daysUntilExpiry(doc.expiryDate);
                    return (
                      <div key={doc.id} className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 truncate text-foreground">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
                          <span className="truncate">{doc.title}</span>
                        </span>
                        <span className="font-mono text-muted-foreground shrink-0 ml-2">
                          {d !== null ? (d < 0 ? 'Expired' : `${d}d left`) : 'No expiry'}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </Card>
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title={tab === 'expiring' ? 'No documents expiring within 90 days' : 'Your encrypted document vault is empty'}
          description={
            tab === 'expiring'
              ? 'All tracked documents have more than 90 days before renewal.'
              : 'Set a passphrase above to store passports, PAN/Aadhaar, health/term insurance, and vehicle RC with 90/30/7-day renewal alerts.'
          }
          action={
            tab === 'all' ? (
              <Button size="sm" variant="outline" onClick={() => void handleAddSampleDocument()}>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Load Indian Starter Examples
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleItems.map((item) => {
            const d = daysUntilExpiry(item.expiryDate);
            const tone =
              d === null
                ? 'ok'
                : d < 0 || d <= 7
                  ? 'danger'
                  : d <= Math.max(item.reminderDays, 30)
                    ? 'warn'
                    : 'ok';
            const decrypted = unlockedMap[item.id];
            return (
              <Card key={item.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-muted-foreground">
                      {item.category}
                      {item.holderName ? ` · ${item.holderName}` : ''}
                      {item.expiryDate ? ` · Exp ${formatDate(item.expiryDate)}` : ''}
                    </div>
                    <h3 className="text-sm font-semibold text-foreground mt-0.5 truncate">{item.title}</h3>
                  </div>
                  {d !== null && (
                    <StatusText tone={tone}>
                      {d < 0 ? `Expired ${Math.abs(d)}d ago` : d === 0 ? 'Expires today' : `${d}d left`}
                    </StatusText>
                  )}
                </div>

                {decrypted ? (
                  <div className="rounded-md bg-muted/50 border border-border p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Number:</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-medium text-foreground">
                          {decrypted.documentNumber || '—'}
                        </span>
                        {decrypted.documentNumber && (
                          <button
                            type="button"
                            onClick={() => void handleCopySecretNumber(decrypted.documentNumber)}
                            className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                            aria-label="Copy document number (30s auto-clear)"
                            title="Copy (auto-clears clipboard in 30s)"
                          >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Issuer:</span>
                      <span className="text-foreground">{decrypted.issuer || '—'}</span>
                    </div>
                    {decrypted.notes && (
                      <p className="pt-1.5 border-t border-border/60 text-muted-foreground whitespace-pre-wrap">
                        {decrypted.notes}
                      </p>
                    )}
                    {decrypted.attachmentName && (
                      <div className="pt-1.5 border-t border-border/60 flex items-center justify-between">
                        <span className="text-muted-foreground truncate">{decrypted.attachmentName}</span>
                        <Button variant="outline" size="sm" onClick={() => handleDownloadAttachment(decrypted)}>
                          <Download className="h-3 w-3" aria-hidden="true" />
                          Download
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs font-mono text-muted-foreground truncate">
                    Encrypted ({item.envelope.alg}) · {item.envelope.ciphertext.slice(0, 36)}...
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  {decrypted ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setUnlockedMap((prev) => {
                          const next = { ...prev };
                          delete next[item.id];
                          return next;
                        })
                      }
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      Hide
                    </Button>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => void handleDecrypt(item)}>
                      <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                      Decrypt
                    </Button>
                  )}
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-muted-foreground mr-2">
                      <Eye className="inline h-3 w-3 mr-0.5" aria-hidden="true" />
                      {item.reminderDays}d lead
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleDelete(item)}
                      aria-label={`Delete ${item.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </ModuleShell>
  );
};
