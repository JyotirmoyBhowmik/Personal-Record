import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import type { MoverMeta } from '../../../lib/relocation-move-engine';
import { formatINR } from '../../../lib/utils';
import type { MoverQuoteDto, MoveTransportBundle } from './moveTypes';

interface Props {
  bundle: MoveTransportBundle;
  onRefresh: () => Promise<void>;
  onSavePlanPatch: (patch: Record<string, unknown>, message?: string) => Promise<boolean>;
}

export const MoveMoversPanel: React.FC<Props> = ({ bundle, onRefresh, onSavePlanPatch }) => {
  const { movePlan, quotes, quoteRequestText, plan } = bundle;
  const [moverMeta, setMoverMeta] = useState<MoverMeta>(movePlan.mover_meta);
  const [savingMeta, setSavingMeta] = useState(false);

  useEffect(() => {
    setMoverMeta(movePlan.mover_meta);
  }, [movePlan.mover_meta]);

  // Add quote form
  const [showAddQuote, setShowAddQuote] = useState(false);
  const [company, setCompany] = useState('');
  const [basePrice, setBasePrice] = useState('35000');
  const [taxes, setTaxes] = useState('6300');
  const [insIncluded, setInsIncluded] = useState(false);
  const [insCost, setInsCost] = useState('3000');
  const [transitDays, setTransitDays] = useState('5');
  const [advancePct, setAdvancePct] = useState('20');
  const [vehicleType, setVehicleType] = useState('Dedicated 14ft container');
  const [packingMaterial, setPackingMaterial] = useState('3-layer bubble, corrugated & stretch wrap');
  const [cancelTerms, setCancelTerms] = useState('Free cancellation up to 72h before pickup');
  const [damagePolicy, setDamagePolicy] = useState('Claim within 7 days with LR & photos');
  const [quoteVaultRef, setQuoteVaultRef] = useState('');
  const [addingQuote, setAddingQuote] = useState(false);

  // New payment milestone
  const [payMilestone, setPayMilestone] = useState('Booking Advance');
  const [payAmount, setPayAmount] = useState('');
  const [payDueDate, setPayDueDate] = useState('');
  const [payRef, setPayRef] = useState('');

  const handleSaveMoverMeta = async () => {
    setSavingMeta(true);
    try {
      await onSavePlanPatch({ mover_meta: moverMeta }, 'Saved mover logistics, checklist & payment tracker.');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleCreateQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim()) return;
    setAddingQuote(true);
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_quote',
          planId: plan.id,
          company: company.trim(),
          base_price: Math.max(0, Number(basePrice) || 0),
          taxes: Math.max(0, Number(taxes) || 0),
          insurance_included: insIncluded,
          insurance_cost: Math.max(0, Number(insCost) || 0),
          transit_days: Math.max(0, Number(transitDays) || 0),
          advance_pct: Math.max(0, Math.min(100, Number(advancePct) || 0)),
          vehicle_type: vehicleType.trim(),
          packing_material: packingMaterial.trim(),
          cancellation_terms: cancelTerms.trim(),
          damage_policy: damagePolicy.trim(),
          written_quote_vault_ref: quoteVaultRef.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not save quote.');
        return;
      }
      toast.success(`Added quote from ${company.trim()}.`);
      setCompany('');
      setQuoteVaultRef('');
      setShowAddQuote(false);
      await onRefresh();
    } catch {
      toast.error('Network error adding mover quote.');
    } finally {
      setAddingQuote(false);
    }
  };

  const handlePatchQuote = async (id: string, patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'quote', id, ...patch }),
      });
      if (!res.ok) {
        toast.error('Could not update quote.');
        return;
      }
      await onRefresh();
    } catch {
      toast.error('Network error updating quote.');
    }
  };

  const handleDeleteQuote = async (id: string) => {
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'quote', id }),
      });
      if (!res.ok) {
        toast.error('Could not remove quote.');
        return;
      }
      toast.success('Removed quote.');
      await onRefresh();
    } catch {
      toast.error('Network error removing quote.');
    }
  };

  const copyQuoteRequest = async () => {
    try {
      await navigator.clipboard.writeText(quoteRequestText);
      toast.success('Copied quote request brief to clipboard.');
    } catch {
      toast.error('Could not access clipboard.');
    }
  };

  const totalPaid = moverMeta.payments
    .filter((p) => p.status === 'paid')
    .reduce((sum, p) => sum + p.amount, 0);
  const totalScheduled = moverMeta.payments.reduce((sum, p) => sum + p.amount, 0);

  return (
    <div className="space-y-6">
      {/* Quote Request Generator & Logistics */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Mover Logistics &amp; Quote Request Generator
            </h3>
            <p className="text-xs text-muted-foreground">
              Enter pickup/delivery floor, lift, parking &amp; dates to generate a complete quote request brief for packers &amp; movers.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => void copyQuoteRequest()}>
            <Copy className="h-3.5 w-3.5" />
            <span>Copy Quote Request</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-foreground">Origin Pickup ({plan.origin_city || 'Origin'})</div>
            <Input
              value={moverMeta.originAddress}
              onChange={(e) => setMoverMeta({ ...moverMeta, originAddress: e.target.value })}
              placeholder="Pickup society / street / pincode"
            />
            <div className="grid grid-cols-2 gap-2">
              <Input
                value={moverMeta.originFloor}
                onChange={(e) => setMoverMeta({ ...moverMeta, originFloor: e.target.value })}
                placeholder="Floor (e.g., 4th floor)"
              />
              <label className="inline-flex items-center gap-2 text-xs text-foreground px-2">
                <input
                  type="checkbox"
                  checked={moverMeta.originLiftAvailable}
                  onChange={(e) => setMoverMeta({ ...moverMeta, originLiftAvailable: e.target.checked })}
                />
                <span>Service lift available</span>
              </label>
            </div>
            <Input
              value={moverMeta.originParkingNotes}
              onChange={(e) => setMoverMeta({ ...moverMeta, originParkingNotes: e.target.value })}
              placeholder="Truck parking distance / society entry hours"
            />
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-foreground">Destination Delivery ({plan.dest_city || 'Destination'})</div>
            <Input
              value={moverMeta.destAddress}
              onChange={(e) => setMoverMeta({ ...moverMeta, destAddress: e.target.value })}
              placeholder="Delivery society / locality / pincode"
            />
            <div className="grid grid-cols-2 gap-2">
              <Input
                value={moverMeta.destFloor}
                onChange={(e) => setMoverMeta({ ...moverMeta, destFloor: e.target.value })}
                placeholder="Floor (e.g., 7th floor)"
              />
              <label className="inline-flex items-center gap-2 text-xs text-foreground px-2">
                <input
                  type="checkbox"
                  checked={moverMeta.destLiftAvailable}
                  onChange={(e) => setMoverMeta({ ...moverMeta, destLiftAvailable: e.target.checked })}
                />
                <span>Service lift available</span>
              </label>
            </div>
            <Input
              value={moverMeta.destParkingNotes}
              onChange={(e) => setMoverMeta({ ...moverMeta, destParkingNotes: e.target.value })}
              placeholder="Truck parking / move-in lift booking notes"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-1">
          <div>
            <Label htmlFor="mv-survey-date">Pre-Move Survey Date</Label>
            <Input
              id="mv-survey-date"
              type="date"
              value={moverMeta.surveyDate ?? ''}
              onChange={(e) => setMoverMeta({ ...moverMeta, surveyDate: e.target.value || null })}
            />
          </div>
          <div>
            <Label htmlFor="mv-pickup-date">Pickup / Loading Date</Label>
            <Input
              id="mv-pickup-date"
              type="date"
              value={moverMeta.pickupDate ?? ''}
              onChange={(e) => setMoverMeta({ ...moverMeta, pickupDate: e.target.value || null })}
            />
          </div>
          <div>
            <Label htmlFor="mv-deliv-date">Expected Delivery Date</Label>
            <Input
              id="mv-deliv-date"
              type="date"
              value={moverMeta.expectedDeliveryDate ?? ''}
              onChange={(e) =>
                setMoverMeta({ ...moverMeta, expectedDeliveryDate: e.target.value || null })
              }
            />
          </div>
          <div>
            <Label htmlFor="mv-vault-ref">Agreement Vault Ref</Label>
            <Input
              id="mv-vault-ref"
              value={moverMeta.agreementVaultRef}
              onChange={(e) => setMoverMeta({ ...moverMeta, agreementVaultRef: e.target.value })}
              placeholder="Vault document ID"
            />
          </div>
          <div>
            <Label htmlFor="mv-lr-ref">Consignment / LR Ref</Label>
            <Input
              id="mv-lr-ref"
              value={moverMeta.consignmentNoteRef}
              onChange={(e) => setMoverMeta({ ...moverMeta, consignmentNoteRef: e.target.value })}
              placeholder="Lorry Receipt ref"
            />
          </div>
        </div>

        <Textarea value={quoteRequestText} readOnly rows={7} className="font-mono text-xs" />

        <div className="flex items-center justify-between">
          <a
            href="/personal/vault-health/vault?tab=documents"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <span>Store signed mover agreements &amp; LR in Vault</span>
            <ExternalLink className="h-3 w-3" />
          </a>
          <Button size="sm" onClick={() => void handleSaveMoverMeta()} disabled={savingMeta}>
            {savingMeta ? 'Saving...' : 'Save Logistics & Dates'}
          </Button>
        </div>
      </Card>

      {/* Quote Comparison Table */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Mover Quote Comparison</h3>
            <p className="text-xs text-muted-foreground">
              Compare all-in cost (base + taxes + insurance), transit days, advance %, vehicle type &amp; damage policy.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setShowAddQuote((v) => !v)}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add Quote</span>
          </Button>
        </div>

        {showAddQuote && (
          <form onSubmit={(e) => void handleCreateQuote(e)} className="p-4 border-b border-border bg-muted/20 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <Label htmlFor="q-company">Mover Company</Label>
                <Input
                  id="q-company"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="e.g., Agarwal Packers / Porter"
                  required
                />
              </div>
              <div>
                <Label htmlFor="q-base">Base Price (INR)</Label>
                <Input id="q-base" type="number" min="0" value={basePrice} onChange={(e) => setBasePrice(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="q-tax">GST / Taxes (INR)</Label>
                <Input id="q-tax" type="number" min="0" value={taxes} onChange={(e) => setTaxes(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="q-ins">Insurance Extra (INR)</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="q-ins"
                    type="number"
                    min="0"
                    disabled={insIncluded}
                    value={insCost}
                    onChange={(e) => setInsCost(e.target.value)}
                  />
                  <label className="inline-flex items-center gap-1 text-xs shrink-0">
                    <input
                      type="checkbox"
                      checked={insIncluded}
                      onChange={(e) => setInsIncluded(e.target.checked)}
                    />
                    <span>Incl.</span>
                  </label>
                </div>
              </div>
              <div>
                <Label htmlFor="q-days">Transit Days</Label>
                <Input id="q-days" type="number" min="0" value={transitDays} onChange={(e) => setTransitDays(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="q-adv">Advance (%)</Label>
                <Input id="q-adv" type="number" min="0" max="100" value={advancePct} onChange={(e) => setAdvancePct(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="q-veh">Vehicle Type</Label>
                <Input id="q-veh" value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="q-pack">Packing Material</Label>
                <Input id="q-pack" value={packingMaterial} onChange={(e) => setPackingMaterial(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="q-cancel">Cancellation Terms</Label>
                <Input id="q-cancel" value={cancelTerms} onChange={(e) => setCancelTerms(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="q-damage">Damage Policy</Label>
                <Input id="q-damage" value={damagePolicy} onChange={(e) => setDamagePolicy(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="q-vault">Written Quote Vault Ref</Label>
                <Input id="q-vault" value={quoteVaultRef} onChange={(e) => setQuoteVaultRef(e.target.value)} placeholder="Vault ref" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowAddQuote(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={addingQuote}>
                {addingQuote ? 'Saving...' : 'Save Quote'}
              </Button>
            </div>
          </form>
        )}

        {quotes.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No mover quotes added yet. Add 2–3 written quotes after pre-move surveys to compare side by side.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/40 border-b border-border text-muted-foreground">
                <tr>
                  <th className="text-left px-3 py-2.5 font-medium">Company</th>
                  <th className="text-right px-3 py-2.5 font-medium">Base + Tax</th>
                  <th className="text-right px-3 py-2.5 font-medium">Insurance</th>
                  <th className="text-right px-3 py-2.5 font-medium">All-In Total</th>
                  <th className="text-right px-3 py-2.5 font-medium">Transit</th>
                  <th className="text-right px-3 py-2.5 font-medium">Advance</th>
                  <th className="text-left px-3 py-2.5 font-medium">Vehicle &amp; Packing</th>
                  <th className="text-left px-3 py-2.5 font-medium">Cancellation &amp; Damage</th>
                  <th className="text-right px-3 py-2.5 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {quotes.map((q: MoverQuoteDto) => (
                  <tr key={q.id} className={q.selected ? 'bg-primary/5' : 'hover:bg-muted/20'}>
                    <td className="px-3 py-3 align-top">
                      <div className="font-semibold text-foreground flex items-center gap-1.5">
                        {q.selected && <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" />}
                        <span>{q.company}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {q.survey_done ? 'Survey done' : 'Survey pending'}
                        {q.written_quote_vault_ref ? ` · Vault: ${q.written_quote_vault_ref}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums align-top">
                      <div>{formatINR(q.base_price)}</div>
                      <div className="text-[11px] text-muted-foreground">+{formatINR(q.taxes)} tax</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums align-top">
                      {q.insurance_included ? 'Included' : formatINR(q.insurance_cost)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-foreground align-top">
                      {formatINR(q.computed.totalAllInInr)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums align-top">
                      {q.transit_days}d
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums align-top">
                      <div>{q.advance_pct}%</div>
                      <div className="text-[11px] text-muted-foreground">
                        {formatINR(q.computed.advanceAmountInr)}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top max-w-[200px]">
                      <div className="text-foreground">{q.vehicle_type}</div>
                      <div className="text-[11px] text-muted-foreground">{q.packing_material}</div>
                    </td>
                    <td className="px-3 py-3 align-top max-w-[220px]">
                      <div className="text-foreground">{q.cancellation_terms || '—'}</div>
                      <div className="text-[11px] text-muted-foreground">{q.damage_policy || '—'}</div>
                    </td>
                    <td className="px-3 py-3 text-right align-top whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="sm"
                          variant={q.selected ? 'default' : 'outline'}
                          onClick={() => void handlePatchQuote(q.id, { selected: !q.selected })}
                        >
                          {q.selected ? 'Selected' : 'Select'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleDeleteQuote(q.id)}
                          aria-label={`Delete ${q.company}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Mover Due-Diligence Checklist & Payment Tracker */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Mover Verification Checklist</h3>
          <div className="space-y-2">
            {moverMeta.checklist.map((item) => (
              <label key={item.id} className="flex items-start gap-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={item.done}
                  onChange={(e) =>
                    setMoverMeta({
                      ...moverMeta,
                      checklist: moverMeta.checklist.map((c) =>
                        c.id === item.id ? { ...c, done: e.target.checked } : c,
                      ),
                    })
                  }
                />
                <span className={item.done ? 'line-through text-muted-foreground' : 'text-foreground'}>
                  {item.label}
                </span>
              </label>
            ))}
          </div>
          <div className="flex justify-end pt-2">
            <Button size="sm" onClick={() => void handleSaveMoverMeta()} disabled={savingMeta}>
              Save Checklist
            </Button>
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Mover Payment Tracker</h3>
              <p className="text-xs text-muted-foreground font-mono tabular-nums">
                Paid {formatINR(totalPaid)} of {formatINR(totalScheduled)} scheduled
              </p>
            </div>
          </div>

          <div className="divide-y divide-border">
            {moverMeta.payments.length === 0 ? (
              <p className="text-xs text-muted-foreground py-2">No payment milestones tracked yet.</p>
            ) : (
              moverMeta.payments.map((p) => (
                <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-medium text-foreground">{p.milestone}</div>
                    <div className="text-muted-foreground font-mono tabular-nums">
                      {formatINR(p.amount)}
                      {p.dueDate ? ` · Due ${p.dueDate}` : ''}
                      {p.referenceLast4 ? ` · Ref ${p.referenceLast4}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Select
                      value={p.status}
                      onChange={(e) =>
                        setMoverMeta({
                          ...moverMeta,
                          payments: moverMeta.payments.map((x) =>
                            x.id === p.id
                              ? {
                                  ...x,
                                  status: e.target.value === 'paid' ? 'paid' : 'pending',
                                  paidDate:
                                    e.target.value === 'paid'
                                      ? x.paidDate ?? new Date().toISOString().slice(0, 10)
                                      : null,
                                }
                              : x,
                          ),
                        })
                      }
                      className="h-7 text-xs w-24"
                    >
                      <option value="pending">Pending</option>
                      <option value="paid">Paid</option>
                    </Select>
                    <button
                      type="button"
                      onClick={() =>
                        setMoverMeta({
                          ...moverMeta,
                          payments: moverMeta.payments.filter((x) => x.id !== p.id),
                        })
                      }
                      className="text-muted-foreground hover:text-red-500"
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            <Input
              value={payMilestone}
              onChange={(e) => setPayMilestone(e.target.value)}
              placeholder="Milestone"
              className="h-8 text-xs"
            />
            <Input
              type="number"
              min="0"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              placeholder="Amount INR"
              className="h-8 text-xs font-mono"
            />
            <Input
              type="date"
              value={payDueDate}
              onChange={(e) => setPayDueDate(e.target.value)}
              className="h-8 text-xs"
            />
            <div className="flex gap-1">
              <Input
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="Ref last 4"
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const amt = Math.max(0, Number(payAmount) || 0);
                  if (!payMilestone.trim() || amt <= 0) return;
                  setMoverMeta({
                    ...moverMeta,
                    payments: [
                      ...moverMeta.payments,
                      {
                        id: `pay-${Date.now()}`,
                        milestone: payMilestone.trim(),
                        amount: amt,
                        dueDate: payDueDate || null,
                        paidDate: null,
                        status: 'pending',
                        referenceLast4: payRef.trim(),
                        receiptVaultRef: '',
                      },
                    ],
                  });
                  setPayAmount('');
                  setPayRef('');
                }}
              >
                Add
              </Button>
            </div>
          </div>

          <div className="flex justify-end">
            <Button size="sm" onClick={() => void handleSaveMoverMeta()} disabled={savingMeta}>
              Save Payments
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
};
