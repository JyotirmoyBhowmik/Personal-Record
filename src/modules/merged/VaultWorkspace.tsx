import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Copy,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { generateId } from '../../lib/utils';
import { decryptNotePayload, encryptNotePayload } from '../notes-vault/crypto';
import { DocumentVaultModule } from '../personal/DocumentVaultModule';
import { NotesVaultModule } from '../notes-vault';
import { syncNoteEntryToPostgres } from '../notes-vault/postgresSync';
import type { NotesEncryptedEnvelope } from '../notes-vault/types';
import {
  generateBrowserSecret,
  type PasswordOptions,
} from './passwordGenEngine';

type VaultTab = 'documents' | 'notes' | 'numbers' | 'contacts' | 'password-gen';

function resolveVaultTab(search: string): VaultTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'notes') return 'notes';
  if (tab === 'numbers') return 'numbers';
  if (tab === 'contacts') return 'contacts';
  if (tab === 'password-gen') return 'password-gen';
  return 'documents';
}

interface EncryptedContactPayload {
  name: string;
  relationship: string;
  phone: string;
  email: string;
  emergency: boolean;
  notes: string;
}

interface VaultContactRow {
  id: string;
  name: string;
  relationship: string;
  phone?: string | null;
  email?: string | null;
  emergency: boolean;
  isEncrypted: boolean;
  displayStub?: string | null;
  encryptedPayload?: NotesEncryptedEnvelope | null;
  notes?: string | null;
}

const CLIPBOARD_CLEAR_SECONDS = 30;

