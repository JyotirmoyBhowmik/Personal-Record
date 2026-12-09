import React, { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Eye, Lock, Paperclip, Plus, Trash2, Unlock } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select, StatusText, Textarea } from '../../components/ui/primitives';
import { db, type VaultItemRecord } from '../../lib/db';
import { decryptString, encryptString } from '../../lib/crypto';
import { daysUntil, formatDate, generateId } from '../../lib/utils';

interface VaultSecretPayload {
  documentNumber: string;
  issuer: string;
  notes: string;
  attachmentName?: string;
  attachmentMime?: string;
  attachmentBase64?: string;
}

export const DocumentVaultModule: React.FC = () => {
  const items = useLiveQuery(() => db.vaultItems.orderBy('expiryDate').toArray(), [], []);
  const [passphrase, setPassphrase] = useState('');
  const [unlockedMap, setUnlockedMap] = useState<Record<string, VaultSecretPayload>>({});
  const [attachment, setAttachment] = useState<{ name: string; mime: string; base64: string } | null>(null);
  const attachRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    title: '',
    category: 'Passport' as VaultItemRecord['category'],
    expiryDate: '2028-12-31',
    reminderDays: 60,
    documentNumber: '',
    issuer: '',
    notes: '',
  });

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

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase || passphrase.length < 4) {
      toast.error('Set a vault passphrase (at least 4 characters) to encrypt this document.');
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
        expiryDate: form.expiryDate,
        reminderDays: form.reminderDays,
        envelope,
        createdAt: now,
        updatedAt: now,
      };
      await db.vaultItems.put(record);
      setForm({
        title: '',
        category: 'Passport',
        expiryDate: '2028-12-31',
        reminderDays: 60,
        documentNumber: '',
        issuer: '',
        notes: '',
      });
      setAttachment(null);
      toast.success('Document encrypted with AES-256-GCM and stored locally.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Encryption failed.');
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
    } catch {
      toast.error('Passphrase could not decrypt this item.');
    }
  };

  const handleLockAll = () => {
    setUnlockedMap({});
    setPassphrase('');
    toast.success('Cleared passphrase and decrypted contents from memory.');
  };

  return (
    <ModuleShell
      moduleId="document-vault"
      exportData={items}
      onImportData={async (inc) => {
        if (Array.isArray(inc)) {
          await db.vaultItems.bulkPut(inc as VaultItemRecord[]);
        }
      }}
    >
      {/* Passphrase bar */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="flex-1 max-w-md">
            <Label htmlFor="vault-pass">Vault Encryption Passphrase (AES-256-GCM · PBKDF2-SHA256)</Label>
            <Input
              id="vault-pass"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter passphrase to encrypt new docs or decrypt saved ones"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleLockAll}>
              <Lock className="h-3.5 w-3.5" />
              Lock &amp; Clear Memory
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Zero-knowledge client encryption: document numbers, notes, and attached scans are encrypted via Web Crypto before touching IndexedDB. Only title and expiry date stay readable for renewal reminders.
        </p>
      </Card>

      {/* Add Encrypted Document */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Encrypt &amp; Store New Document</h2>
        <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div className="sm:col-span-2">
            <Label htmlFor="v-title">Document Title (Unencrypted for reminders)</Label>
            <Input id="v-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Indian Passport — Jyotirmoy" required />
          </div>
          <div>
            <Label htmlFor="v-cat">Category</Label>
            <Select id="v-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as VaultItemRecord['category'] })}>
              <option value="Passport">Passport</option>
              <option value="Insurance">Insurance</option>
              <option value="Warranty">Warranty</option>
              <option value="PAN / Aadhaar">PAN / Aadhaar</option>
              <option value="Vehicle">Vehicle RC / PUC</option>
              <option value="Other">Other</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="v-exp">Expiry / Renewal Date</Label>
            <Input id="v-exp" type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="v-num">Document / Policy Number (Encrypted)</Label>
            <Input id="v-num" value={form.documentNumber} onChange={(e) => setForm({ ...form, documentNumber: e.target.value })} placeholder="Encrypted inside AES-GCM" />
          </div>
          <div>
            <Label htmlFor="v-iss">Issuer / Provider (Encrypted)</Label>
            <Input id="v-iss" value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} placeholder="MEA / HDFC Ergo / LIC" />
          </div>
          <div>
            <Label htmlFor="v-rem">Remind Before (Days)</Label>
            <Input id="v-rem" type="number" min={1} value={form.reminderDays} onChange={(e) => setForm({ ...form, reminderDays: Number(e.target.value) || 30 })} />
          </div>
          <div>
            <input ref={attachRef} type="file" onChange={(e) => void handleAttachFile(e)} className="hidden" />
            <Button type="button" variant="outline" className="w-full" onClick={() => attachRef.current?.click()}>
              <Paperclip className="h-3.5 w-3.5" />
              {attachment ? attachment.name.slice(0, 16) : 'Attach Scan (≤2MB)'}
            </Button>
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <Label htmlFor="v-notes">Private Notes / Nominee / Claim Helpline (Encrypted)</Label>
            <Textarea id="v-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Stored strictly as AES-256-GCM ciphertext" />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Encrypt &amp; Save
          </Button>
        </form>
      </Card>

      {items.length === 0 ? (
        <EmptyState
          title="Your encrypted document vault is empty"
          description="Set a passphrase above and store passports, health/term insurance policies, or appliance warranties with expiry alerts."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => {
            const d = daysUntil(item.expiryDate);
            const tone = d < 0 ? 'danger' : d <= item.reminderDays ? 'warn' : 'ok';
            const decrypted = unlockedMap[item.id];
            return (
              <Card key={item.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-muted-foreground">
                      {item.category} · Expires {formatDate(item.expiryDate)}
                    </div>
                    <h3 className="text-sm font-semibold text-foreground mt-0.5 truncate">{item.title}</h3>
                  </div>
                  <StatusText tone={tone}>
                    {d < 0 ? `Expired ${Math.abs(d)}d ago` : `${d}d left`}
                  </StatusText>
                </div>

                {decrypted ? (
                  <div className="rounded-md bg-muted/50 border border-border p-3 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Number:</span>
                      <span className="font-mono font-medium text-foreground">{decrypted.documentNumber || '—'}</span>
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
                          <Download className="h-3 w-3" />
                          Download
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs font-mono text-muted-foreground truncate">
                    Ciphertext: {item.envelope.ciphertext.slice(0, 44)}...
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
                      <Lock className="h-3.5 w-3.5" />
                      Hide
                    </Button>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => void handleDecrypt(item)}>
                      <Unlock className="h-3.5 w-3.5" />
                      Decrypt
                    </Button>
                  )}
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-muted-foreground mr-2">
                      <Eye className="inline h-3 w-3 mr-0.5" />
                      {item.envelope.alg}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void db.vaultItems.delete(item.id)}
                      aria-label={`Delete ${item.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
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
