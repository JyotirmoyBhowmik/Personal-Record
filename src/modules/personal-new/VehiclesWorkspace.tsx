import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Plus,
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
  decryptString,
  encryptString,
  type EncryptedEnvelope,
} from '../../lib/crypto';
import {
  computeVehicleAnalytics,
  daysUntilDate,
  maskSensitiveIdentifier,
} from '../../lib/engines/personalModulesEngine';
import { formatINR } from '../../lib/utils';

interface VehicleRow extends DbCollectionItem {
  name: string;
  vehicleType: string;
  registrationNumber?: string | null;
  registrationEncrypted?: EncryptedEnvelope | null;
  makeModel?: string | null;
  modelYear?: number | null;
  fuelType: string;
  fastagId?: string | null;
  odometerKm: number;
  insuranceExpiryDate?: string | null;
  pucExpiryDate?: string | null;
  registrationExpiryDate?: string | null;
  documentIds: string[];
  status: string;
}

interface VehicleServiceRow extends DbCollectionItem {
  vehicleId?: string | null;
  serviceDate: string;
  odometerKm: number;
  serviceType: string;
  garageName?: string | null;
  costInr: number | string;
  nextServiceDate?: string | null;
  notes?: string | null;
}

interface VehicleFuelRow extends DbCollectionItem {
  vehicleId?: string | null;
  filledOn: string;
  odometerKm: number;
  litersOrKwh: number | string;
  totalCost: number | string;
  station?: string | null;
}

interface VehicleFastagRow extends DbCollectionItem {
  vehicleId?: string | null;
  txnDate: string;
  plazaOrLabel: string;
  txnType: string;
  amountInr: number | string;
  balanceAfter?: number | string | null;
  notes?: string | null;
}

interface VaultDocSummary extends DbCollectionItem {
  title: string;
}

type VehicleTab = 'garage' | 'service' | 'fuel-fastag';