const EncryptedContactsPanel: React.FC = () => {
  const contactsCol = useDbModuleCollection<VaultContactRow>({
    moduleId: 'vault-contacts',
    apiSlug: 'vault-contacts',
  });

  const [passphrase, setPassphrase] = useState('');
  const [decryptedMap, setDecryptedMap] = useState<Record<string, EncryptedContactPayload>>({});
  const lastActivityRef = useRef<number>(Date.now());

  const [form, setForm] = useState({
    displayStub: '',
    name: '',
    relationship: 'Emergency Contact',
    phone: '',
    email: '',
    emergency: true,
    notes: '',
  });

  const isUnlocked = Object.keys(decryptedMap).length > 0 || passphrase.length >= 6;

  // Auto-clear decrypted contacts & passphrase after 5 minutes idle
  useEffect(() => {
    if (!passphrase && Object.keys(decryptedMap).length === 0) return;
    lastActivityRef.current = Date.now();
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    const evs: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'mousemove'];
    evs.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= 5 * 60 * 1000) {
        setDecryptedMap({});
        setPassphrase('');
        toast.info('Encrypted Contacts locked after 5 minutes idle.');
      }
    }, 5000);
    return () => {
      evs.forEach((ev) => window.removeEventListener(ev, bump));
      window.clearInterval(timer);
    };
  }, [passphrase, decryptedMap]);

  const handleUnlockAll = async () => {
    if (!passphrase) {
      toast.error('Enter your Vault passphrase to decrypt contacts.');
      return;
    }
    const nextMap: Record<string, EncryptedContactPayload> = {};
    let okCount = 0;
    let failCount = 0;
    for (const row of contactsCol.items) {
      if (!row.isEncrypted || !row.encryptedPayload) continue;
      try {
        nextMap[row.id] = await decryptNotePayload<EncryptedContactPayload>(
          row.encryptedPayload,
          passphrase,
        );
        okCount++;
      } catch {
        failCount++;
      }
    }
    setDecryptedMap(nextMap);
    if (failCount > 0 && okCount === 0) {
      toast.error('Passphrase did not match encrypted contact entries.');
    } else {
      toast.success(`Decrypted ${okCount} contact(s) in browser memory.`);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.phone.trim()) return;
    if (passphrase.length < 6) {
      toast.error('Enter a Vault passphrase (min 6 chars) above before saving encrypted contacts.');
      return;
    }
    const secretPayload: EncryptedContactPayload = {
      name: form.name.trim(),
      relationship: form.relationship.trim() || 'Emergency Contact',
      phone: form.phone.trim(),
      email: form.email.trim(),
      emergency: form.emergency,
      notes: form.notes.trim(),
    };
    const envelope = await encryptNotePayload(secretPayload, passphrase);
    const stub = form.displayStub.trim() || `${secretPayload.relationship} (Encrypted)`;

    const saved = await contactsCol.createItem({
      name: stub,
      relationship: secretPayload.relationship,
      phone: null,
      email: null,
      notes: null,
      emergency: form.emergency,
      isEncrypted: true,
      displayStub: stub,
      encryptedPayload: envelope,
    });
    if (saved) {
      setDecryptedMap((prev) => ({ ...prev, [saved.id]: secretPayload }));
      setForm({
        displayStub: '',
        name: '',
        relationship: 'Emergency Contact',
        phone: '',
        email: '',
        emergency: true,
        notes: '',
      });
      toast.success('Contact encrypted with AES-256-GCM and saved to Postgres.');
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-4 flex flex-wrap items-end justify-between gap-3 border-violet-500/30 bg-violet-500/5">
        <div className="flex-1 min-w-[220px] space-y-1">
          <Label htmlFor="vc-pass">Client-Side Contacts Passphrase (AES-256-GCM)</Label>
          <Input
            id="vc-pass"
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Never sent to server — decrypts contacts in browser memory"
          />
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" onClick={() => void handleUnlockAll()}>
            <Unlock className="h-3.5 w-3.5" />
            <span>Decrypt Contacts</span>
          </Button>
          {isUnlocked && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setDecryptedMap({});
                setPassphrase('');
              }}
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Lock</span>
            </Button>
          )}
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
          <Users className="h-4 w-4 text-primary" />
          Add AES-GCM Encrypted Vault Contact
        </h2>
        <form onSubmit={(e) => void handleAddContact(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
          <div>
            <Label htmlFor="vc-stub">Unencrypted Stub Label (Non-Secret)</Label>
            <Input
              id="vc-stub"
              value={form.displayStub}
              onChange={(e) => setForm({ ...form, displayStub: e.target.value })}
              placeholder="e.g. ICE Contact #1"
            />
          </div>
          <div>
            <Label htmlFor="vc-name">Full Name (Encrypted) *</Label>
            <Input
              id="vc-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div>
            <Label htmlFor="vc-rel">Relation / Role</Label>
            <Input
              id="vc-rel"
              value={form.relationship}
              onChange={(e) => setForm({ ...form, relationship: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="vc-phone">Phone Number (Encrypted) *</Label>
            <Input
              id="vc-phone"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              required
            />
          </div>
          <div>
            <Label htmlFor="vc-email">Email (Encrypted)</Label>
            <Input
              id="vc-email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="flex items-center pb-2">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={form.emergency}
                onChange={(e) => setForm({ ...form, emergency: e.target.checked })}
                className="accent-primary"
              />
              <span>Emergency / ICE Contact</span>
            </label>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="vc-notes">Secret Notes (Encrypted)</Label>
            <Input
              id="vc-notes"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Doctor extension, insurer desk, backup number..."
            />
          </div>
          <Button type="submit">
            <Plus className="h-4 w-4" />
            Encrypt &amp; Save Contact
          </Button>
        </form>
      </Card>

      {contactsCol.items.length === 0 ? (
        <EmptyState title="No contacts in Vault" description="Add encrypted emergency or key contacts above." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {contactsCol.items.map((row) => {
            const dec = decryptedMap[row.id];
            return (
              <Card key={row.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-foreground">
                        {dec ? dec.name : row.displayStub || row.name}
                      </span>
                      {row.emergency && <Badge tone="danger">ICE</Badge>}
                      {row.isEncrypted ? (
                        <Badge tone={dec ? 'ok' : 'warn'}>
                          {dec ? 'Decrypted' : 'AES-GCM Locked'}
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Legacy</Badge>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {dec ? dec.relationship : row.relationship}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void contactsCol.deleteItem(row.id)}
                    aria-label={`Delete contact ${row.displayStub || row.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </div>

                {dec ? (
                  <div className="rounded bg-muted/40 p-2.5 text-xs space-y-1">
                    <div className="font-mono">Phone: {dec.phone}</div>
                    {dec.email && <div className="font-mono">Email: {dec.email}</div>}
                    {dec.notes && <div className="text-muted-foreground">{dec.notes}</div>}
                  </div>
                ) : !row.isEncrypted && (row.phone || row.email) ? (
                  <div className="rounded bg-amber-500/10 p-2.5 text-xs space-y-1">
                    <div>{row.phone} {row.email ? `· ${row.email}` : ''}</div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        if (passphrase.length < 6) {
                          toast.error('Enter your Vault passphrase above first.');
                          return;
                        }
                        const payload: EncryptedContactPayload = {
                          name: row.name,
                          relationship: row.relationship,
                          phone: row.phone || '',
                          email: row.email || '',
                          emergency: row.emergency,
                          notes: row.notes || '',
                        };
                        const env = await encryptNotePayload(payload, passphrase);
                        await contactsCol.updateItem(row.id, {
                          name: `${row.relationship} (Encrypted)`,
                          displayStub: `${row.relationship} (Encrypted)`,
                          phone: null,
                          email: null,
                          notes: null,
                          isEncrypted: true,
                          encryptedPayload: env,
                        });
                        setDecryptedMap((prev) => ({ ...prev, [row.id]: payload }));
                        toast.success('Upgraded contact to client-side AES-256-GCM encryption.');
                      }}
                    >
                      Encrypt with Passphrase
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Enter passphrase above and click "Decrypt Contacts" to view phone, email, and notes.
                  </p>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

const PasswordGeneratorPanel: React.FC = () => {
  const [opts, setOpts] = useState<PasswordOptions>({
    mode: 'password',
    length: 20,
    uppercase: true,
    lowercase: true,
    digits: true,
    symbols: true,
    wordCount: 5,
    separator: '-',
    capitalizeWords: true,
  });
  const [result, setResult] = useState(() => generateBrowserSecret(opts));
  const [clearCountdown, setClearCountdown] = useState<number | null>(null);
  const clearTimerRef = useRef<number | null>(null);

  const [saveOpen, setSaveOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [savePassphrase, setSavePassphrase] = useState('');
  const [saving, setSaving] = useState(false);

  const regenerate = useCallback(
    (nextOpts: PasswordOptions = opts) => {
      setResult(generateBrowserSecret(nextOpts));
    },
    [opts],
  );

  const clearClipboardNow = useCallback(() => {
    if (clearTimerRef.current !== null) {
      window.clearInterval(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    setClearCountdown(null);
    void navigator.clipboard?.writeText('').catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) {
        window.clearInterval(clearTimerRef.current);
      }
    };
  }, []);

  const handleCopyWithAutoClear = () => {
    void navigator.clipboard.writeText(result.value);
    if (clearTimerRef.current !== null) {
      window.clearInterval(clearTimerRef.current);
    }
    setClearCountdown(CLIPBOARD_CLEAR_SECONDS);
    clearTimerRef.current = window.setInterval(() => {
      setClearCountdown((prev) => {
        if (prev === null || prev <= 1) {
          clearClipboardNow();
          toast.info('Clipboard auto-cleared.');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    toast.success(`Copied — clipboard will auto-clear in ${CLIPBOARD_CLEAR_SECONDS}s.`);
  };

  const handleSaveToVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveTitle.trim()) return;
    if (savePassphrase.length < 6) {
      toast.error('Enter your Vault passphrase (min 6 chars) to encrypt before storing.');
      return;
    }
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const bodyText = `Generated ${opts.mode} (${result.entropyBits}-bit ${result.strengthLabel}):\n\n${result.value}`;
      const envelope = await encryptNotePayload(
        { body: bodyText },
        savePassphrase,
      );
      await syncNoteEntryToPostgres({
        id: generateId(),
        type: 'mixed',
        title: saveTitle.trim(),
        category: 'Credentials',
        tags: ['password-generator', 'credentials'],
        pinned: false,
        colorLabel: 'violet',
        sensitive: true,
        encryptedPayload: envelope,
        body: '',
        archived: false,
        deletedAt: null,
        sortOrder: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      toast.success(`Encrypted & saved "${saveTitle.trim()}" to Vault Notes.`);
      setSaveOpen(false);
      setSaveTitle('');
      setSavePassphrase('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save encrypted secret to Vault.');
    } finally {
      setSaving(false);
    }
  };

  const strengthTone =
    result.strengthLabel === 'Very Strong' || result.strengthLabel === 'Strong'
      ? 'ok'
      : result.strengthLabel === 'Fair'
        ? 'warn'
        : 'danger';

  return (
    <Card className="p-5 max-w-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">
            Client-Side CSPRNG Password &amp; Passphrase Generator
          </h2>
        </div>
        <Badge tone={strengthTone}>
          {result.strengthLabel} · {result.entropyBits} bits
        </Badge>
      </div>

      <p className="text-xs text-muted-foreground">
        Runs 100% inside your browser via <code>crypto.getRandomValues</code> with rejection sampling. Nothing is saved unless you click <strong>Save to Vault</strong> (AES-256-GCM encrypted client-side).
      </p>

      {/* Mode Switch */}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant={opts.mode === 'password' ? 'default' : 'outline'}
          onClick={() => {
            const next = { ...opts, mode: 'password' as const };
            setOpts(next);
            regenerate(next);
          }}
        >
          Random Password
        </Button>
        <Button
          type="button"
          size="sm"
          variant={opts.mode === 'passphrase' ? 'default' : 'outline'}
          onClick={() => {
            const next = { ...opts, mode: 'passphrase' as const };
            setOpts(next);
            regenerate(next);
          }}
        >
          Passphrase (Word List)
        </Button>
      </div>

      {opts.mode === 'password' ? (
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="pw-length">Length ({opts.length} characters)</Label>
            <Input
              id="pw-length"
              type="range"
              min={8}
              max={64}
              value={opts.length}
              onChange={(e) => {
                const next = { ...opts, length: Number(e.target.value) };
                setOpts(next);
                regenerate(next);
              }}
              className="w-full max-w-xs"
            />
          </div>
          <div className="flex flex-wrap gap-4 text-xs">
            {(
              [
                ['uppercase', 'Uppercase (A–Z)'],
                ['lowercase', 'Lowercase (a–z)'],
                ['digits', 'Digits (0–9)'],
                ['symbols', 'Symbols (!@#$…)'],
              ] as const
            ).map(([k, lbl]) => (
              <label key={k} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={opts[k]}
                  onChange={(e) => {
                    const next = { ...opts, [k]: e.target.checked };
                    setOpts(next);
                    regenerate(next);
                  }}
                  className="accent-primary"
                />
                <span>{lbl}</span>
              </label>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <Label htmlFor="pw-words">Words ({opts.wordCount})</Label>
            <Input
              id="pw-words"
              type="range"
              min={3}
              max={10}
              value={opts.wordCount}
              onChange={(e) => {
                const next = { ...opts, wordCount: Number(e.target.value) };
                setOpts(next);
                regenerate(next);
              }}
            />
          </div>
          <div>
            <Label htmlFor="pw-sep">Separator</Label>
            <Select
              id="pw-sep"
              value={opts.separator}
              onChange={(e) => {
                const next = { ...opts, separator: e.target.value as PasswordOptions['separator'] };
                setOpts(next);
                regenerate(next);
              }}
            >
              <option value="-">Hyphen (-)</option>
              <option value="_">Underscore (_)</option>
              <option value=".">Dot (.)</option>
              <option value=" ">Space</option>
            </Select>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={opts.capitalizeWords}
              onChange={(e) => {
                const next = { ...opts, capitalizeWords: e.target.checked };
                setOpts(next);
                regenerate(next);
              }}
              className="accent-primary"
            />
            <span>Capitalize Words</span>
          </label>
        </div>
      )}

      {/* Strength meter */}
      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full transition-all ${
            result.strengthLabel === 'Very Strong'
              ? 'bg-emerald-500 w-full'
              : result.strengthLabel === 'Strong'
                ? 'bg-emerald-500 w-4/5'
                : result.strengthLabel === 'Fair'
                  ? 'bg-amber-500 w-1/2'
                  : 'bg-rose-500 w-1/4'
          }`}
        />
      </div>

      {/* Output & Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          readOnly
          value={result.value}
          aria-label="Generated password"
          className="font-mono text-sm flex-1 min-w-[220px]"
        />
        <Button type="button" variant="outline" size="sm" onClick={() => regenerate()}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Generate</span>
        </Button>
        <Button type="button" size="sm" onClick={handleCopyWithAutoClear}>
          <Copy className="h-3.5 w-3.5" />
          <span>Copy</span>
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setSaveOpen((s) => !s)}>
          <Save className="h-3.5 w-3.5" />
          <span>Save to Vault</span>
        </Button>
      </div>

      {clearCountdown !== null && (
        <div className="flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <span>
            Clipboard auto-clearing in <strong className="font-mono">{clearCountdown}s</strong>
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={clearClipboardNow}>
            Clear Clipboard Now
          </Button>
        </div>
      )}

      {saveOpen && (
        <form onSubmit={(e) => void handleSaveToVault(e)} className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
          <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <span>Encrypt &amp; Save Secret to Vault Notes</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="sv-title">Entry Title *</Label>
              <Input
                id="sv-title"
                value={saveTitle}
                onChange={(e) => setSaveTitle(e.target.value)}
                placeholder="e.g. Cloudflare API Backup Key"
                required
              />
            </div>
            <div>
              <Label htmlFor="sv-pass">Vault Passphrase (AES-GCM) *</Label>
              <Input
                id="sv-pass"
                type="password"
                value={savePassphrase}
                onChange={(e) => setSavePassphrase(e.target.value)}
                placeholder="Minimum 6 characters"
                required
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? 'Encrypting…' : 'Confirm Encrypt & Save'}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSaveOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
};

export const VaultWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveVaultTab(location.search);

  return (
    <ModuleShell moduleId="vault">
      <EmbeddedModuleProvider>
        {activeTab === 'documents' && <DocumentVaultModule />}
        {activeTab === 'notes' && <NotesVaultModule key="notes" defaultViewMode="grid" defaultTypeFilter="all" />}
        {activeTab === 'numbers' && <NotesVaultModule key="numbers" defaultViewMode="numbers" defaultTypeFilter="number" />}
        {activeTab === 'contacts' && <EncryptedContactsPanel />}
        {activeTab === 'password-gen' && <PasswordGeneratorPanel />}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default VaultWorkspace;
