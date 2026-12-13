import React, { useEffect, useState } from 'react';
import { Car, ExternalLink, PawPrint, Plane, Plus } from 'lucide-react';
import { Button, Card, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import type {
  PersonTravelTicket,
  PetTransportPlan,
  TransportPlan,
  VehicleTransportMode,
} from '../../../lib/relocation-move-engine';
import { formatINR } from '../../../lib/utils';
import type { MoveTransportBundle } from './moveTypes';

interface Props {
  bundle: MoveTransportBundle;
  onSavePlanPatch: (patch: Record<string, unknown>, message?: string) => Promise<boolean>;
}

export const MoveTransportSubPanel: React.FC<Props> = ({ bundle, onSavePlanPatch }) => {
  const { movePlan, linkedModules } = bundle;
  const [tp, setTp] = useState<TransportPlan>(movePlan.transport_plan);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTp(movePlan.transport_plan);
  }, [movePlan.transport_plan]);

  // Add ticket fields
  const [travellerName, setTravellerName] = useState('');
  const [mode, setMode] = useState<PersonTravelTicket['mode']>('flight');
  const [carrier, setCarrier] = useState('');
  const [departDate, setDepartDate] = useState('');
  const [departTime, setDepartTime] = useState('');
  const [luggage, setLuggage] = useState('15kg check-in + 7kg cabin');
  const [ticketCost, setTicketCost] = useState('');
  const [bookingRef, setBookingRef] = useState('');

  // Add travel-day timeline event
  const [eventTime, setEventTime] = useState('12:00');
  const [eventTitle, setEventTitle] = useState('');

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSavePlanPatch({ transport_plan: tp }, 'Saved People, Vehicle & Pet transport plan.');
    } finally {
      setSaving(false);
    }
  };

  const peopleTotal = tp.peopleTickets.reduce((s, t) => s + t.costInr, 0);

  return (
    <div className="space-y-6">
      {/* 1. PEOPLE TRAVEL & TRAVEL-DAY TIMELINE */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Plane className="h-4 w-4 text-primary" />
              <span>People Travel, Luggage &amp; Travel-Day Timeline</span>
            </h3>
            <p className="text-xs text-muted-foreground">
              Track family tickets, luggage allowances &amp; moving-day checkpoints. Total tickets:{' '}
              <span className="font-mono tabular-nums text-foreground">{formatINR(peopleTotal)}</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            {linkedModules.travelTrips.length > 0 && (
              <Select
                value={tp.linkedTravelTripId}
                onChange={(e) => setTp({ ...tp, linkedTravelTripId: e.target.value })}
                className="h-8 text-xs w-48"
                aria-label="Link Travel trip"
              >
                <option value="">Link to Travel Trip...</option>
                {linkedModules.travelTrips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.destination})
                  </option>
                ))}
              </Select>
            )}
            <a
              href="/personal/plan-learn/travel"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline whitespace-nowrap"
            >
              <span>Open Travel</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {/* Tickets list */}
        <div className="divide-y divide-border">
          {tp.peopleTickets.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">No travel tickets added yet.</p>
          ) : (
            tp.peopleTickets.map((t) => (
              <div key={t.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <div className="font-medium text-foreground">
                    {t.travellerName} · {t.mode.toUpperCase()} {t.carrier ? `(${t.carrier})` : ''}
                    {t.bookingRefLast4 ? ` · Ref ${t.bookingRefLast4}` : ''}
                  </div>
                  <div className="text-muted-foreground font-mono tabular-nums">
                    {t.departDate || 'Date TBD'} {t.departTime ? `at ${t.departTime}` : ''} · {t.luggageAllowance} ·{' '}
                    {formatINR(t.costInr)}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={t.booked}
                      onChange={(e) =>
                        setTp({
                          ...tp,
                          peopleTickets: tp.peopleTickets.map((x) =>
                            x.id === t.id ? { ...x, booked: e.target.checked } : x,
                          ),
                        })
                      }
                    />
                    <span>Booked</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setTp({
                        ...tp,
                        peopleTickets: tp.peopleTickets.filter((x) => x.id !== t.id),
                      })
                    }
                    className="text-muted-foreground hover:text-red-500"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Quick add ticket */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 pt-1">
          <Input
            value={travellerName}
            onChange={(e) => setTravellerName(e.target.value)}
            placeholder="Traveller"
            className="h-8 text-xs"
          />
          <Select
            value={mode}
            onChange={(e) => setMode(e.target.value as PersonTravelTicket['mode'])}
            className="h-8 text-xs"
          >
            <option value="flight">Flight</option>
            <option value="train">Train</option>
            <option value="bus">Bus</option>
            <option value="car">Car</option>
            <option value="other">Other</option>
          </Select>
          <Input
            value={carrier}
            onChange={(e) => setCarrier(e.target.value)}
            placeholder="Airline / Train"
            className="h-8 text-xs"
          />
          <Input
            type="date"
            value={departDate}
            onChange={(e) => setDepartDate(e.target.value)}
            className="h-8 text-xs"
          />
          <Input
            value={departTime}
            onChange={(e) => setDepartTime(e.target.value)}
            placeholder="Time (09:30)"
            className="h-8 text-xs"
          />
          <Input
            value={luggage}
            onChange={(e) => setLuggage(e.target.value)}
            placeholder="Luggage limit"
            className="h-8 text-xs"
          />
          <Input
            type="number"
            min="0"
            value={ticketCost}
            onChange={(e) => setTicketCost(e.target.value)}
            placeholder="Cost INR"
            className="h-8 text-xs font-mono"
          />
          <div className="flex gap-1">
            <Input
              value={bookingRef}
              onChange={(e) => setBookingRef(e.target.value)}
              placeholder="PNR last 4"
              className="h-8 text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!travellerName.trim()) return;
                setTp({
                  ...tp,
                  peopleTickets: [
                    ...tp.peopleTickets,
                    {
                      id: `tkt-${Date.now()}`,
                      travellerName: travellerName.trim(),
                      mode,
                      carrier: carrier.trim(),
                      bookingRefLast4: bookingRef.trim(),
                      departDate: departDate || null,
                      departTime: departTime.trim(),
                      arriveTime: '',
                      luggageAllowance: luggage.trim(),
                      costInr: Math.max(0, Number(ticketCost) || 0),
                      booked: false,
                      notes: '',
                    },
                  ],
                });
                setTravellerName('');
                setTicketCost('');
                setBookingRef('');
              }}
            >
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Travel-day timeline */}
        <div className="border-t border-border pt-4 space-y-2.5">
          <div className="text-xs font-semibold text-foreground">Travel-Day Timeline</div>
          <div className="space-y-1.5">
            {tp.travelDayTimeline.map((ev) => (
              <div key={ev.id} className="flex items-center justify-between gap-2 text-xs py-1">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ev.done}
                    onChange={(e) =>
                      setTp({
                        ...tp,
                        travelDayTimeline: tp.travelDayTimeline.map((x) =>
                          x.id === ev.id ? { ...x, done: e.target.checked } : x,
                        ),
                      })
                    }
                  />
                  <span className="font-mono tabular-nums text-muted-foreground w-12 shrink-0">
                    {ev.time || '--:--'}
                  </span>
                  <span className={ev.done ? 'line-through text-muted-foreground' : 'text-foreground'}>
                    {ev.title}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setTp({
                      ...tp,
                      travelDayTimeline: tp.travelDayTimeline.filter((x) => x.id !== ev.id),
                    })
                  }
                  className="text-muted-foreground hover:text-red-500"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Input
              value={eventTime}
              onChange={(e) => setEventTime(e.target.value)}
              placeholder="HH:MM"
              className="h-8 text-xs font-mono w-24"
            />
            <Input
              value={eventTitle}
              onChange={(e) => setEventTitle(e.target.value)}
              placeholder="Add travel-day step..."
              className="h-8 text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!eventTitle.trim()) return;
                setTp({
                  ...tp,
                  travelDayTimeline: [
                    ...tp.travelDayTimeline,
                    { id: `td-${Date.now()}`, time: eventTime.trim(), title: eventTitle.trim(), done: false, notes: '' },
                  ],
                });
                setEventTitle('');
              }}
            >
              Add Step
            </Button>
          </div>
        </div>
      </Card>

      {/* 2. OWN VEHICLE & 3. PETS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Car className="h-4 w-4 text-primary" />
                <span>Own Vehicle Transport</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                Drive yourself, ship via vehicle carrier, or book Indian Railways parcel.
              </p>
            </div>
            <a
              href="/personal/home-things/vehicles"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline shrink-0"
            >
              <span>Vehicles</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="veh-mode">Transport Mode</Label>
              <Select
                id="veh-mode"
                value={tp.ownVehicle.mode}
                onChange={(e) =>
                  setTp({
                    ...tp,
                    ownVehicle: { ...tp.ownVehicle, mode: e.target.value as VehicleTransportMode },
                  })
                }
              >
                <option value="none">Not moving a vehicle</option>
                <option value="drive">Drive myself (road trip)</option>
                <option value="carrier">Dedicated car / bike carrier</option>
                <option value="train">Indian Railways parcel / luggage</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="veh-link">Link Existing Vehicle</Label>
              <Select
                id="veh-link"
                value={tp.ownVehicle.linkedVehicleId}
                onChange={(e) => {
                  const chosen = linkedModules.vehicles.find((v) => v.id === e.target.value);
                  setTp({
                    ...tp,
                    ownVehicle: {
                      ...tp.ownVehicle,
                      linkedVehicleId: e.target.value,
                      vehicleLabel: chosen ? `${chosen.name} (${chosen.vehicleType})` : tp.ownVehicle.vehicleLabel,
                      registrationLast4: chosen?.registrationLast4 || tp.ownVehicle.registrationLast4,
                    },
                  });
                }}
              >
                <option value="">Select from Vehicles...</option>
                {linkedModules.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.vehicleType})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="veh-label">Vehicle Label</Label>
              <Input
                id="veh-label"
                value={tp.ownVehicle.vehicleLabel}
                onChange={(e) =>
                  setTp({ ...tp, ownVehicle: { ...tp.ownVehicle, vehicleLabel: e.target.value } })
                }
                placeholder="e.g., Honda City / Activa"
              />
            </div>
            <div>
              <Label htmlFor="veh-reg">Registration (Last 4 Only)</Label>
              <Input
                id="veh-reg"
                value={tp.ownVehicle.registrationLast4}
                onChange={(e) =>
                  setTp({ ...tp, ownVehicle: { ...tp.ownVehicle, registrationLast4: e.target.value } })
                }
                placeholder="XXXX-1234"
              />
            </div>
            <div>
              <Label htmlFor="veh-disp">Dispatch / Drive Date</Label>
              <Input
                id="veh-disp"
                type="date"
                value={tp.ownVehicle.dispatchDate ?? ''}
                onChange={(e) =>
                  setTp({ ...tp, ownVehicle: { ...tp.ownVehicle, dispatchDate: e.target.value || null } })
                }
              />
            </div>
            <div>
              <Label htmlFor="veh-arr">Expected Arrival Date</Label>
              <Input
                id="veh-arr"
                type="date"
                value={tp.ownVehicle.expectedArrivalDate ?? ''}
                onChange={(e) =>
                  setTp({
                    ...tp,
                    ownVehicle: { ...tp.ownVehicle, expectedArrivalDate: e.target.value || null },
                  })
                }
              />
            </div>
            <div>
              <Label htmlFor="veh-est">Estimated Cost (INR)</Label>
              <Input
                id="veh-est"
                type="number"
                min="0"
                value={tp.ownVehicle.estimatedCostInr}
                onChange={(e) =>
                  setTp({
                    ...tp,
                    ownVehicle: { ...tp.ownVehicle, estimatedCostInr: Math.max(0, Number(e.target.value) || 0) },
                  })
                }
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <Label htmlFor="veh-act">Actual Cost (INR)</Label>
              <Input
                id="veh-act"
                type="number"
                min="0"
                value={tp.ownVehicle.actualCostInr}
                onChange={(e) =>
                  setTp({
                    ...tp,
                    ownVehicle: { ...tp.ownVehicle, actualCostInr: Math.max(0, Number(e.target.value) || 0) },
                  })
                }
                className="font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="text-xs font-semibold text-foreground">Vehicle Documents Checklist</div>
            {tp.ownVehicle.documentsChecklist.map((doc) => (
              <label key={doc.id} className="flex items-center gap-2 text-xs cursor-pointer py-0.5">
                <input
                  type="checkbox"
                  checked={doc.ready}
                  onChange={(e) =>
                    setTp({
                      ...tp,
                      ownVehicle: {
                        ...tp.ownVehicle,
                        documentsChecklist: tp.ownVehicle.documentsChecklist.map((d) =>
                          d.id === doc.id ? { ...d, ready: e.target.checked } : d,
                        ),
                      },
                    })
                  }
                />
                <span className={doc.ready ? 'line-through text-muted-foreground' : 'text-foreground'}>
                  {doc.label}
                </span>
              </label>
            ))}
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <PawPrint className="h-4 w-4 text-primary" />
                <span>Pet Transport &amp; Carrier Rules</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                Vaccination records, vet certificate &amp; direct verification of airline/train carrier rules.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={tp.pets.hasPets}
                onChange={(e) => setTp({ ...tp, pets: { ...tp.pets, hasPets: e.target.checked } })}
              />
              <span>Moving with pets</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="pet-names">Pet Name(s) &amp; Breed / Type</Label>
              <Input
                id="pet-names"
                value={tp.pets.petNamesAndType}
                onChange={(e) => setTp({ ...tp, pets: { ...tp.pets, petNamesAndType: e.target.value } })}
                placeholder="e.g., Bruno (Labrador, 26kg)"
              />
            </div>
            <div>
              <Label htmlFor="pet-mode">Travel Mode</Label>
              <Select
                id="pet-mode"
                value={tp.pets.travelMode}
                onChange={(e) =>
                  setTp({
                    ...tp,
                    pets: { ...tp.pets, travelMode: e.target.value as PetTransportPlan['travelMode'] },
                  })
                }
              >
                <option value="car">Private Car / Road</option>
                <option value="train_ac1">Indian Railways AC 1st Class Coupe</option>
                <option value="cabin">Airline Cabin</option>
                <option value="cargo">Airline Manifest Cargo</option>
                <option value="pet_relocator">Specialist Pet Relocator</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="pet-carrier">Carrier / Airline / Relocator</Label>
              <Input
                id="pet-carrier"
                value={tp.pets.carrierName}
                onChange={(e) => setTp({ ...tp, pets: { ...tp.pets, carrierName: e.target.value } })}
                placeholder="e.g., Air India / IRCTC"
              />
            </div>
            <div>
              <Label htmlFor="pet-cert">Fit-to-Travel Vet Cert Date</Label>
              <Input
                id="pet-cert"
                type="date"
                value={tp.pets.fitToFlyCertDate ?? ''}
                onChange={(e) =>
                  setTp({ ...tp, pets: { ...tp.pets, fitToFlyCertDate: e.target.value || null } })
                }
              />
            </div>
            <div>
              <Label htmlFor="pet-est">Estimated Cost (INR)</Label>
              <Input
                id="pet-est"
                type="number"
                min="0"
                value={tp.pets.estimatedCostInr}
                onChange={(e) =>
                  setTp({
                    ...tp,
                    pets: { ...tp.pets, estimatedCostInr: Math.max(0, Number(e.target.value) || 0) },
                  })
                }
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <Label htmlFor="pet-vault">Vaccination Record Vault Ref</Label>
              <Input
                id="pet-vault"
                value={tp.pets.vetVaultRef}
                onChange={(e) => setTp({ ...tp, pets: { ...tp.pets, vetVaultRef: e.target.value } })}
                placeholder="Vault document ID"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={tp.pets.vaccinationUpToDate}
                onChange={(e) =>
                  setTp({ ...tp, pets: { ...tp.pets, vaccinationUpToDate: e.target.checked } })
                }
              />
              <span>Rabies &amp; core vaccinations up to date (record stored in Vault)</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={tp.pets.carrierRulesChecked}
                onChange={(e) =>
                  setTp({ ...tp, pets: { ...tp.pets, carrierRulesChecked: e.target.checked } })
                }
              />
              <span>Verified current crate size, booking lead-time &amp; policy directly with carrier</span>
            </label>
          </div>

          <div>
            <Label htmlFor="pet-rules">Carrier Rules &amp; Comfort Notes</Label>
            <Textarea
              id="pet-rules"
              rows={2}
              value={tp.pets.carrierRulesNotes}
              onChange={(e) => setTp({ ...tp, pets: { ...tp.pets, carrierRulesNotes: e.target.value } })}
            />
          </div>
        </Card>
      </div>

      <div className="flex justify-end">
        <Button size="sm" onClick={() => void handleSave()} disabled={saving}>
          {saving ? 'Saving...' : 'Save Transport Plan'}
        </Button>
      </div>
    </div>
  );
};
