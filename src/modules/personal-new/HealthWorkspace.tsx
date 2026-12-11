import React, { useMemo, useState } from 'react';
import {
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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

interface HealthProfileRow extends DbCollectionItem {
  memberName: string;
  relation: string;
  bloodGroup?: string | null;
  allergies?: string | null;
  conditions?: string | null;
  emergencyContact?: string | null;
  doctorName?: string | null;
  encryptedFields?: EncryptedEnvelope | null;
}

interface HealthCheckupRow extends DbCollectionItem {
  profileId?: string | null;
  checkupTitle: string;
  visitType: string;
  provider?: string | null;
  checkupDate: string;
  nextDueDate?: string | null;
  summary?: string | null;
  encryptedFields?: EncryptedEnvelope | null;
}

interface HealthPrescriptionRow extends DbCollectionItem {
  profileId?: string | null;
  medicationName: string;
  dosage?: string | null;
  frequency?: string | null;
  reminderTimes: string[];
  prescribedBy?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  nextRefillDate?: string | null;
  status: string;
  encryptedFields?: EncryptedEnvelope | null;
}

interface HealthLabRow extends DbCollectionItem {
  profileId?: string | null;
  recordedAt: string;
  metricType: string;
  readingValue: string;
  numericValue?: number | string | null;
  unit?: string | null;
  labName?: string | null;
  recordKind: string;
  notes?: string | null;
  encryptedFields?: EncryptedEnvelope | null;
}

interface HealthVaccinationRow extends DbCollectionItem {
  profileId?: string | null;
  vaccineName: string;
  doseLabel?: string | null;
  administeredDate: string;
  nextDueDate?: string | null;
  provider?: string | null;
  notes?: string | null;
  encryptedFields?: EncryptedEnvelope | null;
}

interface HealthDoctorRow extends DbCollectionItem {
  doctorName: string;
  specialty: string;
  clinicOrHospital?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  encryptedFields?: EncryptedEnvelope | null;
}

type HealthTab = 'family' | 'visits' | 'prescriptions' | 'labs' | 'vaccinations' | 'doctors';

export const HealthWorkspace: React.FC = () => {
  const [tab, setTab] = useState<HealthTab>('family');
  const [passphrase, setPassphrase] = useState('');
  const [decryptedById, setDecryptedById] = useState<Record<string, Record<string, string>>>({});

  const profilesCol = useDbModuleCollection<HealthProfileRow>({ moduleId: 'health', apiSlug: 'health' });
  const visitsCol = useDbModuleCollection<HealthCheckupRow>({ moduleId: 'health-checkups', apiSlug: 'health-checkups' });
  const rxCol = useDbModuleCollection<HealthPrescriptionRow>({ moduleId: 'health-prescriptions', apiSlug: 'health-prescriptions' });
  const labsCol = useDbModuleCollection<HealthLabRow>({ moduleId: 'health-vitals', apiSlug: 'health-vitals' });
  const vaxCol = useDbModuleCollection<HealthVaccinationRow>({ moduleId: 'health-vaccinations', apiSlug: 'health-vaccinations' });
  const doctorsCol = useDbModuleCollection<HealthDoctorRow>({ moduleId: 'health-doctors', apiSlug: 'health-doctors' });

  // Form states
  const [memberName, setMemberName] = useState('');
  const [relation, setRelation] = useState('self');
  const [bloodGroup, setBloodGroup] = useState('');
  const [allergies, setAllergies] = useState('');
  const [conditions, setConditions] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');

  const [visitProfileId, setVisitProfileId] = useState('');
  const [visitTitle, setVisitTitle] = useState('');
  const [visitProvider, setVisitProvider] = useState('');
  const [visitDate, setVisitDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [visitNextDue, setVisitNextDue] = useState('');
  const [visitSummary, setVisitSummary] = useState('');

  const [rxProfileId, setRxProfileId] = useState('');
  const [medName, setMedName] = useState('');
  const [dosage, setDosage] = useState('');
  const [frequency, setFrequency] = useState('Once daily');
  const [reminderTimesText, setReminderTimesText] = useState('08:00, 20:00');
  const [prescribedBy, setPrescribedBy] = useState('');
  const [nextRefillDate, setNextRefillDate] = useState('');

  const [labProfileId, setLabProfileId] = useState('');
  const [labMetric, setLabMetric] = useState('HbA1c');
  const [labValue, setLabValue] = useState('');
  const [labUnit, setLabUnit] = useState('%');
  const [labName, setLabName] = useState('');
  const [labDate, setLabDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [labNotes, setLabNotes] = useState('');
  const [chartMetric, setChartMetric] = useState('');
  const [chartProfileId, setChartProfileId] = useState('');

  const [vaxProfileId, setVaxProfileId] = useState('');
  const [vaccineName, setVaccineName] = useState('');
  const [doseLabel, setDoseLabel] = useState('');
  const [administeredDate, setAdministeredDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [vaxNextDue, setVaxNextDue] = useState('');
  const [vaxProvider, setVaxProvider] = useState('');

  const [doctorName, setDoctorName] = useState('');
  const [specialty, setSpecialty] = useState('General Physician');
  const [clinicOrHospital, setClinicOrHospital] = useState('');
  const [docPhone, setDocPhone] = useState('');
  const [docAddress, setDocAddress] = useState('');

  const profileById = useMemo(() => new Map(profilesCol.items.map((p) => [p.id, p])), [profilesCol.items]);

  const encryptOptionalFields = async (fields: Record<string, string>): Promise<EncryptedEnvelope | null> => {
    const nonEmpty = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v.trim().length > 0),
    );
    if (Object.keys(nonEmpty).length === 0) return null;
    if (passphrase.trim().length < 4) {
      toast.error('Enter your local encryption passphrase (4+ chars) to encrypt sensitive health details before saving.');
      throw new Error('PASSPHRASE_REQUIRED');
    }
    return encryptString(JSON.stringify(nonEmpty), passphrase.trim());
  };

  const handleToggleDecrypt = async (id: string, envelope: EncryptedEnvelope | null | undefined) => {
    if (decryptedById[id]) {
      setDecryptedById((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    if (!envelope) return;
    if (passphrase.trim().length < 4) {
      toast.error('Enter your encryption passphrase in the bar above to decrypt health fields.');
      return;
    }
    try {
      const plainJson = await decryptString(envelope, passphrase.trim());
      const parsed = JSON.parse(plainJson) as Record<string, string>;
      setDecryptedById((prev) => ({ ...prev, [id]: parsed }));
    } catch {
      toast.error('Decryption failed. Check your passphrase.');
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberName.trim()) return;
    try {
      const enc = await encryptOptionalFields({
        allergies,
        conditions,
        emergencyContact,
      });
      await profilesCol.createItem({
        memberName: memberName.trim(),
        relation,
        bloodGroup: bloodGroup.trim() || null,
        allergies: enc ? '[Encrypted]' : null,
        conditions: enc ? '[Encrypted]' : null,
        emergencyContact: enc ? '[Encrypted]' : null,
        encryptedFields: enc,
      });
      toast.success('Family member record saved.');
      setMemberName('');
      setBloodGroup('');
      setAllergies('');
      setConditions('');
      setEmergencyContact('');
    } catch {
      // handled
    }
  };

  const handleAddVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visitTitle.trim()) return;
    try {
      const enc = await encryptOptionalFields({ summary: visitSummary });
      await visitsCol.createItem({
        profileId: visitProfileId || null,
        checkupTitle: visitTitle.trim(),
        visitType: 'visit',
        provider: visitProvider.trim() || null,
        checkupDate: visitDate,
        nextDueDate: visitNextDue || null,
        summary: enc ? '[Encrypted]' : null,
        encryptedFields: enc,
      });
      toast.success('Visit record saved.');
      setVisitTitle('');
      setVisitProvider('');
      setVisitNextDue('');
      setVisitSummary('');
    } catch {
      // handled
    }
  };

  const handleAddPrescription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!medName.trim()) return;
    try {
      const enc = await encryptOptionalFields({ dosage, prescribedBy });
      const times = reminderTimesText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await rxCol.createItem({
        profileId: rxProfileId || null,
        medicationName: medName.trim(),
        dosage: enc ? '[Encrypted]' : dosage.trim() || null,
        frequency: frequency.trim() || null,
        reminderTimes: times,
        prescribedBy: enc ? '[Encrypted]' : prescribedBy.trim() || null,
        nextRefillDate: nextRefillDate || null,
        status: 'active',
        encryptedFields: enc,
      });
      toast.success('Prescription & medicine schedule saved.');
      setMedName('');
      setDosage('');
      setPrescribedBy('');
      setNextRefillDate('');
    } catch {
      // handled
    }
  };

  const handleAddLabReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labMetric.trim() || !labValue.trim()) return;
    const numeric = Number(labValue);
    try {
      const enc = await encryptOptionalFields({ notes: labNotes });
      await labsCol.createItem({
        profileId: labProfileId || null,
        recordedAt: `${labDate}T09:00:00.000Z`,
        metricType: labMetric.trim(),
        readingValue: labValue.trim(),
        numericValue: Number.isFinite(numeric) ? numeric : null,
        unit: labUnit.trim() || null,
        labName: labName.trim() || null,
        recordKind: 'lab',
        notes: enc ? '[Encrypted]' : null,
        encryptedFields: enc,
      });
      toast.success('Lab report reading recorded.');
      setLabValue('');
      setLabNotes('');
      if (!chartMetric) setChartMetric(labMetric.trim());
    } catch {
      // handled
    }
  };

  const handleAddVaccination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaccineName.trim()) return;
    await vaxCol.createItem({
      profileId: vaxProfileId || null,
      vaccineName: vaccineName.trim(),
      doseLabel: doseLabel.trim() || null,
      administeredDate,
      nextDueDate: vaxNextDue || null,
      provider: vaxProvider.trim() || null,
    });
    toast.success('Vaccination record saved.');
    setVaccineName('');
    setDoseLabel('');
    setVaxNextDue('');
    setVaxProvider('');
  };

  const handleAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doctorName.trim()) return;
    try {
      const enc = await encryptOptionalFields({ phone: docPhone, address: docAddress });
      await doctorsCol.createItem({
        doctorName: doctorName.trim(),
        specialty: specialty.trim() || 'General Physician',
        clinicOrHospital: clinicOrHospital.trim() || null,
        phone: enc ? '[Encrypted]' : null,
        address: enc ? '[Encrypted]' : null,
        encryptedFields: enc,
      });
      toast.success('Doctor contact saved.');
      setDoctorName('');
      setClinicOrHospital('');
      setDocPhone('');
      setDocAddress('');
    } catch {
      // handled
    }
  };

  const availableLabMetrics = useMemo(() => {
    const set = new Set<string>();
    for (const row of labsCol.items) {
      if (row.metricType) set.add(row.metricType);
    }
    return Array.from(set).sort();
  }, [labsCol.items]);

  const activeChartMetric = chartMetric || availableLabMetrics[0] || '';

  const labChartSeries = useMemo(() => {
    if (!activeChartMetric) return [];
    return labsCol.items
      .filter((r) => {
        if (r.metricType !== activeChartMetric) return false;
        if (chartProfileId && r.profileId !== chartProfileId) return false;
        const num = r.numericValue != null ? Number(r.numericValue) : Number(r.readingValue);
        return Number.isFinite(num);
      })
      .map((r) => ({
        date: r.recordedAt.slice(0, 10),
        value: r.numericValue != null ? Number(r.numericValue) : Number(r.readingValue),
        unit: r.unit || '',
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [activeChartMetric, chartProfileId, labsCol.items]);

  return (
    <ModuleShell moduleId="health">
      <div className="space-y-5">
        {/* Strict Records-Only Notice */}
        <Card className="p-3.5 bg-muted/40">
          <div className="flex items-start gap-2.5 text-xs text-muted-foreground">
            <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
            <p>
              <strong className="text-foreground">Personal Health Records Only:</strong> This module stores family health records, lab values, medicine schedules, vaccinations, and doctor contacts. It does not perform medical analysis, reference-range diagnostics, or clinical advice.
            </p>
          </div>
        </Card>

        {/* Browser Field Encryption Passphrase Bar */}
        <Card className="p-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
            <div className="flex items-center gap-2.5 text-sm">
              <KeyRound className="h-4 w-4 text-primary shrink-0" />
              <div>
                <p className="font-medium text-foreground">Browser field encryption (AES-256-GCM)</p>
                <p className="text-xs text-muted-foreground">
                  Sensitive notes, allergies, conditions, visit summaries, dosages, and phone numbers are encrypted in your browser before saving.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Health encryption passphrase..."
                className="w-56 h-9"
              />
              {passphrase && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPassphrase('');
                    setDecryptedById({});
                  }}
                >
                  Lock
                </Button>
              )}
            </div>
          </div>
        </Card>

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'family', label: `Family (${profilesCol.items.length})` },
            { value: 'visits', label: `Visits (${visitsCol.items.length})` },
            { value: 'prescriptions', label: `Medicines (${rxCol.items.length})` },
            { value: 'labs', label: `Lab Reports (${labsCol.items.length})` },
            { value: 'vaccinations', label: `Vaccinations (${vaxCol.items.length})` },
            { value: 'doctors', label: `Doctors (${doctorsCol.items.length})` },
          ]}
        />

        {/* 1. Family Members */}
        {tab === 'family' && (
          <div className="space-y-4">
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground mb-3">Add Family Member</h3>
              <form onSubmit={handleAddMember} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label>Name *</Label>
                  <Input required value={memberName} onChange={(e) => setMemberName(e.target.value)} />
                </div>
                <div>
                  <Label>Relation</Label>
                  <Select value={relation} onChange={(e) => setRelation(e.target.value)}>
                    <option value="self">Self</option>
                    <option value="spouse">Spouse</option>
                    <option value="parent">Parent</option>
                    <option value="child">Child</option>
                    <option value="other">Other</option>
                  </Select>
                </div>
                <div>
                  <Label>Blood Group</Label>
                  <Input value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} placeholder="O+, B+, AB-..." />
                </div>
                <div>
                  <Label>Allergies (Encrypted)</Label>
                  <Input value={allergies} onChange={(e) => setAllergies(e.target.value)} />
                </div>
                <div>
                  <Label>Recorded Conditions (Encrypted)</Label>
                  <Input value={conditions} onChange={(e) => setConditions(e.target.value)} />
                </div>
                <div>
                  <Label>Emergency Contact (Encrypted)</Label>
                  <Input value={emergencyContact} onChange={(e) => setEmergencyContact(e.target.value)} />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <Button type="submit" size="sm"><Plus className="h-4 w-4" />Save Member</Button>
                </div>
              </form>
            </Card>
            {profilesCol.items.length === 0 ? (
              <EmptyState title="No family members added" description="Create profiles for yourself and family members to organise visits, lab reports, prescriptions, and vaccinations." />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {profilesCol.items.map((p) => {
                  const dec = decryptedById[p.id];
                  return (
                    <div key={p.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-foreground">
                          {p.memberName} · <span className="text-muted-foreground font-normal">{p.relation}{p.bloodGroup ? ` · ${p.bloodGroup}` : ''}</span>
                        </p>
                        {dec ? (
                          <p className="text-xs text-muted-foreground">
                            {dec.allergies ? `Allergies: ${dec.allergies} · ` : ''}
                            {dec.conditions ? `Conditions: ${dec.conditions} · ` : ''}
                            {dec.emergencyContact ? `Emergency: ${dec.emergencyContact}` : ''}
                          </p>
                        ) : p.encryptedFields ? (
                          <button
                            type="button"
                            onClick={() => void handleToggleDecrypt(p.id, p.encryptedFields)}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" /> Decrypt encrypted details
                          </button>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1">
                        {dec && (
                          <Button size="sm" variant="ghost" onClick={() => void handleToggleDecrypt(p.id, p.encryptedFields)}>
                            <EyeOff className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button size="icon" variant="ghost" onClick={() => void profilesCol.deleteItem(p.id)}>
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

        {/* 2. Visits */}
        {tab === 'visits' && (
          <div className="space-y-4">
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground mb-3">Record Doctor / Hospital Visit</h3>
              <form onSubmit={handleAddVisit} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label>Family Member</Label>
                  <Select value={visitProfileId} onChange={(e) => setVisitProfileId(e.target.value)}>
                    <option value="">Select member...</option>
                    {profilesCol.items.map((p) => <option key={p.id} value={p.id}>{p.memberName}</option>)}
                  </Select>
                </div>
                <div>
                  <Label>Visit Title *</Label>
                  <Input required value={visitTitle} onChange={(e) => setVisitTitle(e.target.value)} placeholder="Annual dental check / Ophthalmologist" />
                </div>
                <div>
                  <Label>Doctor / Clinic</Label>
                  <Input value={visitProvider} onChange={(e) => setVisitProvider(e.target.value)} />
                </div>
                <div>
                  <Label>Visit Date</Label>
                  <Input type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} />
                </div>
                <div>
                  <Label>Follow-Up Reminder Date</Label>
                  <Input type="date" value={visitNextDue} onChange={(e) => setVisitNextDue(e.target.value)} />
                </div>
                <div className="md:col-span-3">
                  <Label>Visit Notes (Encrypted)</Label>
                  <Textarea value={visitSummary} onChange={(e) => setVisitSummary(e.target.value)} />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <Button type="submit" size="sm"><Plus className="h-4 w-4" />Save Visit</Button>
                </div>
              </form>
            </Card>
            <Card className="divide-y divide-border overflow-hidden">
              {visitsCol.items.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">No visits logged yet.</p>
              ) : (
                visitsCol.items.map((v) => {
                  const dec = decryptedById[v.id];
                  return (
                    <div key={v.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-foreground">
                          {v.checkupTitle}
                          {v.profileId && profileById.get(v.profileId) ? ` · ${profileById.get(v.profileId)?.memberName}` : ''}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums font-mono">
                          {v.checkupDate.slice(0, 10)} {v.provider ? `· ${v.provider}` : ''}
                          {v.nextDueDate ? ` · Follow-up ${v.nextDueDate.slice(0, 10)}` : ''}
                        </p>
                        {dec?.summary ? (
                          <p className="text-xs text-foreground">{dec.summary}</p>
                        ) : v.encryptedFields ? (
                          <button
                            type="button"
                            onClick={() => void handleToggleDecrypt(v.id, v.encryptedFields)}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" /> Decrypt notes
                          </button>
                        ) : null}
                      </div>
                      <Button size="icon" variant="ghost" onClick={() => void visitsCol.deleteItem(v.id)}>
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  );
                })
              )}
            </Card>
          </div>
        )}

        {/* 3. Prescriptions & Medicine Schedule */}
        {tab === 'prescriptions' && (
          <div className="space-y-4">
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground mb-3">Add Prescription & Medicine Schedule</h3>
              <form onSubmit={handleAddPrescription} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label>Family Member</Label>
                  <Select value={rxProfileId} onChange={(e) => setRxProfileId(e.target.value)}>
                    <option value="">Select member...</option>
                    {profilesCol.items.map((p) => <option key={p.id} value={p.id}>{p.memberName}</option>)}
                  </Select>
                </div>
                <div>
                  <Label>Medicine Name *</Label>
                  <Input required value={medName} onChange={(e) => setMedName(e.target.value)} />
                </div>
                <div>
                  <Label>Dosage (Encrypted)</Label>
                  <Input value={dosage} onChange={(e) => setDosage(e.target.value)} placeholder="500 mg after meal" />
                </div>
                <div>
                  <Label>Schedule / Frequency</Label>
                  <Input value={frequency} onChange={(e) => setFrequency(e.target.value)} placeholder="Twice daily" />
                </div>
                <div>
                  <Label>Reminder Times (comma separated)</Label>
                  <Input value={reminderTimesText} onChange={(e) => setReminderTimesText(e.target.value)} placeholder="08:00, 20:00" />
                </div>
                <div>
                  <Label>Next Refill Reminder Date</Label>
                  <Input type="date" value={nextRefillDate} onChange={(e) => setNextRefillDate(e.target.value)} />
                </div>
                <div>
                  <Label>Prescribed By (Encrypted)</Label>
                  <Input value={prescribedBy} onChange={(e) => setPrescribedBy(e.target.value)} />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <Button type="submit" size="sm"><Plus className="h-4 w-4" />Save Prescription</Button>
                </div>
              </form>
            </Card>
            <Card className="divide-y divide-border overflow-hidden">
              {rxCol.items.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">No prescriptions recorded.</p>
              ) : (
                rxCol.items.map((rx) => {
                  const dec = decryptedById[rx.id];
                  return (
                    <div key={rx.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-foreground">
                          {rx.medicationName}
                          {rx.profileId && profileById.get(rx.profileId) ? ` · ${profileById.get(rx.profileId)?.memberName}` : ''}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums font-mono">
                          {rx.frequency || 'Scheduled'}
                          {rx.reminderTimes?.length ? ` · Times: ${rx.reminderTimes.join(', ')}` : ''}
                          {rx.nextRefillDate ? ` · Refill: ${rx.nextRefillDate.slice(0, 10)}` : ''}
                        </p>
                        {dec ? (
                          <p className="text-xs text-foreground">
                            {dec.dosage ? `Dosage: ${dec.dosage}` : ''} {dec.prescribedBy ? `· Dr. ${dec.prescribedBy}` : ''}
                          </p>
                        ) : rx.encryptedFields ? (
                          <button
                            type="button"
                            onClick={() => void handleToggleDecrypt(rx.id, rx.encryptedFields)}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" /> Decrypt dosage & prescriber
                          </button>
                        ) : null}
                      </div>
                      <Button size="icon" variant="ghost" onClick={() => void rxCol.deleteItem(rx.id)}>
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  );
                })
              )}
            </Card>
          </div>
        )}

        {/* 4. Lab Reports (Values over time with simple chart — zero clinical judgment) */}
        {tab === 'labs' && (
          <div className="space-y-4">
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground mb-3">Record Lab Report Value</h3>
              <form onSubmit={handleAddLabReport} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label>Family Member</Label>
                  <Select value={labProfileId} onChange={(e) => setLabProfileId(e.target.value)}>
                    <option value="">Select member...</option>
                    {profilesCol.items.map((p) => <option key={p.id} value={p.id}>{p.memberName}</option>)}
                  </Select>
                </div>
                <div>
                  <Label>Test / Metric Name *</Label>
                  <Input required value={labMetric} onChange={(e) => setLabMetric(e.target.value)} placeholder="HbA1c, Vitamin D, TSH, LDL, Hemoglobin" />
                </div>
                <div>
                  <Label>Value *</Label>
                  <Input required value={labValue} onChange={(e) => setLabValue(e.target.value)} placeholder="5.6" />
                </div>
                <div>
                  <Label>Unit</Label>
                  <Input value={labUnit} onChange={(e) => setLabUnit(e.target.value)} placeholder="%, mg/dL, ng/mL" />
                </div>
                <div>
                  <Label>Report Date</Label>
                  <Input type="date" value={labDate} onChange={(e) => setLabDate(e.target.value)} />
                </div>
                <div>
                  <Label>Lab / Diagnostics Centre</Label>
                  <Input value={labName} onChange={(e) => setLabName(e.target.value)} placeholder="Dr Lal PathLabs / Thyrocare" />
                </div>
                <div className="md:col-span-3">
                  <Label>Notes (Encrypted)</Label>
                  <Input value={labNotes} onChange={(e) => setLabNotes(e.target.value)} placeholder="Fasting sample, etc." />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <Button type="submit" size="sm"><Plus className="h-4 w-4" />Save Lab Reading</Button>
                </div>
              </form>
            </Card>

            {/* Simple Numeric History Chart (Pure plotting, zero interpretation) */}
            {availableLabMetrics.length > 0 && (
              <Card className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Recorded Values Over Time</h3>
                    <p className="text-xs text-muted-foreground">Historical numeric values plotted as recorded (no automated interpretation).</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Select value={activeChartMetric} onChange={(e) => setChartMetric(e.target.value)} className="h-9 w-40">
                      {availableLabMetrics.map((m) => <option key={m} value={m}>{m}</option>)}
                    </Select>
                    <Select value={chartProfileId} onChange={(e) => setChartProfileId(e.target.value)} className="h-9 w-36">
                      <option value="">All Members</option>
                      {profilesCol.items.map((p) => <option key={p.id} value={p.id}>{p.memberName}</option>)}
                    </Select>
                  </div>
                </div>
                {labChartSeries.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-8 text-center">No numeric readings for this filter.</p>
                ) : (
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={labChartSeries}>
                        <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} width={52} />
                        <Tooltip />
                        <Line type="monotone" dataKey="value" name={activeChartMetric} stroke="#2563eb" strokeWidth={2} dot={{ r: 3 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>
            )}

            <Card className="divide-y divide-border overflow-hidden">
              {labsCol.items.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">No lab values logged yet.</p>
              ) : (
                labsCol.items.map((l) => (
                  <div key={l.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-medium text-foreground">
                        {l.metricType}
                        {l.profileId && profileById.get(l.profileId) ? ` · ${profileById.get(l.profileId)?.memberName}` : ''}
                      </p>
                      <p className="text-muted-foreground tabular-nums font-mono">
                        {l.recordedAt.slice(0, 10)} {l.labName ? `· ${l.labName}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-semibold tabular-nums font-mono">
                        {l.readingValue} {l.unit || ''}
                      </span>
                      <Button size="icon" variant="ghost" onClick={() => void labsCol.deleteItem(l.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </Card>
          </div>
        )}

        {/* 5. Vaccinations */}
        {tab === 'vaccinations' && (
          <div className="space-y-4">
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground mb-3">Record Vaccination</h3>
              <form onSubmit={handleAddVaccination} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label>Family Member</Label>
                  <Select value={vaxProfileId} onChange={(e) => setVaxProfileId(e.target.value)}>
                    <option value="">Select member...</option>
                    {profilesCol.items.map((p) => <option key={p.id} value={p.id}>{p.memberName}</option>)}
                  </Select>
                </div>
                <div>
                  <Label>Vaccine Name *</Label>
                  <Input required value={vaccineName} onChange={(e) => setVaccineName(e.target.value)} placeholder="Flu, Tetanus, Hepatitis B..." />
                </div>
                <div>
                  <Label>Dose Label</Label>
                  <Input value={doseLabel} onChange={(e) => setDoseLabel(e.target.value)} placeholder="Dose 1 / Booster" />
                </div>
                <div>
                  <Label>Administered Date</Label>
                  <Input type="date" value={administeredDate} onChange={(e) => setAdministeredDate(e.target.value)} />
                </div>
                <div>
                  <Label>Next Due Reminder Date</Label>
                  <Input type="date" value={vaxNextDue} onChange={(e) => setVaxNextDue(e.target.value)} />
                </div>
                <div>
                  <Label>Clinic / Provider</Label>
                  <Input value={vaxProvider} onChange={(e) => setVaxProvider(e.target.value)} />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <Button type="submit" size="sm"><Plus className="h-4 w-4" />Save Vaccination</Button>
                </div>
              </form>
            </Card>
            <Card className="divide-y divide-border overflow-hidden">
              {vaxCol.items.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">No vaccinations logged yet.</p>
              ) : (
                vaxCol.items.map((vx) => (
                  <div key={vx.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {vx.vaccineName} {vx.doseLabel ? `(${vx.doseLabel})` : ''}
                        {vx.profileId && profileById.get(vx.profileId) ? ` · ${profileById.get(vx.profileId)?.memberName}` : ''}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums font-mono">
                        Given {vx.administeredDate.slice(0, 10)}
                        {vx.nextDueDate ? ` · Next due ${vx.nextDueDate.slice(0, 10)}` : ''}
                        {vx.provider ? ` · ${vx.provider}` : ''}
                      </p>
                    </div>
                    <Button size="icon" variant="ghost" onClick={() => void vaxCol.deleteItem(vx.id)}>
                      <Trash2 className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  </div>
                ))
              )}
            </Card>
          </div>
        )}

        {/* 6. Doctor Contacts */}
        {tab === 'doctors' && (
          <div className="space-y-4">
            <Card className="p-5">
              <h3 className="text-sm font-semibold text-foreground mb-3">Add Doctor Contact</h3>
              <form onSubmit={handleAddDoctor} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label>Doctor Name *</Label>
                  <Input required value={doctorName} onChange={(e) => setDoctorName(e.target.value)} placeholder="Dr. A. Mehta" />
                </div>
                <div>
                  <Label>Specialty</Label>
                  <Input value={specialty} onChange={(e) => setSpecialty(e.target.value)} />
                </div>
                <div>
                  <Label>Clinic / Hospital</Label>
                  <Input value={clinicOrHospital} onChange={(e) => setClinicOrHospital(e.target.value)} />
                </div>
                <div>
                  <Label>Phone (Encrypted)</Label>
                  <Input value={docPhone} onChange={(e) => setDocPhone(e.target.value)} />
                </div>
                <div className="md:col-span-2">
                  <Label>Clinic Address (Encrypted)</Label>
                  <Input value={docAddress} onChange={(e) => setDocAddress(e.target.value)} />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <Button type="submit" size="sm"><Plus className="h-4 w-4" />Save Doctor</Button>
                </div>
              </form>
            </Card>
            <Card className="divide-y divide-border overflow-hidden">
              {doctorsCol.items.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">No doctor contacts saved.</p>
              ) : (
                doctorsCol.items.map((d) => {
                  const dec = decryptedById[d.id];
                  return (
                    <div key={d.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-foreground">
                          {d.doctorName} · <span className="text-muted-foreground font-normal">{d.specialty}</span>
                        </p>
                        {d.clinicOrHospital && <p className="text-xs text-muted-foreground">{d.clinicOrHospital}</p>}
                        {dec ? (
                          <p className="text-xs text-foreground">
                            {dec.phone ? `Phone: ${dec.phone}` : ''} {dec.address ? `· ${dec.address}` : ''}
                          </p>
                        ) : d.encryptedFields ? (
                          <button
                            type="button"
                            onClick={() => void handleToggleDecrypt(d.id, d.encryptedFields)}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" /> Decrypt phone & address
                          </button>
                        ) : null}
                      </div>
                      <Button size="icon" variant="ghost" onClick={() => void doctorsCol.deleteItem(d.id)}>
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  );
                })
              )}
            </Card>
          </div>
        )}
      </div>
    </ModuleShell>
  );
};
