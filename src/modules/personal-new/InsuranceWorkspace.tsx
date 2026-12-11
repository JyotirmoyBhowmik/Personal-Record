import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Plus,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  Select,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection, type DbCollectionItem } from '../../hooks/useDbModuleCollection';
import {
  decryptString,
  encryptString,
  type EncryptedEnvelope,
} from '../../lib/crypto';
import {
  annualizePremiumInr,
  computeInsuranceSummary,
  daysUntilDate,
  maskSensitiveIdentifier,
} from '../../lib/engines/personalModulesEngine';
import { formatINR } from '../../lib/utils';

interface InsurancePolicyRow extends DbCollectionItem {
  policyType: string;
  insurer: string;
  policyNumber?: string | null;
  policyNumberEncrypted?: EncryptedEnvelope | null;
  holderName?: string | null;
  sumAssured: number | string;
  premiumAmount: number | string;
  premiumFrequency: string;
  startDate?: string | null;
  renewalDate?: string | null;
  gracePeriodDays: number;
  nomineeName?: string | null;
  agentContact?: string | null;
  documentIds: string[];
  status: string;
}

interface InsuranceClaimRow extends DbCollectionItem {
  policyId?: string | null;
  claimNumber?: string | null;
  incidentDate: string;
  claimedAmount: number | string;
  settledAmount: number | string;
  status: string;
  notes?: string | null;
  documentIds: string[];
}

interface VaultDocSummary extends DbCollectionItem {
  title: string;
  docCategory?: string;
  expiryDate?: string | null;
}

const POLICY_TYPES = [
  { value: 'life', label: 'Life' },
  { value: 'term', label: 'Term Life' },
  { value: 'health', label: 'Health' },
  { value: 'motor', label: 'Motor' },
  { value: 'home', label: 'Home' },
  { value: 'travel', label: 'Travel' },
  { value: 'other', label: 'Other' },
];

const PREMIUM_FREQUENCIES = [
  { value: 'annual', label: 'Annual' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'one_time', label: 'One-Time' },
];

const POLICY_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'lapsed', label: 'Lapsed' },
  { value: 'expired', label: 'Expired' },
  { value: 'claimed', label: 'Claimed' },
];

const CLAIM_STATUSES = [
  { value: 'submitted', label: 'Submitted' },
  { value: 'in_review', label: 'In Review' },
  { value: 'approved', label: 'Approved' },
  { value: 'settled', label: 'Settled' },
  { value: 'rejected', label: 'Rejected' },
];

type InsuranceTab = 'policies' | 'claims' | 'cover-gap';

