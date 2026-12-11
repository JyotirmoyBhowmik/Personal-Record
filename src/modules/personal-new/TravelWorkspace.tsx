import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  FileText,
  Luggage,
  Plus,
  Sparkles,
  Square,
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
} from '../../components/ui/primitives';
import { useDbModuleCollection, type DbCollectionItem } from '../../hooks/useDbModuleCollection';
import {
  checkTravelVaultDocumentWarnings,
  generateWeatherFreePackingFromWardrobe,
  type WardrobeCandidateLike,
} from '../../lib/engines/personalModulesEngine';
import { formatINR } from '../../lib/utils';

interface TravelTripRow extends DbCollectionItem {
  tripName: string;
  destination: string;
  startDate?: string | null;
  endDate?: string | null;
  budgetInr: number | string;
  spentInr: number | string;
  vaultDocumentIds: string[];
  status: string;
  notes?: string | null;
}

interface TravelItineraryRow extends DbCollectionItem {
  tripId?: string | null;
  itemType: string;
  title: string;
  bookingRef?: string | null;
  startsAt?: string | null;
  location?: string | null;
  costInr: number | string;
}

interface TravelPackingRow extends DbCollectionItem {
  tripId?: string | null;
  itemName: string;
  category: string;
  packed: boolean;
  quantity: number;
  wardrobeItemId?: string | null;
  source: string;
}

interface VaultDocRow extends DbCollectionItem {
  title: string;
  docCategory?: string;
  expiryDate?: string | null;
}

interface WardrobeRow extends DbCollectionItem, WardrobeCandidateLike {}

const PACKING_OCCASIONS = ['Casual', 'Office', 'Formal', 'Festive', 'Wedding', 'Gym', 'Travel'];

type TravelTab = 'trips' | 'itinerary' | 'packing';