export const VehiclesWorkspace: React.FC = () => {
  const [tab, setTab] = useState<VehicleTab>('garage');
  const [passphrase, setPassphrase] = useState('');
  const [revealedRegs, setRevealedRegs] = useState<Record<string, string>>({});

  const vehiclesCol = useDbModuleCollection<VehicleRow>({ moduleId: 'vehicles', apiSlug: 'vehicles' });
  const serviceCol = useDbModuleCollection<VehicleServiceRow>({ moduleId: 'vehicle-service-logs', apiSlug: 'vehicle-service-logs' });
  const fuelCol = useDbModuleCollection<VehicleFuelRow>({ moduleId: 'vehicle-fuel-logs', apiSlug: 'vehicle-fuel-logs' });
  const fastagCol = useDbModuleCollection<VehicleFastagRow>({ moduleId: 'vehicle-fastag-logs', apiSlug: 'vehicle-fastag-logs' });
  const vaultDocsCol = useDbModuleCollection<VaultDocSummary>({ moduleId: 'document-vault', apiSlug: 'document-vault' });

  // Vehicle form
  const [showVehForm, setShowVehForm] = useState(false);
  const [name, setName] = useState('');
  const [vehicleType, setVehicleType] = useState('car');
  const [regPlain, setRegPlain] = useState('');
  const [makeModel, setMakeModel] = useState('');
  const [modelYear, setModelYear] = useState('');
  const [fuelType, setFuelType] = useState('petrol');
  const [fastagId, setFastagId] = useState('');
  const [odometerKm, setOdometerKm] = useState('0');
  const [insuranceExpiryDate, setInsuranceExpiryDate] = useState('');
  const [pucExpiryDate, setPucExpiryDate] = useState('');
  const [registrationExpiryDate, setRegistrationExpiryDate] = useState('');
  const [docIds, setDocIds] = useState<string[]>([]);

  // Service form
  const [showServiceForm, setShowServiceForm] = useState(false);
  const [svcVehicleId, setSvcVehicleId] = useState('');
  const [serviceDate, setServiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [svcOdometer, setSvcOdometer] = useState('');
  const [serviceType, setServiceType] = useState('periodic');
  const [garageName, setGarageName] = useState('');
  const [svcCost, setSvcCost] = useState('');
  const [nextServiceDate, setNextServiceDate] = useState('');
  const [svcNotes, setSvcNotes] = useState('');

  // Fuel form
  const [showFuelForm, setShowFuelForm] = useState(false);
  const [fuelVehicleId, setFuelVehicleId] = useState('');
  const [filledOn, setFilledOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [fuelOdometer, setFuelOdometer] = useState('');
  const [litersOrKwh, setLitersOrKwh] = useState('');
  const [fuelCost, setFuelCost] = useState('');
  const [station, setStation] = useState('');

  // FASTag form
  const [showFastagForm, setShowFastagForm] = useState(false);
  const [tagVehicleId, setTagVehicleId] = useState('');
  const [txnDate, setTxnDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [plazaOrLabel, setPlazaOrLabel] = useState('');
  const [txnType, setTxnType] = useState('toll');
  const [tagAmount, setTagAmount] = useState('');
  const [balanceAfter, setBalanceAfter] = useState('');

  const vehicleById = useMemo(() => new Map(vehiclesCol.items.map((v) => [v.id, v])), [vehiclesCol.items]);
  const vaultDocById = useMemo(() => new Map(vaultDocsCol.items.map((d) => [d.id, d])), [vaultDocsCol.items]);

  const analyticsByVehicle = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeVehicleAnalytics>>();
    for (const v of vehiclesCol.items) {
      map.set(
        v.id,
        computeVehicleAnalytics({
          currentOdometerKm: v.odometerKm,
          fuelLogs: fuelCol.items.filter((f) => f.vehicleId === v.id),
          serviceLogs: serviceCol.items.filter((s) => s.vehicleId === v.id),
          fastagLogs: fastagCol.items.filter((t) => t.vehicleId === v.id),
        }),
      );
    }
    return map;
  }, [fastagCol.items, fuelCol.items, serviceCol.items, vehiclesCol.items]);

  const fleetAnalytics = useMemo(
    () =>
      computeVehicleAnalytics({
        fuelLogs: fuelCol.items,
        serviceLogs: serviceCol.items,
        fastagLogs: fastagCol.items,
      }),
    [fastagCol.items, fuelCol.items, serviceCol.items],
  );

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    let encryptedReg: EncryptedEnvelope | null = null;
    let maskedReg: string | null = null;

    if (regPlain.trim()) {
      if (passphrase.trim().length < 4) {
        toast.error('Enter your encryption passphrase (4+ chars) to encrypt the vehicle registration number in-browser.');
        return;
      }
      encryptedReg = await encryptString(regPlain.trim().toUpperCase(), passphrase.trim());
      maskedReg = maskSensitiveIdentifier(regPlain.trim().toUpperCase(), 4);
    }

    await vehiclesCol.createItem({
      name: name.trim(),
      vehicleType,
      registrationNumber: maskedReg,
      registrationEncrypted: encryptedReg,
      makeModel: makeModel.trim() || null,
      modelYear: modelYear ? Number(modelYear) : null,
      fuelType,
      fastagId: fastagId.trim() || null,
      odometerKm: Number(odometerKm) || 0,
      insuranceExpiryDate: insuranceExpiryDate || null,
      pucExpiryDate: pucExpiryDate || null,
      registrationExpiryDate: registrationExpiryDate || null,
      documentIds: docIds,
      status: 'active',
    });
    toast.success('Vehicle added to garage.');
    setShowVehForm(false);
    setName('');
    setRegPlain('');
    setMakeModel('');
    setModelYear('');
    setFastagId('');
    setOdometerKm('0');
    setInsuranceExpiryDate('');
    setPucExpiryDate('');
    setRegistrationExpiryDate('');
    setDocIds([]);
  };

  const handleToggleRevealReg = async (v: VehicleRow) => {
    if (revealedRegs[v.id]) {
      setRevealedRegs((prev) => {
        const next = { ...prev };
        delete next[v.id];
        return next;
      });
      return;
    }
    if (!v.registrationEncrypted) {
      toast.message('No encrypted registration stored for this vehicle.');
      return;
    }
    if (passphrase.trim().length < 4) {
      toast.error('Enter your encryption passphrase above to decrypt registration numbers.');
      return;
    }
    try {
      const plain = await decryptString(v.registrationEncrypted, passphrase.trim());
      setRevealedRegs((prev) => ({ ...prev, [v.id]: plain }));
    } catch {
      toast.error('Could not decrypt registration. Check your passphrase.');
    }
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    const odo = Number(svcOdometer) || 0;
    await serviceCol.createItem({
      vehicleId: svcVehicleId || null,
      serviceDate,
      odometerKm: odo,
      serviceType,
      garageName: garageName.trim() || null,
      costInr: Number(svcCost) || 0,
      nextServiceDate: nextServiceDate || null,
      notes: svcNotes.trim() || null,
    });
    if (svcVehicleId && odo > 0) {
      const v = vehicleById.get(svcVehicleId);
      if (v && odo > (v.odometerKm || 0)) {
        await vehiclesCol.updateItem(svcVehicleId, { odometerKm: odo });
      }
    }
    toast.success('Service record logged.');
    setShowServiceForm(false);
    setSvcOdometer('');
    setGarageName('');
    setSvcCost('');
    setNextServiceDate('');
    setSvcNotes('');
  };

  const handleSaveFuel = async (e: React.FormEvent) => {
    e.preventDefault();
    const odo = Number(fuelOdometer) || 0;
    await fuelCol.createItem({
      vehicleId: fuelVehicleId || null,
      filledOn,
      odometerKm: odo,
      litersOrKwh: Number(litersOrKwh) || 0,
      totalCost: Number(fuelCost) || 0,
      station: station.trim() || null,
    });
    if (fuelVehicleId && odo > 0) {
      const v = vehicleById.get(fuelVehicleId);
      if (v && odo > (v.odometerKm || 0)) {
        await vehiclesCol.updateItem(fuelVehicleId, { odometerKm: odo });
      }
    }
    toast.success('Fuel / charge log saved.');
    setShowFuelForm(false);
    setFuelOdometer('');
    setLitersOrKwh('');
    setFuelCost('');
    setStation('');
  };

  const handleSaveFastag = async (e: React.FormEvent) => {
    e.preventDefault();
    await fastagCol.createItem({
      vehicleId: tagVehicleId || null,
      txnDate,
      plazaOrLabel: plazaOrLabel.trim() || (txnType === 'recharge' ? 'FASTag Recharge' : 'Toll Plaza'),
      txnType,
      amountInr: Number(tagAmount) || 0,
      balanceAfter: balanceAfter ? Number(balanceAfter) : null,
    });
    toast.success('FASTag entry logged.');
    setShowFastagForm(false);
    setPlazaOrLabel('');
    setTagAmount('');
    setBalanceAfter('');
  };

  return (
    <ModuleShell
      moduleId="vehicles"
      actions={
        <Button size="sm" onClick={() => { setTab('garage'); setShowVehForm((v) => !v); }}>
          <Plus className="h-4 w-4" />
          Add Vehicle
        </Button>
      }
    >
      <div className="space-y-5">
        {/* Encryption Passphrase Bar */}
        <Card className="p-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
            <div className="flex items-center gap-2.5 text-sm">
              <KeyRound className="h-4 w-4 text-primary shrink-0" />
              <div>
                <p className="font-medium text-foreground">Browser-encrypted registration numbers (AES-256-GCM)</p>
                <p className="text-xs text-muted-foreground">
                  Full vehicle registration plates are encrypted locally in-browser; only the masked suffix is stored in plaintext.
                </p>
              </div>
            </div>
            <Input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Encryption passphrase..."
              className="w-52 h-9"
            />
          </div>
        </Card>

        {/* Fleet KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Vehicles</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">{vehiclesCol.items.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">Active garage</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Fuel Spend</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">{formatINR(fleetAnalytics.totalFuelSpendInr)}</p>
            <p className="mt-1 text-xs text-muted-foreground">{fuelCol.items.length} fills logged</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Service + FASTag Tolls</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">
              {formatINR(fleetAnalytics.totalServiceSpendInr + fleetAnalytics.totalFastagTollSpendInr)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              FASTag tolls: {formatINR(fleetAnalytics.totalFastagTollSpendInr)}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Total Operating Spend</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">{formatINR(fleetAnalytics.totalOperatingCostInr)}</p>
            <p className="mt-1 text-xs text-muted-foreground">Per-vehicle ₹/km shown below</p>
          </Card>
        </div>

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'garage', label: `Garage (${vehiclesCol.items.length})` },
            { value: 'service', label: `Service History (${serviceCol.items.length})` },
            { value: 'fuel-fastag', label: `Fuel & FASTag (${fuelCol.items.length + fastagCol.items.length})` },
          ]}
        />

        {/* Garage Tab */}
        {tab === 'garage' && (
          <div className="space-y-4">
            {showVehForm && (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-foreground">Add Vehicle</h3>
                  <Button size="icon" variant="ghost" onClick={() => setShowVehForm(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <form onSubmit={handleSaveVehicle} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Nickname / Label *</Label>
                    <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="City Hatchback / Family SUV" />
                  </div>
                  <div>
                    <Label>Type</Label>
                    <Select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)}>
                      <option value="car">Car</option>
                      <option value="motorcycle">Motorcycle</option>
                      <option value="scooter">Scooter</option>
                      <option value="ev">EV</option>
                      <option value="bicycle">Bicycle</option>
                      <option value="other">Other</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Registration Plate (Browser-Encrypted)</Label>
                    <Input value={regPlain} onChange={(e) => setRegPlain(e.target.value)} placeholder="KA01AB1234" />
                  </div>
                  <div>
                    <Label>Make & Model</Label>
                    <Input value={makeModel} onChange={(e) => setMakeModel(e.target.value)} placeholder="Honda City ZX / Royal Enfield" />
                  </div>
                  <div>
                    <Label>Model Year</Label>
                    <Input type="number" min="1980" max="2035" value={modelYear} onChange={(e) => setModelYear(e.target.value)} placeholder="2023" />
                  </div>
                  <div>
                    <Label>Fuel Type</Label>
                    <Select value={fuelType} onChange={(e) => setFuelType(e.target.value)}>
                      <option value="petrol">Petrol</option>
                      <option value="diesel">Diesel</option>
                      <option value="cng">CNG</option>
                      <option value="electric">Electric</option>
                      <option value="hybrid">Hybrid</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Current Odometer (km)</Label>
                    <Input type="number" min="0" value={odometerKm} onChange={(e) => setOdometerKm(e.target.value)} />
                  </div>
                  <div>
                    <Label>FASTag ID / Issuer</Label>
                    <Input value={fastagId} onChange={(e) => setFastagId(e.target.value)} placeholder="ICICI / HDFC FASTag" />
                  </div>
                  <div>
                    <Label>Insurance Expiry</Label>
                    <Input type="date" value={insuranceExpiryDate} onChange={(e) => setInsuranceExpiryDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>PUC Expiry</Label>
                    <Input type="date" value={pucExpiryDate} onChange={(e) => setPucExpiryDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>RC / Fitness Expiry</Label>
                    <Input type="date" value={registrationExpiryDate} onChange={(e) => setRegistrationExpiryDate(e.target.value)} />
                  </div>
                  {vaultDocsCol.items.length > 0 && (
                    <div className="md:col-span-3">
                      <Label>Linked Vault Documents (RC, Insurance, PUC)</Label>
                      <div className="flex flex-wrap gap-2">
                        {vaultDocsCol.items.map((doc) => {
                          const selected = docIds.includes(doc.id);
                          return (
                            <button
                              key={doc.id}
                              type="button"
                              onClick={() =>
                                setDocIds(selected ? docIds.filter((x) => x !== doc.id) : [...docIds, doc.id])
                              }
                              className={`px-2.5 py-1 text-xs rounded-md border cursor-pointer ${
                                selected ? 'border-primary bg-primary/10 text-foreground font-medium' : 'border-border text-muted-foreground'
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
                    <Button variant="outline" onClick={() => setShowVehForm(false)}>Cancel</Button>
                    <Button type="submit">Save Vehicle</Button>
                  </div>
                </form>
              </Card>
            )}

            {vehiclesCol.items.length === 0 ? (
              <EmptyState
                title="No vehicles in your garage"
                description="Add cars, bikes, scooters, or EVs to track encrypted registration plates, insurance & PUC expiry, FASTag & fuel logs, and cost per km."
                actionLabel="Add Vehicle"
                onAction={() => setShowVehForm(true)}
              />
            ) : (
              <div className="space-y-3">
                {vehiclesCol.items.map((v) => {
                  const stats = analyticsByVehicle.get(v.id);
                  const insDays = daysUntilDate(v.insuranceExpiryDate);
                  const pucDays = daysUntilDate(v.pucExpiryDate);
                  const revealed = revealedRegs[v.id];
                  const linkedDocs = (v.documentIds || [])
                    .map((id) => vaultDocById.get(id))
                    .filter((d): d is VaultDocSummary => Boolean(d));

                  return (
                    <Card key={v.id} className="p-4 space-y-3">
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Car className="h-4 w-4 text-primary shrink-0" />
                            <span className="font-semibold text-foreground">{v.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {v.makeModel || v.vehicleType} {v.modelYear ? `(${v.modelYear})` : ''} · {v.fuelType}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums font-mono">
                            <span>Reg: {revealed || v.registrationNumber || 'Not set'}</span>
                            {v.registrationEncrypted && (
                              <button
                                type="button"
                                onClick={() => void handleToggleRevealReg(v)}
                                className="inline-flex items-center gap-1 font-sans text-primary hover:underline cursor-pointer"
                              >
                                {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                {revealed ? 'Hide' : 'Decrypt'}
                              </button>
                            )}
                            <span>Odo: {v.odometerKm.toLocaleString('en-IN')} km</span>
                            {v.fastagId && <span>FASTag: {v.fastagId}</span>}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right text-xs tabular-nums font-mono">
                            <p className="font-semibold text-foreground">
                              {stats?.allInCostPerKmInr != null ? `${formatINR(stats.allInCostPerKmInr)} / km` : 'Add 2+ odo logs for ₹/km'}
                            </p>
                            <p className="text-muted-foreground">
                              {stats?.fuelEconomyKmPerUnit != null
                                ? `${stats.fuelEconomyKmPerUnit} km/${v.fuelType === 'electric' ? 'kWh' : 'L'}`
                                : `Total spend ${formatINR(stats?.totalOperatingCostInr || 0)}`}
                            </p>
                          </div>
                          <Button size="icon" variant="ghost" onClick={() => void vehiclesCol.deleteItem(v.id)}>
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground border-t border-border pt-2.5">
                        <span className={insDays !== null && insDays <= 30 ? 'text-amber-600 dark:text-amber-400 font-medium inline-flex items-center gap-1' : ''}>
                          {insDays !== null && insDays <= 30 && <AlertTriangle className="h-3.5 w-3.5" />}
                          Insurance: {v.insuranceExpiryDate ? v.insuranceExpiryDate.slice(0, 10) : '—'}
                          {insDays !== null ? ` (${insDays}d)` : ''}
                        </span>
                        <span className={pucDays !== null && pucDays <= 15 ? 'text-amber-600 dark:text-amber-400 font-medium inline-flex items-center gap-1' : ''}>
                          {pucDays !== null && pucDays <= 15 && <AlertTriangle className="h-3.5 w-3.5" />}
                          PUC: {v.pucExpiryDate ? v.pucExpiryDate.slice(0, 10) : '—'}
                          {pucDays !== null ? ` (${pucDays}d)` : ''}
                        </span>
                        {v.registrationExpiryDate && <span>RC Expiry: {v.registrationExpiryDate.slice(0, 10)}</span>}
                        {linkedDocs.length > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <FileText className="h-3.5 w-3.5" />
                            {linkedDocs.map((d) => d.title).join(', ')}
                          </span>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Service History Tab */}
        {tab === 'service' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button size="sm" onClick={() => setShowServiceForm((v) => !v)}>
                <Plus className="h-4 w-4" />
                Log Service
              </Button>
            </div>
            {showServiceForm && (
              <Card className="p-5">
                <form onSubmit={handleSaveService} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Vehicle</Label>
                    <Select value={svcVehicleId} onChange={(e) => setSvcVehicleId(e.target.value)}>
                      <option value="">Select vehicle...</option>
                      {vehiclesCol.items.map((v) => (
                        <option key={v.id} value={v.id}>{v.name}</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Service Date</Label>
                    <Input type="date" value={serviceDate} onChange={(e) => setServiceDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Odometer (km)</Label>
                    <Input type="number" min="0" value={svcOdometer} onChange={(e) => setSvcOdometer(e.target.value)} />
                  </div>
                  <div>
                    <Label>Service Type</Label>
                    <Select value={serviceType} onChange={(e) => setServiceType(e.target.value)}>
                      <option value="periodic">Periodic Service</option>
                      <option value="repair">Repair</option>
                      <option value="tyres">Tyres / Alignment</option>
                      <option value="battery">Battery</option>
                      <option value="insurance">Insurance / Inspection</option>
                      <option value="other">Other</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Garage / Workshop</Label>
                    <Input value={garageName} onChange={(e) => setGarageName(e.target.value)} />
                  </div>
                  <div>
                    <Label>Cost (₹)</Label>
                    <Input type="number" min="0" value={svcCost} onChange={(e) => setSvcCost(e.target.value)} />
                  </div>
                  <div>
                    <Label>Next Service Reminder Date</Label>
                    <Input type="date" value={nextServiceDate} onChange={(e) => setNextServiceDate(e.target.value)} />
                  </div>
                  <div className="md:col-span-2">
                    <Label>Notes</Label>
                    <Input value={svcNotes} onChange={(e) => setSvcNotes(e.target.value)} placeholder="Oil change, brake pads, filters..." />
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowServiceForm(false)}>Cancel</Button>
                    <Button type="submit">Save Service</Button>
                  </div>
                </form>
              </Card>
            )}
            {serviceCol.items.length === 0 ? (
              <EmptyState title="No service records" description="Log workshop visits and next service reminder dates." />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {serviceCol.items.map((s) => (
                  <div key={s.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {s.vehicleId ? vehicleById.get(s.vehicleId)?.name || 'Vehicle' : 'Vehicle'} · {s.serviceType}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums font-mono">
                        {s.serviceDate.slice(0, 10)} · {s.odometerKm.toLocaleString('en-IN')} km
                        {s.garageName ? ` · ${s.garageName}` : ''}
                        {s.nextServiceDate ? ` · Next due ${s.nextServiceDate.slice(0, 10)}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-semibold tabular-nums font-mono">{formatINR(Number(s.costInr) || 0)}</span>
                      <Button size="icon" variant="ghost" onClick={() => void serviceCol.deleteItem(s.id)}>
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                ))}
              </Card>
            )}
          </div>
        )}

        {/* Fuel & FASTag Tab */}
        {tab === 'fuel-fastag' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Fuel Logs */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">Fuel / EV Charge Logs</h3>
                <Button size="sm" variant="outline" onClick={() => setShowFuelForm((v) => !v)}>
                  <Plus className="h-4 w-4" />
                  Add Fuel
                </Button>
              </div>
              {showFuelForm && (
                <Card className="p-4">
                  <form onSubmit={handleSaveFuel} className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <Label>Vehicle</Label>
                      <Select value={fuelVehicleId} onChange={(e) => setFuelVehicleId(e.target.value)}>
                        <option value="">Select vehicle...</option>
                        {vehiclesCol.items.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                      </Select>
                    </div>
                    <div>
                      <Label>Date</Label>
                      <Input type="date" value={filledOn} onChange={(e) => setFilledOn(e.target.value)} />
                    </div>
                    <div>
                      <Label>Odometer (km)</Label>
                      <Input type="number" min="0" value={fuelOdometer} onChange={(e) => setFuelOdometer(e.target.value)} />
                    </div>
                    <div>
                      <Label>Litres / kWh</Label>
                      <Input type="number" step="0.01" min="0" value={litersOrKwh} onChange={(e) => setLitersOrKwh(e.target.value)} />
                    </div>
                    <div>
                      <Label>Total Cost (₹)</Label>
                      <Input type="number" min="0" value={fuelCost} onChange={(e) => setFuelCost(e.target.value)} />
                    </div>
                    <div className="col-span-2">
                      <Label>Station / Charger</Label>
                      <Input value={station} onChange={(e) => setStation(e.target.value)} />
                    </div>
                    <div className="col-span-2 flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setShowFuelForm(false)}>Cancel</Button>
                      <Button size="sm" type="submit">Save Fuel</Button>
                    </div>
                  </form>
                </Card>
              )}
              <Card className="divide-y divide-border overflow-hidden">
                {fuelCol.items.length === 0 ? (
                  <p className="p-6 text-center text-xs text-muted-foreground">No fuel logs yet.</p>
                ) : (
                  fuelCol.items.map((f) => (
                    <div key={f.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-medium text-foreground">
                          {f.vehicleId ? vehicleById.get(f.vehicleId)?.name || 'Vehicle' : 'Vehicle'} · {f.filledOn.slice(0, 10)}
                        </p>
                        <p className="text-muted-foreground tabular-nums font-mono">
                          {f.odometerKm.toLocaleString('en-IN')} km · {Number(f.litersOrKwh)} units {f.station ? `· ${f.station}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold tabular-nums font-mono">{formatINR(Number(f.totalCost) || 0)}</span>
                        <Button size="icon" variant="ghost" onClick={() => void fuelCol.deleteItem(f.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </Card>
            </div>

            {/* FASTag Logs */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">FASTag Toll & Recharge Logs</h3>
                <Button size="sm" variant="outline" onClick={() => setShowFastagForm((v) => !v)}>
                  <Plus className="h-4 w-4" />
                  Add FASTag
                </Button>
              </div>
              {showFastagForm && (
                <Card className="p-4">
                  <form onSubmit={handleSaveFastag} className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <Label>Vehicle</Label>
                      <Select value={tagVehicleId} onChange={(e) => setTagVehicleId(e.target.value)}>
                        <option value="">Select vehicle...</option>
                        {vehiclesCol.items.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                      </Select>
                    </div>
                    <div>
                      <Label>Date</Label>
                      <Input type="date" value={txnDate} onChange={(e) => setTxnDate(e.target.value)} />
                    </div>
                    <div>
                      <Label>Type</Label>
                      <Select value={txnType} onChange={(e) => setTxnType(e.target.value)}>
                        <option value="toll">Toll Deduction</option>
                        <option value="recharge">Recharge</option>
                        <option value="refund">Refund</option>
                      </Select>
                    </div>
                    <div className="col-span-2">
                      <Label>Toll Plaza / Label</Label>
                      <Input value={plazaOrLabel} onChange={(e) => setPlazaOrLabel(e.target.value)} placeholder="NICE Road / NH44 Electronic City" />
                    </div>
                    <div>
                      <Label>Amount (₹)</Label>
                      <Input type="number" min="0" value={tagAmount} onChange={(e) => setTagAmount(e.target.value)} />
                    </div>
                    <div>
                      <Label>Balance After (₹)</Label>
                      <Input type="number" min="0" value={balanceAfter} onChange={(e) => setBalanceAfter(e.target.value)} />
                    </div>
                    <div className="col-span-2 flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setShowFastagForm(false)}>Cancel</Button>
                      <Button size="sm" type="submit">Save FASTag</Button>
                    </div>
                  </form>
                </Card>
              )}
              <Card className="divide-y divide-border overflow-hidden">
                {fastagCol.items.length === 0 ? (
                  <p className="p-6 text-center text-xs text-muted-foreground">No FASTag entries yet.</p>
                ) : (
                  fastagCol.items.map((t) => (
                    <div key={t.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-medium text-foreground">
                          {t.plazaOrLabel} · {t.txnType}
                        </p>
                        <p className="text-muted-foreground tabular-nums font-mono">
                          {t.txnDate.slice(0, 10)}
                          {t.balanceAfter != null ? ` · Bal ${formatINR(Number(t.balanceAfter))}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold tabular-nums font-mono">{formatINR(Number(t.amountInr) || 0)}</span>
                        <Button size="icon" variant="ghost" onClick={() => void fastagCol.deleteItem(t.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </Card>
            </div>
          </div>
        )}
      </div>
    </ModuleShell>
  );
};
