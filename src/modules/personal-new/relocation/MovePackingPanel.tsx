import React, { useMemo, useState } from 'react';
import { Camera, ExternalLink, Package, Plus, Printer, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import type {
  CarryMyselfItem,
  PackingBoxPriority,
  PackingBoxStatus,
  PackingMeta,
} from '../../../lib/relocation-move-engine';
import {
  BOX_PRIORITY_LABELS,
  BOX_STATUS_LABELS,
  type MoveTransportBundle,
  type PackingBoxDto,
} from './moveTypes';

interface Props {
  bundle: MoveTransportBundle;
  onRefresh: () => Promise<void>;
  onSavePlanPatch: (patch: Record<string, unknown>, message?: string) => Promise<boolean>;
}

const DEFAULT_ROOMS = [
  'Living Room',
  'Master Bedroom',
  'Second Bedroom',
  'Kitchen',
  'Study / Work Desk',
  'Bathroom & Utility',
  'Balcony / Storage',
  'IT & Network Gear',
];

export const MovePackingPanel: React.FC<Props> = ({ bundle, onRefresh, onSavePlanPatch }) => {
  const { boxes, movePlan, plan } = bundle;
  const [packingMeta, setPackingMeta] = useState<PackingMeta>(movePlan.packing_meta);
  const [savingMeta, setSavingMeta] = useState(false);

  // Filters & Printable Labels toggle
  const [roomFilter, setRoomFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showPrintLabels, setShowPrintLabels] = useState(false);

  // New box form
  const [room, setRoom] = useState('Living Room');
  const [label, setLabel] = useState('');
  const [contents, setContents] = useState('');
  const [priority, setPriority] = useState<PackingBoxPriority>('normal');
  const [fragile, setFragile] = useState(false);
  const [weightKg, setWeightKg] = useState('');
  const [photoVaultRef, setPhotoVaultRef] = useState('');
  const [creatingBox, setCreatingBox] = useState(false);

  // Carry-myself quick add
  const [newCarryLabel, setNewCarryLabel] = useState('');
  const [newCarryCat, setNewCarryCat] = useState<CarryMyselfItem['category']>('valuables');

  // Valuables pre-packing photo ref quick add
  const [photoItemName, setPhotoItemName] = useState('');
  const [photoRefInput, setPhotoRefInput] = useState('');

  const roomsInUse = useMemo(() => {
    const set = new Set<string>(DEFAULT_ROOMS);
    for (const b of boxes) set.add(b.room);
    return Array.from(set);
  }, [boxes]);

  const filteredBoxes = useMemo(() => {
    return boxes.filter((b) => {
      if (roomFilter !== 'all' && b.room !== roomFilter) return false;
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      return true;
    });
  }, [boxes, roomFilter, statusFilter]);

  const openFirstCount = boxes.filter((b) => b.is_open_first || b.priority === 'open_first').length;
  const fragileCount = boxes.filter((b) => b.fragile).length;
  const unpackedCount = boxes.filter((b) => b.status === 'unpacked').length;
  const carryDoneCount = packingMeta.carryMyself.filter((c) => c.packed).length;

  const handleCreateBox = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingBox(true);
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_box',
          planId: plan.id,
          room: room.trim() || 'Living Room',
          label: label.trim(),
          contents: contents.trim(),
          fragile,
          priority,
          is_open_first: priority === 'open_first',
          weight_kg: weightKg ? Number(weightKg) : null,
          photo_vault_ref: photoVaultRef.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not create packing box.');
        return;
      }
      toast.success(`Created Box #${data.box_number}.`);
      setLabel('');
      setContents('');
      setWeightKg('');
      setPhotoVaultRef('');
      setFragile(false);
      setPriority('normal');
      await onRefresh();
    } catch {
      toast.error('Network error creating box.');
    } finally {
      setCreatingBox(false);
    }
  };

  const handlePatchBox = async (id: string, patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'box', id, ...patch }),
      });
      if (!res.ok) {
        toast.error('Could not update box.');
        return;
      }
      await onRefresh();
    } catch {
      toast.error('Network error updating box.');
    }
  };

  const handleDeleteBox = async (id: string) => {
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'box', id }),
      });
      if (!res.ok) {
        toast.error('Could not archive box.');
        return;
      }
      toast.success('Archived box.');
      await onRefresh();
    } catch {
      toast.error('Network error archiving box.');
    }
  };

  const handleSavePackingMeta = async () => {
    setSavingMeta(true);
    try {
      await onSavePlanPatch({ packing_meta: packingMeta }, 'Saved packing milestones, carry-myself list & photo refs.');
    } finally {
      setSavingMeta(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Numbered Boxes</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">{boxes.length}</div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            {unpackedCount} unpacked · {fragileCount} fragile
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Open-First Boxes</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">{openFirstCount}</div>
          <div className="text-xs text-muted-foreground mt-1">Unload &amp; open on Day 1</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Carry-Myself Checklist</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {carryDoneCount} / {packingMeta.carryMyself.length}
          </div>
          <div className="text-xs text-muted-foreground mt-1">Never hand to movers</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Valuables Pre-Pack Photos</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {packingMeta.valuablePhotoRefs.length}
          </div>
          <div className="text-xs text-muted-foreground mt-1">Linked in Vault / Assets</div>
        </Card>
      </div>

      {/* Packing Milestones (feeds reminders) */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor="pack-start">Packing Start Milestone</Label>
              <Input
                id="pack-start"
                type="date"
                value={packingMeta.packingStartDate ?? ''}
                onChange={(e) =>
                  setPackingMeta({ ...packingMeta, packingStartDate: e.target.value || null })
                }
              />
            </div>
            <div>
              <Label htmlFor="pack-cutoff">Packing Cutoff Target</Label>
              <Input
                id="pack-cutoff"
                type="date"
                value={packingMeta.packingCompleteTargetDate ?? ''}
                onChange={(e) =>
                  setPackingMeta({
                    ...packingMeta,
                    packingCompleteTargetDate: e.target.value || null,
                  })
                }
              />
            </div>
            <Button size="sm" variant="outline" onClick={() => void handleSavePackingMeta()} disabled={savingMeta}>
              {savingMeta ? 'Saving...' : 'Save Milestones'}
            </Button>
          </div>

          <Button
            size="sm"
            variant={showPrintLabels ? 'default' : 'outline'}
            onClick={() => setShowPrintLabels((v) => !v)}
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{showPrintLabels ? 'Hide Printable Labels' : `Printable Box Labels (${boxes.length})`}</span>
          </Button>
        </div>
      </Card>

      {/* Printable Labels Sheet (Safe React rendering + window.print()) */}
      {showPrintLabels && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3 print:hidden">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Printable Box Labels</h3>
              <p className="text-xs text-muted-foreground">
                Print on A4 adhesive sheets or cut out and tape cleanly on two adjacent sides of each carton.
              </p>
            </div>
            <Button size="sm" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" />
              <span>Print Labels</span>
            </Button>
          </div>
          {boxes.length === 0 ? (
            <p className="text-xs text-muted-foreground">Add at least one box below to generate labels.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {boxes.map((b) => (
                <div
                  key={b.id}
                  className="rounded-lg border-2 border-foreground/80 p-4 space-y-2 break-inside-avoid bg-background"
                >
                  <div className="flex items-center justify-between border-b border-border pb-2">
                    <span className="text-2xl font-bold font-mono tabular-nums text-foreground">
                      BOX #{String(b.box_number).padStart(2, '0')}
                    </span>
                    <span className="text-sm font-semibold text-foreground">{b.room}</span>
                  </div>
                  {(b.is_open_first || b.priority === 'open_first' || b.fragile) && (
                    <div className="text-xs font-bold tracking-wide text-red-700 dark:text-red-400">
                      {[
                        b.is_open_first || b.priority === 'open_first' ? 'OPEN FIRST — DAY 1 ESSENTIALS' : '',
                        b.fragile ? 'FRAGILE — HANDLE WITH CARE / THIS SIDE UP' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  <div className="text-sm font-medium text-foreground">{b.label}</div>
                  <div className="text-xs text-muted-foreground whitespace-pre-line">
                    {b.contents || 'Contents not listed'}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground pt-2 border-t border-border">
                    <span>
                      DEST: {plan.dest_city || 'Destination'}
                      {plan.dest_state ? `, ${plan.dest_state}` : ''}
                    </span>
                    <span>
                      {b.weight_kg ? `${b.weight_kg} kg` : ''} · {BOX_PRIORITY_LABELS[b.priority]}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Add Box Form */}
      <Card className="p-4">
        <form onSubmit={(e) => void handleCreateBox(e)} className="space-y-3">
          <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <Package className="h-3.5 w-3.5 text-primary" />
            <span>Add Numbered Box</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <Label htmlFor="box-room">Room</Label>
              <Select id="box-room" value={room} onChange={(e) => setRoom(e.target.value)}>
                {roomsInUse.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="box-label">Short Box Title</Label>
              <Input
                id="box-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g., Day-1 Kitchen & Kettle"
              />
            </div>
            <div>
              <Label htmlFor="box-priority">Priority</Label>
              <Select
                id="box-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as PackingBoxPriority)}
              >
                <option value="open_first">Open First (Day 1)</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="box-weight">Approx. Weight (kg)</Label>
              <Input
                id="box-weight"
                type="number"
                min="0"
                step="0.5"
                value={weightKg}
                onChange={(e) => setWeightKg(e.target.value)}
                placeholder="e.g., 14"
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="box-contents">Contents</Label>
              <Input
                id="box-contents"
                value={contents}
                onChange={(e) => setContents(e.target.value)}
                placeholder="List key items inside for quick unpacking & insurance proof"
              />
            </div>
            <div>
              <Label htmlFor="box-photo-ref">Pre-Seal Photo Vault Ref (optional)</Label>
              <Input
                id="box-photo-ref"
                value={photoVaultRef}
                onChange={(e) => setPhotoVaultRef(e.target.value)}
                placeholder="Vault / Asset photo ID"
              />
            </div>
            <div className="flex items-end justify-between gap-2 pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={fragile}
                  onChange={(e) => setFragile(e.target.checked)}
                />
                <span>Fragile</span>
              </label>
              <Button type="submit" size="sm" disabled={creatingBox}>
                <Plus className="h-3.5 w-3.5" />
                <span>{creatingBox ? 'Adding...' : 'Add Box'}</span>
              </Button>
            </div>
          </div>
        </form>
      </Card>

      {/* Boxes List */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={roomFilter}
              onChange={(e) => setRoomFilter(e.target.value)}
              className="h-8 text-xs w-44"
            >
              <option value="all">All Rooms</option>
              {roomsInUse.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 text-xs w-36"
            >
              <option value="all">All Statuses</option>
              {(Object.keys(BOX_STATUS_LABELS) as PackingBoxStatus[]).map((s) => (
                <option key={s} value={s}>
                  {BOX_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {filteredBoxes.length} box{filteredBoxes.length === 1 ? '' : 'es'}
          </span>
        </div>

        {filteredBoxes.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No packing boxes logged yet. Create numbered boxes by room above, including an &quot;Open First&quot; Day-1 box.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filteredBoxes.map((b: PackingBoxDto) => (
              <div
                key={b.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-muted/20"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono font-bold tabular-nums text-foreground">
                      #{String(b.box_number).padStart(2, '0')}
                    </span>
                    <span className="font-medium text-foreground">{b.label}</span>
                    {(b.is_open_first || b.priority === 'open_first') && (
                      <span className="text-xs font-semibold text-primary">· Open First</span>
                    )}
                    {b.fragile && (
                      <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                        · Fragile
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {b.room} · Priority: {BOX_PRIORITY_LABELS[b.priority]}
                    {b.weight_kg ? ` · ${b.weight_kg} kg` : ''}
                    {b.photo_vault_ref ? ` · Photo: ${b.photo_vault_ref}` : ''}
                  </div>
                  {b.contents && (
                    <div className="text-xs text-foreground/80 mt-0.5">{b.contents}</div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Select
                    value={b.status}
                    onChange={(e) =>
                      void handlePatchBox(b.id, { status: e.target.value as PackingBoxStatus })
                    }
                    className="h-8 text-xs w-32"
                    aria-label={`Box #${b.box_number} status`}
                  >
                    {(Object.keys(BOX_STATUS_LABELS) as PackingBoxStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {BOX_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleDeleteBox(b.id)}
                    aria-label={`Archive box #${b.box_number}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Carry-Myself List & Pre-Packing Valuables Photo Refs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Carry-Myself Essentials</h3>
            <p className="text-xs text-muted-foreground">
              Valuables, original documents, medicines, chargers &amp; keys that travel with you — never on the truck.
            </p>
          </div>
          <div className="divide-y divide-border">
            {packingMeta.carryMyself.map((item) => (
              <div key={item.id} className="py-2 flex items-start justify-between gap-2">
                <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={item.packed}
                    onChange={(e) =>
                      setPackingMeta({
                        ...packingMeta,
                        carryMyself: packingMeta.carryMyself.map((c) =>
                          c.id === item.id ? { ...c, packed: e.target.checked } : c,
                        ),
                      })
                    }
                  />
                  <div>
                    <div className={item.packed ? 'line-through text-muted-foreground' : 'text-foreground font-medium'}>
                      {item.label}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {item.category}
                      {item.notes ? ` · ${item.notes}` : ''}
                    </div>
                  </div>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setPackingMeta({
                      ...packingMeta,
                      carryMyself: packingMeta.carryMyself.filter((c) => c.id !== item.id),
                    })
                  }
                  className="text-xs text-muted-foreground hover:text-red-500"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-2 pt-1">
            <Select
              value={newCarryCat}
              onChange={(e) => setNewCarryCat(e.target.value as CarryMyselfItem['category'])}
              className="h-8 text-xs w-32"
            >
              <option value="valuables">Valuables</option>
              <option value="documents">Documents</option>
              <option value="medicines">Medicines</option>
              <option value="chargers">Chargers</option>
              <option value="keys">Keys</option>
              <option value="other">Other</option>
            </Select>
            <Input
              value={newCarryLabel}
              onChange={(e) => setNewCarryLabel(e.target.value)}
              placeholder="Add carry-myself item..."
              className="h-8 text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!newCarryLabel.trim()) return;
                setPackingMeta({
                  ...packingMeta,
                  carryMyself: [
                    ...packingMeta.carryMyself,
                    {
                      id: `cm-${Date.now()}`,
                      category: newCarryCat,
                      label: newCarryLabel.trim(),
                      packed: false,
                      notes: '',
                    },
                  ],
                });
                setNewCarryLabel('');
              }}
            >
              Add
            </Button>
          </div>
          <div className="flex justify-end">
            <Button size="sm" onClick={() => void handleSavePackingMeta()} disabled={savingMeta}>
              Save Packing Lists
            </Button>
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Camera className="h-4 w-4 text-primary" />
                <span>Pre-Packing Valuables Photos</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                Store encrypted condition photos in Vault or Assets &amp; Items, then link the reference ID here for transit insurance proof.
              </p>
            </div>
            <a
              href="/personal/vault-health/vault?tab=documents"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline shrink-0"
            >
              <span>Vault</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="divide-y divide-border">
            {packingMeta.valuablePhotoRefs.length === 0 ? (
              <p className="text-xs text-muted-foreground py-3">
                No valuable condition photos linked yet.
              </p>
            ) : (
              packingMeta.valuablePhotoRefs.map((p) => (
                <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-medium text-foreground">{p.itemName}</div>
                    <div className="text-muted-foreground font-mono">
                      Ref: {p.vaultRef || 'Pending'} {p.capturedOn ? `· ${p.capturedOn}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPackingMeta({
                        ...packingMeta,
                        valuablePhotoRefs: packingMeta.valuablePhotoRefs.filter((x) => x.id !== p.id),
                      })
                    }
                    className="text-muted-foreground hover:text-red-500"
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Input
              value={photoItemName}
              onChange={(e) => setPhotoItemName(e.target.value)}
              placeholder="Item (e.g., 55-inch TV serial & screen)"
              className="h-8 text-xs"
            />
            <div className="flex gap-2">
              <Input
                value={photoRefInput}
                onChange={(e) => setPhotoRefInput(e.target.value)}
                placeholder="Vault / Asset photo ref"
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (!photoItemName.trim()) return;
                  setPackingMeta({
                    ...packingMeta,
                    valuablePhotoRefs: [
                      ...packingMeta.valuablePhotoRefs,
                      {
                        id: `vp-${Date.now()}`,
                        itemName: photoItemName.trim(),
                        vaultRef: photoRefInput.trim(),
                        capturedOn: new Date().toISOString().slice(0, 10),
                        notes: '',
                      },
                    ],
                  });
                  setPhotoItemName('');
                  setPhotoRefInput('');
                }}
              >
                Link
              </Button>
            </div>
          </div>
          <div>
            <Label htmlFor="pack-notes">Packing Notes</Label>
            <Textarea
              id="pack-notes"
              rows={2}
              value={packingMeta.notes}
              onChange={(e) => setPackingMeta({ ...packingMeta, notes: e.target.value })}
              placeholder="Special carton needs, society loading hours..."
            />
          </div>
          <div className="flex justify-end">
            <Button size="sm" onClick={() => void handleSavePackingMeta()} disabled={savingMeta}>
              Save Photo Log &amp; Notes
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
};
