import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  BookOpen,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select } from '../../components/ui/primitives';
import { usePostgresCollection } from '../../hooks/usePostgresCollection';
import { apiFetch } from '../../lib/csrf-client';
import { decryptString, encryptString, type EncryptedEnvelope } from '../../lib/crypto';
import { computeCertificationSummary } from '../../lib/engines/professionalModulesEngine';
import { formatINR } from '../../lib/utils';

interface CertificationRow {
  id: string;
  name: string;
  issuer: string;
  credentialIdMasked?: string | null;
  credentialIdEncrypted?: EncryptedEnvelope | null;
  issuedDate?: string | null;
  expiryDate?: string | null;
  requiredCpeCredits: number | string;
  renewalCostInr: number | string;
  renewalNotes?: string | null;
  linkedLearnDeckIds?: string[];
  status: string;
}

interface CpeEntryRow {
  id: string;
  certificationId?: string | null;
  certificationName: string;
  provider: string;
  activityTitle: string;
  cpeCredits: number | string;
  requiredTotalCpe?: number | string;
  earnedDate: string;
  renewalDate?: string | null;
  status: string;
}

interface LearnDeckOption {
  id: string;
  title: string;
  topic?: string;
}

export const CertificationsCpeWorkspace: React.FC = () => {
  const [tab, setTab] = useState<'certs' | 'cpe'>('certs');
  const certsCol = usePostgresCollection<CertificationRow>('certifications-held', { pageSize: 100 });
  const cpeCol = usePostgresCollection<CpeEntryRow>('certifications-cpe', { pageSize: 200 });

  const [passphrase, setPassphrase] = useState('');
  const [revealedIds, setRevealedIds] = useState<Record<string, string>>({});
  const [learnDecks, setLearnDecks] = useState<LearnDeckOption[]>([]);

  const loadLearnDecks = useCallback(async () => {
    try {
      const res = await apiFetch('/api/learn-custom-decks?pageSize=100');
      if (!res.ok) return;
      const json = (await res.json()) as { items?: Array<Record<string, unknown>> };
      setLearnDecks(
        (json.items ?? []).map((d) => ({
          id: String(d.id),
          title: String(d.title ?? 'Study Deck'),
          topic: d.topic ? String(d.topic) : undefined,
        })),
      );
    } catch {
      // Ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadLearnDecks();
  }, [loadLearnDecks]);

  const [certForm, setCertForm] = useState({
    name: '',
    issuer: 'ISC2',
    credentialIdPlain: '',
    issuedDate: '',
    expiryDate: '',
    requiredCpeCredits: '40',
    renewalCostInr: '12000',
    renewalNotes: '',
    linkedLearnDeckIds: [] as string[],
  });

  const [cpeForm, setCpeForm] = useState({
    certificationId: '',
    certificationName: '',
    provider: 'ISC2',
    activityTitle: '',
    cpeCredits: '2',
    earnedDate: new Date().toISOString().slice(0, 10),
    status: 'verified',
  });

  const summaries = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeCertificationSummary>>();
    for (const c of certsCol.items) {
      map.set(c.id, computeCertificationSummary(c, cpeCol.items));
    }
    return map;
  }, [certsCol.items, cpeCol.items]);

  const totalRenewalCostInr = useMemo(
    () => certsCol.items.reduce((s, c) => s + Number(c.renewalCostInr || 0), 0),
    [certsCol.items],
  );

  const totalVerifiedCredits = useMemo(
    () => cpeCol.items.filter((e) => e.status === 'verified').reduce((s, e) => s + Number(e.cpeCredits || 0), 0),
    [cpeCol.items],
  );

  const handleCreateCert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!certForm.name.trim()) return toast.error('Certification name is required.');

    let encrypted: EncryptedEnvelope | null = null;
    let masked: string | null = null;
    if (certForm.credentialIdPlain.trim()) {
      if (passphrase.trim().length < 4) {
        return toast.error('Enter a local encryption passphrase (4+ chars) to encrypt the Credential ID in-browser.');
      }
      const raw = certForm.credentialIdPlain.trim();
      encrypted = await encryptString(raw, passphrase.trim());
      masked = raw.length > 4 ? `****${raw.slice(-4)}` : '****';
    }

    await certsCol.createItem({
      name: certForm.name.trim(),
      issuer: certForm.issuer.trim() || 'Issuer',
      credentialIdMasked: masked,
      credentialIdEncrypted: encrypted,
      issuedDate: certForm.issuedDate || null,
      expiryDate: certForm.expiryDate || null,
      requiredCpeCredits: Number(certForm.requiredCpeCredits || 40),
      renewalCostInr: Number(certForm.renewalCostInr || 0),
      renewalNotes: certForm.renewalNotes.trim() || null,
      linkedLearnDeckIds: certForm.linkedLearnDeckIds,
      status: 'active',
    });

    setCertForm({
      name: '',
      issuer: 'ISC2',
      credentialIdPlain: '',
      issuedDate: '',
      expiryDate: '',
      requiredCpeCredits: '40',
      renewalCostInr: '12000',
      renewalNotes: '',
      linkedLearnDeckIds: [],
    });
    toast.success('Certification saved (Credential ID encrypted in browser).');
  };

  const handleRevealCredentialId = async (cert: CertificationRow) => {
    if (revealedIds[cert.id]) {
      setRevealedIds((prev) => {
        const next = { ...prev };
        delete next[cert.id];
        return next;
      });
      return;
    }
    if (!cert.credentialIdEncrypted) return toast.message('No encrypted Credential ID stored.');
    if (passphrase.trim().length < 4) return toast.error('Enter your encryption passphrase above to decrypt.');
    try {
      const plain = await decryptString(cert.credentialIdEncrypted, passphrase.trim());
      setRevealedIds((prev) => ({ ...prev, [cert.id]: plain }));
    } catch {
      toast.error('Decryption failed. Check your passphrase.');
    }
  };

  const handleCreateCpe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cpeForm.activityTitle.trim()) return toast.error('CPE activity title is required.');
    const linked = certsCol.items.find((c) => c.id === cpeForm.certificationId);
    await cpeCol.createItem({
      certificationId: linked?.id ?? null,
      certificationName: linked?.name ?? (cpeForm.certificationName.trim() || 'General Certification'),
      provider: linked?.issuer ?? (cpeForm.provider.trim() || 'Provider'),
      activityTitle: cpeForm.activityTitle.trim(),
      cpeCredits: Number(cpeForm.cpeCredits || 1),
      requiredTotalCpe: Number(linked?.requiredCpeCredits ?? 40),
      earnedDate: cpeForm.earnedDate,
      renewalDate: linked?.expiryDate ?? null,
      status: cpeForm.status,
    });
    setCpeForm((prev) => ({ ...prev, activityTitle: '', cpeCredits: '2' }));
    toast.success('CPE credit logged.');
  };

  return (
    <ModuleShell moduleId="certifications-cpe">
      <div className="space-y-5">
        {/* Encryption Passphrase Bar */}
        <Card className="p-3.5 border-primary/20 bg-primary/5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <KeyRound className="h-4 w-4 text-primary" />
            <div>
              <div className="font-semibold text-foreground">Browser Credential ID Encryption (AES-256-GCM)</div>
              <div className="text-muted-foreground">
                Credential IDs are encrypted locally before saving; only a masked suffix is stored in plaintext.
              </div>
            </div>
          </div>
          <Input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Local encryption passphrase..."
            className="w-64"
          />
        </Card>

        {/* KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card className="p-3">
            <div className="text-[11px] text-muted-foreground">Certifications Held</div>
            <div className="text-lg font-semibold tabular-nums">{certsCol.items.length}</div>
          </Card>
          <Card className="p-3">
            <div className="text-[11px] text-muted-foreground">Verified CPE Credits</div>
            <div className="text-lg font-semibold tabular-nums">{totalVerifiedCredits.toFixed(1)}</div>
          </Card>
          <Card className="p-3">
            <div className="text-[11px] text-muted-foreground">Expiring (&le;90d)</div>
            <div className="text-lg font-semibold tabular-nums text-amber-600">
              {Array.from(summaries.values()).filter((s) => s.computedStatus === 'expiring_soon' || s.computedStatus === 'expired').length}
            </div>
          </Card>
          <Card className="p-3">
            <div className="text-[11px] text-muted-foreground">Total Renewal Cost</div>
            <div className="text-lg font-semibold tabular-nums">{formatINR(totalRenewalCostInr)}</div>
          </Card>
        </div>

        <div className="flex gap-2 border-b border-border pb-2">
          <Button type="button" size="sm" variant={tab === 'certs' ? 'default' : 'outline'} onClick={() => setTab('certs')}>
            Certifications Held ({certsCol.items.length})
          </Button>
          <Button type="button" size="sm" variant={tab === 'cpe' ? 'default' : 'outline'} onClick={() => setTab('cpe')}>
            CPE Credits Log ({cpeCol.items.length})
          </Button>
        </div>

        {tab === 'certs' && (
          <div className="space-y-4">
            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Add Certification</h3>
              <form onSubmit={(e) => void handleCreateCert(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <Label>Certification Name</Label>
                  <Input
                    value={certForm.name}
                    onChange={(e) => setCertForm({ ...certForm, name: e.target.value })}
                    placeholder="CISSP / AWS SAP / CKA"
                    required
                  />
                </div>
                <div>
                  <Label>Issuer</Label>
                  <Input
                    value={certForm.issuer}
                    onChange={(e) => setCertForm({ ...certForm, issuer: e.target.value })}
                    placeholder="ISC2 / AWS / CNCF"
                  />
                </div>
                <div>
                  <Label>Credential ID (Encrypted in Browser)</Label>
                  <Input
                    value={certForm.credentialIdPlain}
                    onChange={(e) => setCertForm({ ...certForm, credentialIdPlain: e.target.value })}
                    placeholder="Encrypted with passphrase above"
                  />
                </div>
                <div>
                  <Label>Required CPE Credits</Label>
                  <Input
                    type="number"
                    value={certForm.requiredCpeCredits}
                    onChange={(e) => setCertForm({ ...certForm, requiredCpeCredits: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Issued Date</Label>
                  <Input type="date" value={certForm.issuedDate} onChange={(e) => setCertForm({ ...certForm, issuedDate: e.target.value })} />
                </div>
                <div>
                  <Label>Expiry / Renewal Date</Label>
                  <Input type="date" value={certForm.expiryDate} onChange={(e) => setCertForm({ ...certForm, expiryDate: e.target.value })} />
                </div>
                <div>
                  <Label>Renewal Cost (INR)</Label>
                  <Input
                    type="number"
                    value={certForm.renewalCostInr}
                    onChange={(e) => setCertForm({ ...certForm, renewalCostInr: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Link Learn Study Deck</Label>
                  <Select
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val && !certForm.linkedLearnDeckIds.includes(val)) {
                        setCertForm({ ...certForm, linkedLearnDeckIds: [...certForm.linkedLearnDeckIds, val] });
                      }
                    }}
                  >
                    <option value="">Attach Learn Deck...</option>
                    {learnDecks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                  <Button type="submit" size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    <span>Save Certification</span>
                  </Button>
                </div>
              </form>
            </Card>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {certsCol.items.map((cert) => {
                const s = summaries.get(cert.id);
                const revealed = revealedIds[cert.id];
                return (
                  <Card key={cert.id} className="p-4 space-y-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <Award className="h-4 w-4 text-primary" />
                          <span className="text-sm font-semibold text-foreground">{cert.name}</span>
                        </div>
                        <div className="text-muted-foreground mt-0.5">
                          {cert.issuer} · Issued {cert.issuedDate ? String(cert.issuedDate).slice(0, 10) : '—'} · Expires{' '}
                          {cert.expiryDate ? String(cert.expiryDate).slice(0, 10) : '—'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge
                          tone={
                            s?.computedStatus === 'expired'
                              ? 'danger'
                              : s?.computedStatus === 'expiring_soon'
                                ? 'warn'
                                : 'ok'
                          }
                        >
                          {s?.daysUntilExpiry !== null && s?.daysUntilExpiry !== undefined
                            ? s.daysUntilExpiry < 0
                              ? `Expired ${Math.abs(s.daysUntilExpiry)}d ago`
                              : `${s.daysUntilExpiry}d left`
                            : cert.status}
                        </Badge>
                        <Button type="button" size="sm" variant="ghost" onClick={() => void certsCol.deleteItem(cert.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>

                    {/* Encrypted Credential ID */}
                    <div className="flex items-center justify-between rounded bg-muted/40 px-2.5 py-1.5">
                      <span className="font-mono">
                        ID: {revealed ? revealed : cert.credentialIdMasked || 'Not set'}
                      </span>
                      {cert.credentialIdEncrypted && (
                        <Button type="button" size="sm" variant="ghost" className="h-6 px-2" onClick={() => void handleRevealCredentialId(cert)}>
                          {revealed ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                          <span>{revealed ? 'Hide' : 'Decrypt'}</span>
                        </Button>
                      )}
                    </div>

                    {/* CPE Progress */}
                    {s && (
                      <div className="space-y-1">
                        <div className="flex justify-between tabular-nums">
                          <span className="text-muted-foreground">
                            CPE Progress: {s.earnedVerifiedCredits} / {s.requiredCredits} credits
                          </span>
                          <span className="font-semibold">{s.completionPct}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-muted overflow-hidden">
                          <div className="h-full bg-emerald-500 transition-all" style={{ width: `${s.completionPct}%` }} />
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground pt-1 border-t border-border">
                      <span>Renewal Cost: {formatINR(Number(cert.renewalCostInr || 0))}</span>
                      <div className="flex flex-wrap items-center gap-2">
                        {(cert.linkedLearnDeckIds ?? []).map((deckId) => {
                          const deck = learnDecks.find((d) => d.id === deckId);
                          return (
                            <Link
                              key={deckId}
                              to={`/personal/plan-learn/learn?tab=custom&deck=${deckId}`}
                              className="inline-flex items-center gap-1 text-primary hover:underline"
                            >
                              <BookOpen className="h-3 w-3" />
                              <span>{deck?.title ?? 'Learn Deck'}</span>
                            </Link>
                          );
                        })}
                        <Link to="/personal/plan-learn/learn?tab=certifications" className="text-primary hover:underline">
                          Open Learn →
                        </Link>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'cpe' && (
          <div className="space-y-4">
            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Log CPE / Continuing Education Activity</h3>
              <form onSubmit={(e) => void handleCreateCpe(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <Select
                  value={cpeForm.certificationId}
                  onChange={(e) => setCpeForm({ ...cpeForm, certificationId: e.target.value })}
                >
                  <option value="">Select Certification...</option>
                  {certsCol.items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.issuer})
                    </option>
                  ))}
                </Select>
                <Input
                  value={cpeForm.activityTitle}
                  onChange={(e) => setCpeForm({ ...cpeForm, activityTitle: e.target.value })}
                  placeholder="Conference / Lab / Webinar Title"
                  required
                />
                <Input
                  type="number"
                  step="0.5"
                  value={cpeForm.cpeCredits}
                  onChange={(e) => setCpeForm({ ...cpeForm, cpeCredits: e.target.value })}
                  placeholder="Credits"
                  required
                />
                <Input
                  type="date"
                  value={cpeForm.earnedDate}
                  onChange={(e) => setCpeForm({ ...cpeForm, earnedDate: e.target.value })}
                  required
                />
                <Button type="submit" size="sm">
                  <Plus className="h-3.5 w-3.5" />
                  <span>Log Credit</span>
                </Button>
              </form>
            </Card>

            <Card className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Certification</th>
                    <th className="px-3 py-2">Activity</th>
                    <th className="px-3 py-2">Credits</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {cpeCol.items.map((row) => (
                    <tr key={row.id} className="hover:bg-muted/20">
                      <td className="px-3 py-2 font-mono">{String(row.earnedDate).slice(0, 10)}</td>
                      <td className="px-3 py-2 font-medium">{row.certificationName}</td>
                      <td className="px-3 py-2">{row.activityTitle}</td>
                      <td className="px-3 py-2 font-mono font-semibold">{Number(row.cpeCredits).toFixed(1)}</td>
                      <td className="px-3 py-2">
                        <Badge tone={row.status === 'verified' ? 'ok' : 'neutral'}>{row.status}</Badge>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button type="button" size="sm" variant="ghost" onClick={() => void cpeCol.deleteItem(row.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        )}
      </div>
    </ModuleShell>
  );
};

export default CertificationsCpeWorkspace;