export const TravelWorkspace: React.FC = () => {
  const [tab, setTab] = useState<TravelTab>('trips');
  const [selectedTripId, setSelectedTripId] = useState<string>('');

  const tripsCol = useDbModuleCollection<TravelTripRow>({ moduleId: 'travel', apiSlug: 'travel' });
  const itineraryCol = useDbModuleCollection<TravelItineraryRow>({ moduleId: 'travel-itinerary', apiSlug: 'travel-itinerary' });
  const packingCol = useDbModuleCollection<TravelPackingRow>({ moduleId: 'travel-packing', apiSlug: 'travel-packing' });
  const vaultDocsCol = useDbModuleCollection<VaultDocRow>({ moduleId: 'document-vault', apiSlug: 'document-vault' });
  const wardrobeCol = useDbModuleCollection<WardrobeRow>({ moduleId: 'wardrobe', apiSlug: 'wardrobe' });

  // Trip form
  const [showTripForm, setShowTripForm] = useState(false);
  const [tripName, setTripName] = useState('');
  const [destination, setDestination] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [budgetInr, setBudgetInr] = useState('');
  const [spentInr, setSpentInr] = useState('');
  const [tripDocIds, setTripDocIds] = useState<string[]>([]);
  const [tripNotes, setTripNotes] = useState('');

  // Itinerary form
  const [itinType, setItinType] = useState('flight');
  const [itinTitle, setItinTitle] = useState('');
  const [bookingRef, setBookingRef] = useState('');
  const [itinLocation, setItinLocation] = useState('');
  const [itinDate, setItinDate] = useState('');
  const [itinCost, setItinCost] = useState('');

  // Packing generator & manual add
  const [packDays, setPackDays] = useState('4');
  const [packOccasions, setPackOccasions] = useState<string[]>(['Casual', 'Travel']);
  const [generatingPack, setGeneratingPack] = useState(false);
  const [manualPackName, setManualPackName] = useState('');
  const [manualPackCat, setManualPackCat] = useState('Essentials');

  const activeTrip = useMemo(() => {
    if (selectedTripId) {
      return tripsCol.items.find((t) => t.id === selectedTripId) || tripsCol.items[0] || null;
    }
    return tripsCol.items[0] || null;
  }, [selectedTripId, tripsCol.items]);

  const vaultDocById = useMemo(() => new Map(vaultDocsCol.items.map((d) => [d.id, d])), [vaultDocsCol.items]);

  const getTripExpenseTotal = (trip: TravelTripRow) => {
    const itinerarySum = itineraryCol.items
      .filter((i) => i.tripId === trip.id)
      .reduce((acc, i) => acc + (Number(i.costInr) || 0), 0);
    return Math.round((itinerarySum + (Number(trip.spentInr) || 0)) * 100) / 100;
  };

  const getTripDocWarnings = (trip: TravelTripRow) => {
    const docs = (trip.vaultDocumentIds || [])
      .map((id) => vaultDocById.get(id))
      .filter((d): d is VaultDocRow => Boolean(d));
    return checkTravelVaultDocumentWarnings(trip.endDate, docs);
  };

  const activeTripItinerary = useMemo(
    () => (activeTrip ? itineraryCol.items.filter((i) => i.tripId === activeTrip.id) : []),
    [activeTrip, itineraryCol.items],
  );

  const activeTripPacking = useMemo(
    () => (activeTrip ? packingCol.items.filter((p) => p.tripId === activeTrip.id) : []),
    [activeTrip, packingCol.items],
  );

  const handleSaveTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tripName.trim() || !destination.trim()) return;
    const saved = await tripsCol.createItem({
      tripName: tripName.trim(),
      destination: destination.trim(),
      startDate: startDate || null,
      endDate: endDate || null,
      budgetInr: Number(budgetInr) || 0,
      spentInr: Number(spentInr) || 0,
      vaultDocumentIds: tripDocIds,
      status: 'planned',
      notes: tripNotes.trim() || null,
    });
    toast.success('Trip saved.');
    setSelectedTripId(saved.id);
    setShowTripForm(false);
    setTripName('');
    setDestination('');
    setStartDate('');
    setEndDate('');
    setBudgetInr('');
    setSpentInr('');
    setTripDocIds([]);
    setTripNotes('');
  };

  const handleAddItinerary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTrip || !itinTitle.trim()) return;
    await itineraryCol.createItem({
      tripId: activeTrip.id,
      itemType: itinType,
      title: itinTitle.trim(),
      bookingRef: bookingRef.trim() || null,
      location: itinLocation.trim() || null,
      startsAt: itinDate ? `${itinDate}T09:00:00.000Z` : null,
      costInr: Number(itinCost) || 0,
    });
    toast.success('Booking added to itinerary.');
    setItinTitle('');
    setBookingRef('');
    setItinLocation('');
    setItinCost('');
  };

  const handleGenerateFromWardrobe = async () => {
    if (!activeTrip) {
      toast.error('Create or select a trip first.');
      return;
    }
    const derivedDays =
      activeTrip.startDate && activeTrip.endDate
        ? Math.max(
            1,
            Math.round(
              (Date.parse(activeTrip.endDate) - Date.parse(activeTrip.startDate)) / 86_400_000,
            ) + 1,
          )
        : Number(packDays) || 4;

    const generated = generateWeatherFreePackingFromWardrobe(wardrobeCol.items, {
      days: Number(packDays) || derivedDays,
      occasions: packOccasions,
    });

    setGeneratingPack(true);
    try {
      const existingNames = new Set(activeTripPacking.map((p) => p.itemName.toLowerCase()));
      let added = 0;
      for (const item of generated) {
        if (existingNames.has(item.itemName.toLowerCase())) continue;
        await packingCol.createItem({
          tripId: activeTrip.id,
          itemName: item.itemName,
          category: item.category,
          packed: false,
          quantity: item.quantity,
          wardrobeItemId: item.wardrobeItemId || null,
          source: item.source,
        });
        added++;
      }
      toast.success(`Added ${added} packing items using your Wardrobe & weather-free rule set.`);
    } finally {
      setGeneratingPack(false);
    }
  };

  const handleAddManualPacking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTrip || !manualPackName.trim()) return;
    await packingCol.createItem({
      tripId: activeTrip.id,
      itemName: manualPackName.trim(),
      category: manualPackCat,
      packed: false,
      quantity: 1,
      source: 'manual',
    });
    setManualPackName('');
  };

  return (
    <ModuleShell
      moduleId="travel"
      actions={
        <Button size="sm" onClick={() => { setTab('trips'); setShowTripForm((v) => !v); }}>
          <Plus className="h-4 w-4" />
          Plan Trip
        </Button>
      }
    >
      <div className="space-y-5">
        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'trips', label: `Trips (${tripsCol.items.length})` },
            { value: 'itinerary', label: `Itinerary & Bookings (${activeTripItinerary.length})` },
            { value: 'packing', label: `Packing List (${activeTripPacking.length})` },
          ]}
        />

        {/* Active trip selector for itinerary/packing tabs */}
        {tab !== 'trips' && tripsCol.items.length > 0 && (
          <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm">
              <Luggage className="h-4 w-4 text-primary" />
              <span className="font-medium text-foreground">Active Trip:</span>
            </div>
            <Select
              value={activeTrip?.id || ''}
              onChange={(e) => setSelectedTripId(e.target.value)}
              className="w-64 h-9"
            >
              {tripsCol.items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.tripName} ({t.destination})
                </option>
              ))}
            </Select>
          </Card>
        )}

        {/* Tab 1: Trips */}
        {tab === 'trips' && (
          <div className="space-y-4">
            {showTripForm && (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-foreground">Plan New Trip</h3>
                  <Button size="icon" variant="ghost" onClick={() => setShowTripForm(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <form onSubmit={handleSaveTrip} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Trip Name *</Label>
                    <Input required value={tripName} onChange={(e) => setTripName(e.target.value)} placeholder="Goa Family Break / Mumbai Offsite" />
                  </div>
                  <div>
                    <Label>Destination *</Label>
                    <Input required value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Goa / Singapore / Jaipur" />
                  </div>
                  <div>
                    <Label>Budget (₹)</Label>
                    <Input type="number" min="0" value={budgetInr} onChange={(e) => setBudgetInr(e.target.value)} />
                  </div>
                  <div>
                    <Label>Start Date</Label>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Return Date</Label>
                    <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Additional Spent (₹)</Label>
                    <Input type="number" min="0" value={spentInr} onChange={(e) => setSpentInr(e.target.value)} placeholder="Food, local cabs, misc" />
                  </div>
                  {vaultDocsCol.items.length > 0 && (
                    <div className="md:col-span-3">
                      <Label>Link Travel Documents from Vault (Passport, Visa, IDs — checked against return date)</Label>
                      <div className="flex flex-wrap gap-2">
                        {vaultDocsCol.items.map((doc) => {
                          const selected = tripDocIds.includes(doc.id);
                          return (
                            <button
                              key={doc.id}
                              type="button"
                              onClick={() =>
                                setTripDocIds(
                                  selected ? tripDocIds.filter((id) => id !== doc.id) : [...tripDocIds, doc.id],
                                )
                              }
                              className={`px-2.5 py-1 text-xs rounded-md border cursor-pointer ${
                                selected ? 'border-primary bg-primary/10 text-foreground font-medium' : 'border-border text-muted-foreground'
                              }`}
                            >
                              {doc.title} {doc.expiryDate ? `(exp ${doc.expiryDate.slice(0, 10)})` : ''}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="md:col-span-3">
                    <Label>Notes</Label>
                    <Input value={tripNotes} onChange={(e) => setTripNotes(e.target.value)} />
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowTripForm(false)}>Cancel</Button>
                    <Button type="submit">Save Trip</Button>
                  </div>
                </form>
              </Card>
            )}

            {tripsCol.items.length === 0 ? (
              <EmptyState
                title="No trips planned"
                description="Plan trips with itinerary bookings, Vault document expiry checks against your return date, Wardrobe-powered packing lists, and trip expense totals."
                actionLabel="Plan First Trip"
                onAction={() => setShowTripForm(true)}
              />
            ) : (
              <div className="space-y-3">
                {tripsCol.items.map((trip) => {
                  const warnings = getTripDocWarnings(trip);
                  const totalExpense = getTripExpenseTotal(trip);
                  const linkedDocs = (trip.vaultDocumentIds || [])
                    .map((id) => vaultDocById.get(id))
                    .filter((d): d is VaultDocRow => Boolean(d));

                  return (
                    <Card key={trip.id} className="p-4 space-y-3">
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-foreground">{trip.tripName}</span>
                            <span className="text-xs text-muted-foreground">
                              {trip.destination} · {trip.status}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground tabular-nums font-mono">
                            {trip.startDate ? trip.startDate.slice(0, 10) : 'TBD'} → {trip.endDate ? trip.endDate.slice(0, 10) : 'TBD'}
                            {' · '}Budget {formatINR(Number(trip.budgetInr) || 0)}
                            {' · '}Total Expense {formatINR(totalExpense)}
                          </p>
                          {linkedDocs.length > 0 && (
                            <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                              <FileText className="h-3.5 w-3.5" />
                              Vault docs: {linkedDocs.map((d) => d.title).join(', ')}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSelectedTripId(trip.id);
                              setTab('itinerary');
                            }}
                          >
                            Itinerary
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSelectedTripId(trip.id);
                              setTab('packing');
                            }}
                          >
                            Packing
                          </Button>
                          <Button size="icon" variant="ghost" onClick={() => void tripsCol.deleteItem(trip.id)}>
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        </div>
                      </div>

                      {warnings.length > 0 && (
                        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 space-y-1">
                          {warnings.map((w) => (
                            <p key={w.documentId} className="text-xs text-destructive font-medium flex items-center gap-1.5">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              {w.message}
                            </p>
                          ))}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Itinerary & Bookings */}
        {tab === 'itinerary' && activeTrip && (
          <div className="space-y-4">
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground mb-3">Add Flight / Train / Stay / Activity</h3>
              <form onSubmit={handleAddItinerary} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label>Type</Label>
                  <Select value={itinType} onChange={(e) => setItinType(e.target.value)}>
                    <option value="flight">Flight</option>
                    <option value="train">Train</option>
                    <option value="hotel">Hotel / Stay</option>
                    <option value="car">Cab / Rental</option>
                    <option value="activity">Activity / Ticket</option>
                    <option value="other">Other</option>
                  </Select>
                </div>
                <div>
                  <Label>Title *</Label>
                  <Input required value={itinTitle} onChange={(e) => setItinTitle(e.target.value)} placeholder="IndiGo 6E-402 BLR→GOI" />
                </div>
                <div>
                  <Label>PNR / Booking Ref</Label>
                  <Input value={bookingRef} onChange={(e) => setBookingRef(e.target.value)} />
                </div>
                <div>
                  <Label>Date</Label>
                  <Input type="date" value={itinDate} onChange={(e) => setItinDate(e.target.value)} />
                </div>
                <div>
                  <Label>Location / Terminal</Label>
                  <Input value={itinLocation} onChange={(e) => setItinLocation(e.target.value)} />
                </div>
                <div>
                  <Label>Booking Cost (₹)</Label>
                  <Input type="number" min="0" value={itinCost} onChange={(e) => setItinCost(e.target.value)} />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <Button type="submit" size="sm"><Plus className="h-4 w-4" />Add Booking</Button>
                </div>
              </form>
            </Card>

            <Card className="divide-y divide-border overflow-hidden">
              <div className="p-3.5 flex items-center justify-between text-xs text-muted-foreground">
                <span>Bookings for <strong className="text-foreground">{activeTrip.tripName}</strong></span>
                <span className="tabular-nums font-mono font-semibold text-foreground">
                  Trip Expense Total: {formatINR(getTripExpenseTotal(activeTrip))}
                </span>
              </div>
              {activeTripItinerary.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">No bookings added yet.</p>
              ) : (
                activeTripItinerary.map((item) => (
                  <div key={item.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-medium text-foreground">{item.title} · {item.itemType}</p>
                      <p className="text-muted-foreground tabular-nums font-mono">
                        {item.startsAt ? item.startsAt.slice(0, 10) : 'No date'}
                        {item.bookingRef ? ` · Ref: ${item.bookingRef}` : ''}
                        {item.location ? ` · ${item.location}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-semibold tabular-nums font-mono">{formatINR(Number(item.costInr) || 0)}</span>
                      <Button size="icon" variant="ghost" onClick={() => void itineraryCol.deleteItem(item.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </Card>
          </div>
        )}

        {/* Tab 3: Weather-Free Packing List from Wardrobe */}
        {tab === 'packing' && activeTrip && (
          <div className="space-y-4">
            <Card className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Generate Packing List from Wardrobe (Weather-Free Rules)</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Select trip duration and occasions. Picks active items from your Wardrobe ({wardrobeCol.items.length} items) plus standard travel essentials without external weather lookups.
                  </p>
                </div>
                <Button size="sm" onClick={() => void handleGenerateFromWardrobe()} disabled={generatingPack}>
                  <Sparkles className="h-4 w-4" />
                  {generatingPack ? 'Generating...' : 'Generate from Wardrobe'}
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div>
                  <Label>Trip Duration (Days)</Label>
                  <Input type="number" min="1" max="30" value={packDays} onChange={(e) => setPackDays(e.target.value)} />
                </div>
                <div className="md:col-span-2">
                  <Label>Occasions</Label>
                  <div className="flex flex-wrap gap-2">
                    {PACKING_OCCASIONS.map((occ) => {
                      const active = packOccasions.includes(occ);
                      return (
                        <button
                          key={occ}
                          type="button"
                          onClick={() =>
                            setPackOccasions(
                              active ? packOccasions.filter((o) => o !== occ) : [...packOccasions, occ],
                            )
                          }
                          className={`px-2.5 py-1 text-xs rounded-md border cursor-pointer ${
                            active ? 'border-primary bg-primary/10 text-foreground font-medium' : 'border-border text-muted-foreground'
                          }`}
                        >
                          {occ}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </Card>

            <Card className="p-4">
              <form onSubmit={handleAddManualPacking} className="flex flex-wrap items-end gap-2">
                <div className="flex-1 min-w-44">
                  <Label>Add Custom Item</Label>
                  <Input value={manualPackName} onChange={(e) => setManualPackName(e.target.value)} placeholder="Universal adapter, sunscreen..." />
                </div>
                <div className="w-36">
                  <Label>Category</Label>
                  <Input value={manualPackCat} onChange={(e) => setManualPackCat(e.target.value)} />
                </div>
                <Button type="submit" size="sm">Add</Button>
              </form>
            </Card>

            <Card className="divide-y divide-border overflow-hidden">
              {activeTripPacking.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  No packing items yet. Click &ldquo;Generate from Wardrobe&rdquo; above to build a checklist automatically.
                </p>
              ) : (
                activeTripPacking.map((item) => (
                  <div key={item.id} className="p-3.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => void packingCol.updateItem(item.id, { packed: !item.packed })}
                      className="flex items-center gap-3 text-left flex-1 cursor-pointer"
                    >
                      {item.packed ? (
                        <CheckSquare className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <Square className="h-4 w-4 text-muted-foreground shrink-0" />
                      )}
                      <div>
                        <p className={`text-sm ${item.packed ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
                          {item.itemName} {item.quantity > 1 ? `× ${item.quantity}` : ''}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {item.category} · {item.source === 'wardrobe' ? 'From Wardrobe' : item.source === 'rule' ? 'Rule Set' : 'Manual'}
                        </p>
                      </div>
                    </button>
                    <Button size="icon" variant="ghost" onClick={() => void packingCol.deleteItem(item.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                ))
              )}
            </Card>
          </div>
        )}
      </div>
    </ModuleShell>
  );
};