export const InsuranceWorkspace: React.FC = () => {
  const [tab, setTab] = useState<InsuranceTab>('policies');
  const [passphrase, setPassphrase] = useState('');
  const [revealedNumbers, setRevealedNumbers] = useState<Record<string, string>>({});

  const policiesCol = useDbModuleCollection<InsurancePolicyRow>({
    moduleId: 'insurance',
    apiSlug: 'insurance',
  });
  const claimsCol = useDbModuleCollection<InsuranceClaimRow>({
    moduleId: 'insurance-claims',
    apiSlug: 'insurance-claims',
  });
  const vaultDocsCol = useDbModuleCollection<VaultDocSummary>({
    moduleId: 'document-vault',
    apiSlug: 'document-vault',
  });

  // Policy form state
  const [showPolicyForm, setShowPolicyForm] = useState(false);
  const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
  const [policyType, setPolicyType] = useState('health');
  const [insurer, setInsurer] = useState('');
  const [policyNumberPlain, setPolicyNumberPlain] = useState('');
  const [holderName, setHolderName] = useState('');
  const [sumAssured, setSumAssured] = useState('');
  const [premiumAmount, setPremiumAmount] = useState('');
  const [premiumFrequency, setPremiumFrequency] = useState('annual');
  const [startDate, setStartDate] = useState('');
  const [renewalDate, setRenewalDate] = useState('');
  const [nomineeName, setNomineeName] = useState('');
  const [agentContact, setAgentContact] = useState('');
  const [policyStatus, setPolicyStatus] = useState('active');
  const [policyDocIds, setPolicyDocIds] = useState<string[]>([]);
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Claim form state
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [claimPolicyId, setClaimPolicyId] = useState('');
  const [claimNumber, setClaimNumber] = useState('');
  const [incidentDate, setIncidentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [claimedAmount, setClaimedAmount] = useState('');
  const [settledAmount, setSettledAmount] = useState('');
  const [claimStatus, setClaimStatus] = useState('submitted');
  const [claimNotes, setClaimNotes] = useState('');
  const [claimDocIds, setClaimDocIds] = useState<string[]>([]);
  const [savingClaim, setSavingClaim] = useState(false);

  const summary = useMemo(() => computeInsuranceSummary(policiesCol.items), [policiesCol.items]);
  const policyById = useMemo(
    () => new Map(policiesCol.items.map((p) => [p.id, p])),
    [policiesCol.items],
  );
  const vaultDocById = useMemo(
    () => new Map(vaultDocsCol.items.map((d) => [d.id, d])),
    [vaultDocsCol.items],
  );

  const resetPolicyForm = () => {
    setEditingPolicyId(null);
    setPolicyType('health');
    setInsurer('');
    setPolicyNumberPlain('');
    setHolderName('');
    setSumAssured('');
    setPremiumAmount('');
    setPremiumFrequency('annual');
    setStartDate('');
    setRenewalDate('');
    setNomineeName('');
    setAgentContact('');
    setPolicyStatus('active');
    setPolicyDocIds([]);
    setShowPolicyForm(false);
  };

  const openEditPolicy = (p: InsurancePolicyRow) => {
    setEditingPolicyId(p.id);
    setPolicyType(p.policyType === 'term_life' ? 'term' : p.policyType || 'health');
    setInsurer(p.insurer || '');
    setPolicyNumberPlain(revealedNumbers[p.id] || '');
    setHolderName(p.holderName || '');
    setSumAssured(String(p.sumAssured ?? ''));
    setPremiumAmount(String(p.premiumAmount ?? ''));
    setPremiumFrequency(p.premiumFrequency || 'annual');
    setStartDate(p.startDate ? p.startDate.slice(0, 10) : '');
    setRenewalDate(p.renewalDate ? p.renewalDate.slice(0, 10) : '');
    setNomineeName(p.nomineeName || '');
    setAgentContact(p.agentContact || '');
    setPolicyStatus(p.status || 'active');
    setPolicyDocIds(Array.isArray(p.documentIds) ? p.documentIds : []);
    setShowPolicyForm(true);
  };

  const toggleDocSelection = (
    docId: string,
    list: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>,
  ) => {
    setter(list.includes(docId) ? list.filter((id) => id !== docId) : [...list, docId]);
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!insurer.trim()) {
      toast.error('Insurer name is required.');
      return;
    }

    const existing = editingPolicyId ? policyById.get(editingPolicyId) : undefined;
    let encryptedEnvelope: EncryptedEnvelope | null = existing?.policyNumberEncrypted ?? null;
    let maskedPolicyNumber: string | null = existing?.policyNumber ?? null;

    if (policyNumberPlain.trim()) {
      if (passphrase.trim().length < 4) {
        toast.error('Enter your local encryption passphrase (4+ chars) to encrypt the policy number in-browser.');
        return;
      }
      encryptedEnvelope = await encryptString(policyNumberPlain.trim(), passphrase.trim());
      maskedPolicyNumber = maskSensitiveIdentifier(policyNumberPlain.trim(), 4);
    }

    setSavingPolicy(true);
    try {
      const payload = {
        policyType,
        insurer: insurer.trim(),
        policyNumber: maskedPolicyNumber,
        policyNumberEncrypted: encryptedEnvelope,
        holderName: holderName.trim() || null,
        sumAssured: Number(sumAssured) || 0,
        premiumAmount: Number(premiumAmount) || 0,
        premiumFrequency,
        startDate: startDate || null,
        renewalDate: renewalDate || null,
        gracePeriodDays: 30,
        nomineeName: nomineeName.trim() || null,
        agentContact: agentContact.trim() || null,
        documentIds: policyDocIds,
        status: policyStatus,
      };
      if (editingPolicyId) {
        await policiesCol.updateItem(editingPolicyId, payload);
        toast.success('Policy updated.');
      } else {
        await policiesCol.createItem(payload);
        toast.success('Policy saved.');
      }
      resetPolicyForm();
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleToggleRevealPolicyNumber = async (p: InsurancePolicyRow) => {
    if (revealedNumbers[p.id]) {
      setRevealedNumbers((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      return;
    }
    if (!p.policyNumberEncrypted) {
      toast.message('No encrypted policy number stored on this policy.');
      return;
    }
    if (passphrase.trim().length < 4) {
      toast.error('Enter your encryption passphrase in the bar above to decrypt policy numbers.');
      return;
    }
    try {
      const plain = await decryptString(p.policyNumberEncrypted, passphrase.trim());
      setRevealedNumbers((prev) => ({ ...prev, [p.id]: plain }));
    } catch {
      toast.error('Could not decrypt policy number. Check your passphrase.');
    }
  };

  const handleSaveClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingClaim(true);
    try {
      await claimsCol.createItem({
        policyId: claimPolicyId || null,
        claimNumber: claimNumber.trim() || null,
        incidentDate,
        claimedAmount: Number(claimedAmount) || 0,
        settledAmount: Number(settledAmount) || 0,
        status: claimStatus,
        notes: claimNotes.trim() || null,
        documentIds: claimDocIds,
      });
      toast.success('Insurance claim logged.');
      setShowClaimForm(false);
      setClaimPolicyId('');
      setClaimNumber('');
      setClaimedAmount('');
      setSettledAmount('');
      setClaimStatus('submitted');
      setClaimNotes('');
      setClaimDocIds([]);
    } finally {
      setSavingClaim(false);
    }
  };

  const totalClaimsSettled = useMemo(
    () => claimsCol.items.reduce((sum, c) => sum + (Number(c.settledAmount) || 0), 0),
    [claimsCol.items],
  );

  return (
    <ModuleShell
      moduleId="insurance"
      actions={
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => {
              if (tab === 'claims') {
                setShowClaimForm((v) => !v);
              } else {
                setTab('policies');
                setShowPolicyForm((v) => !v);
              }
            }}
          >
            <Plus className="h-4 w-4" />
            {tab === 'claims' ? 'Log Claim' : 'Add Policy'}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Encryption Passphrase Bar (In-memory only) */}
        <Card className="p-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
            <div className="flex items-center gap-2.5 text-sm">
              <KeyRound className="h-4 w-4 text-primary shrink-0" />
              <div>
                <p className="font-medium text-foreground">Browser field encryption (AES-256-GCM)</p>
                <p className="text-xs text-muted-foreground">
                  Policy numbers are encrypted in your browser before saving; only a masked suffix is stored in plaintext. Passphrase stays in memory only.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Encryption passphrase..."
                className="w-52 h-9"
              />
              {passphrase && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPassphrase('');
                    setRevealedNumbers({});
                  }}
                >
                  Lock
                </Button>
              )}
            </div>
          </div>
        </Card>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Annualised Premium</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-foreground">
              {formatINR(summary.annualPremiumTotalInr)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {summary.activePolicyCount} active policies
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Total Active Cover</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-foreground">
              {formatINR(summary.activeCoverTotalInr)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Combined sum assured</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Renewals (≤ 60d)</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-foreground">
              {summary.renewalAlerts.length}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Alerts at 60 · 30 · 7 days</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Cover-Gap Checklist</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-foreground">
              {summary.gapsCount === 0 ? 'Covered' : `${summary.gapsCount} gap${summary.gapsCount > 1 ? 's' : ''}`}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Claims settled: {formatINR(totalClaimsSettled)}
            </p>
          </Card>
        </div>

        {/* 60 / 30 / 7-day Renewal Alert Strip */}
        {summary.renewalAlerts.length > 0 && (
          <Card className="p-4 border-amber-500/40 bg-amber-500/5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">Upcoming Insurance Renewals (60 / 30 / 7 days)</p>
                <div className="mt-2 space-y-1">
                  {summary.renewalAlerts.map((alert) => (
                    <div
                      key={alert.policyId}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
                    >
                      <span className="font-medium text-foreground">
                        {alert.insurer} · {alert.policyType}
                      </span>
                      <span className="tabular-nums font-mono">
                        Due {alert.renewalDate} ·{' '}
                        {alert.daysLeft < 0
                          ? `Overdue by ${Math.abs(alert.daysLeft)}d`
                          : alert.daysLeft === 0
                            ? 'Due today'
                            : `${alert.daysLeft}d left (${alert.tier})`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Card>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            value={tab}
            onChange={setTab}
            options={[
              { value: 'policies', label: `Policies (${policiesCol.items.length})` },
              { value: 'claims', label: `Claims Log (${claimsCol.items.length})` },
              { value: 'cover-gap', label: 'Cover-Gap Checklist' },
            ]}
          />
        </div>

        {/* Policies Tab */}
        {tab === 'policies' && (
          <div className="space-y-4">
            {showPolicyForm && (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    {editingPolicyId ? 'Edit Policy' : 'Add Insurance Policy'}
                  </h3>
                  <Button size="icon" variant="ghost" onClick={resetPolicyForm}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <form onSubmit={handleSavePolicy} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Policy Type</Label>
                    <Select value={policyType} onChange={(e) => setPolicyType(e.target.value)}>
                      {POLICY_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Insurer *</Label>
                    <Input
                      required
                      value={insurer}
                      onChange={(e) => setInsurer(e.target.value)}
                      placeholder="HDFC ERGO, LIC, ICICI Lombard..."
                    />
                  </div>
                  <div>
                    <Label>Policy Number (Browser-Encrypted)</Label>
                    <Input
                      value={policyNumberPlain}
                      onChange={(e) => setPolicyNumberPlain(e.target.value)}
                      placeholder={editingPolicyId ? 'Leave blank to keep existing' : 'Encrypted before upload'}
                    />
                  </div>
                  <div>
                    <Label>Policy Holder</Label>
                    <Input value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder="Self / Family floater" />
                  </div>
                  <div>
                    <Label>Sum Assured (₹)</Label>
                    <Input type="number" min="0" value={sumAssured} onChange={(e) => setSumAssured(e.target.value)} placeholder="1000000" />
                  </div>
                  <div>
                    <Label>Premium Amount (₹)</Label>
                    <Input type="number" min="0" value={premiumAmount} onChange={(e) => setPremiumAmount(e.target.value)} placeholder="24000" />
                  </div>
                  <div>
                    <Label>Premium Frequency</Label>
                    <Select value={premiumFrequency} onChange={(e) => setPremiumFrequency(e.target.value)}>
                      {PREMIUM_FREQUENCIES.map((f) => (
                        <option key={f.value} value={f.value}>{f.label}</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Start Date</Label>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Renewal Date</Label>
                    <Input type="date" value={renewalDate} onChange={(e) => setRenewalDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Nominee</Label>
                    <Input value={nomineeName} onChange={(e) => setNomineeName(e.target.value)} placeholder="Nominee full name" />
                  </div>
                  <div>
                    <Label>Agent / Support Contact</Label>
                    <Input value={agentContact} onChange={(e) => setAgentContact(e.target.value)} placeholder="Name · phone or email" />
                  </div>
                  <div>
                    <Label>Status</Label>
                    <Select value={policyStatus} onChange={(e) => setPolicyStatus(e.target.value)}>
                      {POLICY_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>{s.label}</option>
                      ))}
                    </Select>
                  </div>
                  {vaultDocsCol.items.length > 0 && (
                    <div className="md:col-span-3">
                      <Label>Linked Vault Documents</Label>
                      <div className="flex flex-wrap gap-2">
                        {vaultDocsCol.items.map((doc) => {
                          const selected = policyDocIds.includes(doc.id);
                          return (
                            <button
                              key={doc.id}
                              type="button"
                              onClick={() => toggleDocSelection(doc.id, policyDocIds, setPolicyDocIds)}
                              className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                                selected
                                  ? 'border-primary bg-primary/10 text-foreground font-medium'
                                  : 'border-border text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              {doc.title}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={resetPolicyForm}>Cancel</Button>
                    <Button type="submit" disabled={savingPolicy}>
                      {savingPolicy ? 'Encrypting & Saving...' : editingPolicyId ? 'Update Policy' : 'Save Policy'}
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            {policiesCol.items.length === 0 ? (
              <EmptyState
                title="No insurance policies recorded"
                description="Track term life, health, motor, home, and travel policies with encrypted policy numbers and 60/30/7-day renewal alerts."
                actionLabel="Add First Policy"
                onAction={() => setShowPolicyForm(true)}
              />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {policiesCol.items.map((p) => {
                  const days = daysUntilDate(p.renewalDate);
                  const annualized = annualizePremiumInr(Number(p.premiumAmount) || 0, p.premiumFrequency);
                  const revealed = revealedNumbers[p.id];
                  const linkedDocs = (p.documentIds || [])
                    .map((id) => vaultDocById.get(id))
                    .filter((d): d is VaultDocSummary => Boolean(d));

                  return (
                    <div key={p.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">{p.insurer}</span>
                          <span className="text-xs text-muted-foreground">
                            {p.policyType.replace('_', ' ')} · {p.status}
                          </span>
                          {p.holderName && (
                            <span className="text-xs text-muted-foreground">· Holder: {p.holderName}</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="tabular-nums font-mono">
                            Policy #{revealed || p.policyNumber || 'Not set'}
                          </span>
                          {p.policyNumberEncrypted && (
                            <button
                              type="button"
                              onClick={() => void handleToggleRevealPolicyNumber(p)}
                              className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                            >
                              {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              {revealed ? 'Hide' : 'Decrypt'}
                            </button>
                          )}
                          {p.startDate && <span>Start: {p.startDate.slice(0, 10)}</span>}
                          {p.renewalDate && (
                            <span className={days !== null && days <= 30 ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}>
                              Renewal: {p.renewalDate.slice(0, 10)}
                              {days !== null ? ` (${days < 0 ? `${Math.abs(days)}d overdue` : `${days}d`})` : ''}
                            </span>
                          )}
                          {p.nomineeName && <span>Nominee: {p.nomineeName}</span>}
                          {p.agentContact && <span>Agent: {p.agentContact}</span>}
                        </div>
                        {linkedDocs.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground pt-0.5">
                            <FileText className="h-3.5 w-3.5" />
                            <span>Docs: {linkedDocs.map((d) => d.title).join(', ')}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-right">
                          <p className="text-sm font-semibold tabular-nums font-mono text-foreground">
                            {formatINR(Number(p.sumAssured) || 0)}
                          </p>
                          <p className="text-xs text-muted-foreground tabular-nums font-mono">
                            {formatINR(Number(p.premiumAmount) || 0)} / {p.premiumFrequency}
                            {p.premiumFrequency !== 'annual' && p.premiumFrequency !== 'one_time'
                              ? ` (${formatINR(annualized)}/yr)`
                              : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button size="sm" variant="outline" onClick={() => openEditPolicy(p)}>
                            Edit
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Delete policy"
                            onClick={() => void policiesCol.deleteItem(p.id)}
                          >
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </Card>
            )}
          </div>
        )}

        {/* Claims Tab */}
        {tab === 'claims' && (
          <div className="space-y-4">
            {showClaimForm && (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-foreground">Log Insurance Claim</h3>
                  <Button size="icon" variant="ghost" onClick={() => setShowClaimForm(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <form onSubmit={handleSaveClaim} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Policy</Label>
                    <Select value={claimPolicyId} onChange={(e) => setClaimPolicyId(e.target.value)}>
                      <option value="">Select policy...</option>
                      {policiesCol.items.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.insurer} ({p.policyType})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Claim Reference #</Label>
                    <Input value={claimNumber} onChange={(e) => setClaimNumber(e.target.value)} placeholder="CLM-2026-001" />
                  </div>
                  <div>
                    <Label>Claim / Incident Date *</Label>
                    <Input type="date" required value={incidentDate} onChange={(e) => setIncidentDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Claimed Amount (₹)</Label>
                    <Input type="number" min="0" value={claimedAmount} onChange={(e) => setClaimedAmount(e.target.value)} />
                  </div>
                  <div>
                    <Label>Settled Amount (₹)</Label>
                    <Input type="number" min="0" value={settledAmount} onChange={(e) => setSettledAmount(e.target.value)} />
                  </div>
                  <div>
                    <Label>Status</Label>
                    <Select value={claimStatus} onChange={(e) => setClaimStatus(e.target.value)}>
                      {CLAIM_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>{s.label}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="md:col-span-3">
                    <Label>Notes</Label>
                    <Textarea value={claimNotes} onChange={(e) => setClaimNotes(e.target.value)} placeholder="Hospital / garage / TPA details..." />
                  </div>
                  {vaultDocsCol.items.length > 0 && (
                    <div className="md:col-span-3">
                      <Label>Supporting Vault Documents</Label>
                      <div className="flex flex-wrap gap-2">
                        {vaultDocsCol.items.map((doc) => {
                          const selected = claimDocIds.includes(doc.id);
                          return (
                            <button
                              key={doc.id}
                              type="button"
                              onClick={() => toggleDocSelection(doc.id, claimDocIds, setClaimDocIds)}
                              className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                                selected
                                  ? 'border-primary bg-primary/10 text-foreground font-medium'
                                  : 'border-border text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              {doc.title}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowClaimForm(false)}>Cancel</Button>
                    <Button type="submit" disabled={savingClaim}>Save Claim</Button>
                  </div>
                </form>
              </Card>
            )}

            {claimsCol.items.length === 0 ? (
              <EmptyState
                title="No claims logged"
                description="Keep a record of submitted, approved, or settled insurance claims along with supporting Vault documents."
                actionLabel="Log Claim"
                onAction={() => setShowClaimForm(true)}
              />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {claimsCol.items.map((c) => {
                  const linkedPolicy = c.policyId ? policyById.get(c.policyId) : undefined;
                  return (
                    <div key={c.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">
                            {c.claimNumber || 'Claim'} {linkedPolicy ? `· ${linkedPolicy.insurer}` : ''}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {c.incidentDate.slice(0, 10)} · {c.status}
                          </span>
                        </div>
                        {c.notes && <p className="text-xs text-muted-foreground">{c.notes}</p>}
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-right tabular-nums font-mono text-xs">
                          <p className="text-foreground font-semibold">Claimed {formatINR(Number(c.claimedAmount) || 0)}</p>
                          <p className="text-muted-foreground">Settled {formatINR(Number(c.settledAmount) || 0)}</p>
                        </div>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label="Delete claim"
                          onClick={() => void claimsCol.deleteItem(c.id)}
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </Card>
            )}
          </div>
        )}

        {/* Cover-Gap Checklist Tab */}
        {tab === 'cover-gap' && (
          <Card className="divide-y divide-border overflow-hidden">
            <div className="p-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">India Household Insurance Cover-Gap Checklist</h3>
              </div>
              <span className="text-xs text-muted-foreground">
                Annual premium total: <strong className="tabular-nums font-mono text-foreground">{formatINR(summary.annualPremiumTotalInr)}</strong>
              </span>
            </div>
            {summary.checklist.map((item) => (
              <div key={item.key} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  {item.covered ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                  )}
                  <div>
                    <p className="text-sm font-medium text-foreground">{item.label}</p>
                    <p className="text-xs text-muted-foreground">{item.description}</p>
                  </div>
                </div>
                <div className="text-right shrink-0 text-xs">
                  <p className="font-medium text-foreground">
                    {item.covered
                      ? `${item.policyCount} active · ${formatINR(item.totalCoverInr)}`
                      : item.status === 'gap'
                        ? 'Gap — not covered'
                        : 'Optional — none active'}
                  </p>
                </div>
              </div>
            ))}
          </Card>
        )}
      </div>
    </ModuleShell>
  );
};
