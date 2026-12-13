import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  GraduationCap,
  HeartPulse,
  MapPin,
  Plus,
  Save,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select } from '../../../components/ui/primitives';
import type { StateLocalRuleEntry } from '../../../lib/admin-types';
import { apiFetch } from '../../../lib/csrf-client';
import type { LocalLifePlan } from '../../../lib/relocation-settle-in-engine';

interface Props {
  planId: string;
  destCity: string;
  destState: string;
  localLife: LocalLifePlan;
  stateLocalRule: StateLocalRuleEntry;
  healthDoctors: Array<{
    id: string;
    doctor_name: string;
    specialty: string;
    clinic_or_hospital: string | null;
    phone: string | null;
  }>;
  onRefresh: () => Promise<void>;
}

export const SettleInLocalLifePanel: React.FC<Props> = ({
  planId,
  destCity,
  destState,
  localLife,
  stateLocalRule,
  healthDoctors,
  onRefresh,
}) => {
  const [state, setState] = useState<LocalLifePlan>(localLife);
  const [saving, setSaving] = useState(false);
  const [creatingDeck, setCreatingDeck] = useState(false);

  // Quick-add new city doctor in Health
  const [docName, setDocName] = useState('');
  const [docSpecialty, setDocSpecialty] = useState('General Physician');
  const [docClinic, setDocClinic] = useState('');
  const [docPhone, setDocPhone] = useState('');
  const [addingDoctor, setAddingDoctor] = useState(false);

  useEffect(() => {
    setState(localLife);
  }, [localLife, planId]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_settle_in_plan',
          planId,
          local_life: state,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not save Local Life details.');
        return;
      }
      toast.success('Saved Local Life notes, health & school tracker.');
      await onRefresh();
    } catch {
      toast.error('Network error saving Local Life details.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateLanguageDeck = async () => {
    const lang = state.language.targetLanguage.trim();
    if (!lang) {
      toast.error('Enter the local language first (e.g., Kannada, Marathi, Tamil, Telugu).');
      return;
    }
    setCreatingDeck(true);
    try {
      // Save current phrases first
      await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_settle_in_plan',
          planId,
          local_life: state,
        }),
      });

      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_language_deck',
          planId,
          targetLanguage: lang,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not create Learn deck.');
        return;
      }
      toast.success(`Created "${data.deckTitle}" in Learn (${data.cardCount} phrase cards).`);
      await onRefresh();
    } catch {
      toast.error('Network error creating Learn deck.');
    } finally {
      setCreatingDeck(false);
    }
  };

  const handleAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docName.trim()) return;
    setAddingDoctor(true);
    try {
      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_health_doctor',
          planId,
          doctorName: docName.trim(),
          specialty: docSpecialty.trim() || 'General Physician',
          clinicOrHospital: docClinic.trim(),
          phone: docPhone.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not add doctor in Health.');
        return;
      }
      toast.success(`Saved Dr. ${docName.trim()} to Health.`);
      setDocName('');
      setDocClinic('');
      setDocPhone('');
      await onRefresh();
    } catch {
      toast.error('Network error adding doctor.');
    } finally {
      setAddingDoctor(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          Destination:{' '}
          <strong className="text-foreground">
            {destCity || 'Destination City'}
            {destState ? `, ${destState}` : ''}
          </strong>
        </div>
        <Button size="sm" disabled={saving} onClick={() => void handleSave()}>
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving...' : 'Save Local Life'}</span>
        </Button>
      </div>

      {/* State Local Rules Reference (Flagged Verify) */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span>Local Rules Reference — {stateLocalRule.state}</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Source: {stateLocalRule.source} · Last verified:{' '}
              <span className="font-mono tabular-nums">{stateLocalRule.lastVerified}</span> ·{' '}
              <strong className="text-amber-700 dark:text-amber-400">Verify locally before acting</strong>
            </p>
          </div>
          <Select
            value={state.policeVerificationStatus}
            onChange={(e) =>
              setState({
                ...state,
                policeVerificationStatus: e.target.value as LocalLifePlan['policeVerificationStatus'],
              })
            }
            className="h-8 text-xs w-44"
            aria-label="Police verification status"
          >
            <option value="not_required">Police verification: N/A</option>
            <option value="pending">Police verification: Pending</option>
            <option value="submitted">Police verification: Submitted</option>
            <option value="verified">Police verification: Verified</option>
          </Select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-md border border-border bg-muted/20 space-y-1">
            <div className="font-medium text-foreground">
              Tenant Police Verification{' '}
              {stateLocalRule.policeVerificationMandatory ? '(Commonly Mandatory — Verify)' : '(Advisory — Verify)'}
            </div>
            <p className="text-muted-foreground leading-relaxed">{stateLocalRule.tenantPoliceVerification}</p>
            <p className="text-muted-foreground">
              <strong>Portal:</strong> {stateLocalRule.policePortalHint}
            </p>
          </div>
          <div className="p-3 rounded-md border border-border bg-muted/20 space-y-1">
            <div className="font-medium text-foreground">Society, Civic &amp; Out-of-State Vehicle Notes</div>
            <p className="text-muted-foreground leading-relaxed">{stateLocalRule.societyAndCivicNotes}</p>
            <p className="text-muted-foreground leading-relaxed">{stateLocalRule.vehicleRtoNote}</p>
          </div>
        </div>
      </Card>

      {/* Neighbourhood Essentials */}
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
          <MapPin className="h-4 w-4 text-primary" />
          <span>Neighbourhood Essentials</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <Label htmlFor="ess-hosp">Nearest 24x7 Hospital</Label>
            <Input
              id="ess-hosp"
              value={state.essentials.hospital}
              onChange={(e) =>
                setState({ ...state, essentials: { ...state.essentials, hospital: e.target.value } })
              }
              placeholder="Name, distance, ER phone"
            />
          </div>
          <div>
            <Label htmlFor="ess-pharm">Nearest Pharmacy</Label>
            <Input
              id="ess-pharm"
              value={state.essentials.pharmacy}
              onChange={(e) =>
                setState({ ...state, essentials: { ...state.essentials, pharmacy: e.target.value } })
              }
              placeholder="24x7 chemist / Apollo Pharmacy"
            />
          </div>
          <div>
            <Label htmlFor="ess-groc">Groceries &amp; Fresh Market</Label>
            <Input
              id="ess-groc"
              value={state.essentials.groceries}
              onChange={(e) =>
                setState({ ...state, essentials: { ...state.essentials, groceries: e.target.value } })
              }
              placeholder="Local mandi / supermarket"
            />
          </div>
          <div>
            <Label htmlFor="ess-transit">Metro / Bus / Auto Stand</Label>
            <Input
              id="ess-transit"
              value={state.essentials.transit}
              onChange={(e) =>
                setState({ ...state, essentials: { ...state.essentials, transit: e.target.value } })
              }
              placeholder="Nearest metro station & feeder"
            />
          </div>
          <div>
            <Label htmlFor="ess-atm">ATM &amp; Bank Branch</Label>
            <Input
              id="ess-atm"
              value={state.essentials.atm}
              onChange={(e) =>
                setState({ ...state, essentials: { ...state.essentials, atm: e.target.value } })
              }
              placeholder="Nearest ATM / home bank branch"
            />
          </div>
          <div>
            <Label htmlFor="ess-police">Local Police Station</Label>
            <Input
              id="ess-police"
              value={state.essentials.policeStation}
              onChange={(e) =>
                setState({ ...state, essentials: { ...state.essentials, policeStation: e.target.value } })
              }
              placeholder="Jurisdiction station & beat office"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <Label htmlFor="ess-emerg">Emergency Numbers</Label>
            <Input
              id="ess-emerg"
              value={state.essentials.emergencyNumbers}
              onChange={(e) =>
                setState({
                  ...state,
                  essentials: { ...state.essentials, emergencyNumbers: e.target.value },
                })
              }
            />
          </div>
        </div>
      </Card>

      {/* Local-Language Survival Phrases -> Learn Deck */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <BookOpen className="h-4 w-4 text-primary" />
              <span>Local-Language Survival Phrases (Learn Deck)</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Add everyday phrases and generate a spaced-repetition flashcard deck in Learn.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {state.language.learnDeckId && (
              <a
                href="/personal/plan-learn/learn?tab=custom-decks"
                className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 hover:underline"
              >
                <span>Open Learn Deck</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={creatingDeck}
              onClick={() => void handleCreateLanguageDeck()}
            >
              <span>{creatingDeck ? 'Creating Deck...' : 'Create Deck in Learn'}</span>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="local-lang">Target Local Language</Label>
            <Input
              id="local-lang"
              value={state.language.targetLanguage}
              onChange={(e) =>
                setState({
                  ...state,
                  language: { ...state.language, targetLanguage: e.target.value },
                })
              }
              placeholder="e.g., Kannada, Marathi, Tamil, Telugu, Bengali, Gujarati"
            />
          </div>
          {state.language.learnDeckTitle && (
            <div className="flex items-end pb-1.5 text-xs text-muted-foreground">
              Linked Learn deck: <strong className="text-foreground ml-1">{state.language.learnDeckTitle}</strong>
            </div>
          )}
        </div>

        <div className="overflow-x-auto border border-border rounded-md">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                <th className="py-1.5 px-2.5 font-medium">English Phrase</th>
                <th className="py-1.5 px-2.5 font-medium">Local Phrase</th>
                <th className="py-1.5 px-2.5 font-medium">Phonetic / Pronunciation</th>
                <th className="py-1.5 px-2.5 font-medium">Context</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {state.language.phrases.map((ph, idx) => (
                <tr key={idx}>
                  <td className="py-1.5 px-2.5 font-medium text-foreground">{ph.english}</td>
                  <td className="py-1.5 px-2.5">
                    <Input
                      value={ph.localPhrase}
                      onChange={(e) => {
                        const next = [...state.language.phrases];
                        next[idx] = { ...ph, localPhrase: e.target.value };
                        setState({ ...state, language: { ...state.language, phrases: next } });
                      }}
                      placeholder="Local script or wording"
                      className="h-7 text-xs"
                    />
                  </td>
                  <td className="py-1.5 px-2.5">
                    <Input
                      value={ph.phonetic}
                      onChange={(e) => {
                        const next = [...state.language.phrases];
                        next[idx] = { ...ph, phonetic: e.target.value };
                        setState({ ...state, language: { ...state.language, phrases: next } });
                      }}
                      placeholder="How to pronounce"
                      className="h-7 text-xs"
                    />
                  </td>
                  <td className="py-1.5 px-2.5 text-muted-foreground whitespace-nowrap">{ph.context}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Health & Children's School */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Health Transfer */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <HeartPulse className="h-4 w-4 text-primary" />
              <span>Health: New Doctors &amp; Record Transfer</span>
            </h3>
            <a
              href="/personal/vault-health/health"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <span>Open Health</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={state.health.medicalRecordsTransferred}
                onChange={(e) =>
                  setState({
                    ...state,
                    health: { ...state.health, medicalRecordsTransferred: e.target.checked },
                  })
                }
              />
              <span>Collected past lab reports, vaccination cards &amp; medical summaries</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={state.health.prescriptionsBackedUp}
                onChange={(e) =>
                  setState({
                    ...state,
                    health: { ...state.health, prescriptionsBackedUp: e.target.checked },
                  })
                }
              />
              <span>Active prescriptions &amp; 30-day refill buffer recorded in Health</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={state.health.emergencyBloodBankNoted}
                onChange={(e) =>
                  setState({
                    ...state,
                    health: { ...state.health, emergencyBloodBankNoted: e.target.checked },
                  })
                }
              />
              <span>Verified cashless network hospitals under health insurance in new city</span>
            </label>
          </div>

          <form onSubmit={(e) => void handleAddDoctor(e)} className="pt-2 border-t border-border space-y-2">
            <div className="text-xs font-medium text-foreground">Add New-City Doctor Directly to Health</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Input
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder="Doctor name"
                className="h-8 text-xs"
                required
              />
              <Input
                value={docSpecialty}
                onChange={(e) => setDocSpecialty(e.target.value)}
                placeholder="Specialty (GP, Paediatrician...)"
                className="h-8 text-xs"
              />
              <Input
                value={docClinic}
                onChange={(e) => setDocClinic(e.target.value)}
                placeholder="Clinic / Hospital"
                className="h-8 text-xs"
              />
              <Input
                value={docPhone}
                onChange={(e) => setDocPhone(e.target.value)}
                placeholder="Phone"
                className="h-8 text-xs"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={addingDoctor}>
              <Plus className="h-3.5 w-3.5" />
              <span>{addingDoctor ? 'Adding...' : 'Save Doctor to Health'}</span>
            </Button>
          </form>

          {healthDoctors.length > 0 && (
            <div className="pt-2 border-t border-border space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">
                Saved Doctors in Health ({healthDoctors.length})
              </div>
              <ul className="divide-y divide-border text-xs">
                {healthDoctors.slice(0, 5).map((d) => (
                  <li key={d.id} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {d.doctor_name} · <span className="font-normal text-muted-foreground">{d.specialty}</span>
                    </span>
                    <span className="text-muted-foreground truncate max-w-[160px]">
                      {d.clinic_or_hospital || ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        {/* Children School Transfer */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <GraduationCap className="h-4 w-4 text-primary" />
              <span>Children: School Transfer Certificate &amp; Admission</span>
            </h3>
            <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={state.school.applicable}
                onChange={(e) =>
                  setState({
                    ...state,
                    school: { ...state.school, applicable: e.target.checked },
                  })
                }
              />
              <span>Applicable</span>
            </label>
          </div>

          {!state.school.applicable ? (
            <p className="text-xs text-muted-foreground py-3">
              Toggle <strong>Applicable</strong> above if this move involves school Transfer Certificate (TC) collection and new-city admission timelines.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label htmlFor="school-cur">Current School</Label>
                  <Input
                    id="school-cur"
                    value={state.school.currentSchoolName}
                    onChange={(e) =>
                      setState({
                        ...state,
                        school: { ...state.school, currentSchoolName: e.target.value },
                      })
                    }
                    placeholder="School name & board (CBSE/ICSE/IB)"
                  />
                </div>
                <div>
                  <Label htmlFor="school-tc">Transfer Certificate (TC) Status</Label>
                  <Select
                    id="school-tc"
                    value={state.school.transferCertificateStatus}
                    onChange={(e) =>
                      setState({
                        ...state,
                        school: {
                          ...state.school,
                          transferCertificateStatus: e.target.value as LocalLifePlan['school']['transferCertificateStatus'],
                        },
                      })
                    }
                  >
                    <option value="not_needed">Not requested yet</option>
                    <option value="requested">Requested</option>
                    <option value="received">Received (keep in Vault)</option>
                    <option value="submitted">Submitted to new school</option>
                  </Select>
                </div>
              </div>

              <div className="divide-y divide-border border border-border rounded-md">
                {state.school.milestones.map((ms, idx) => (
                  <div key={ms.key} className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-foreground flex-1 min-w-[180px]">{ms.label}</span>
                    <Input
                      type="date"
                      value={ms.dueDate}
                      onChange={(e) => {
                        const next = [...state.school.milestones];
                        next[idx] = { ...ms, dueDate: e.target.value };
                        setState({ ...state, school: { ...state.school, milestones: next } });
                      }}
                      className="h-7 text-xs w-36 font-mono tabular-nums"
                    />
                    <Select
                      value={ms.status}
                      onChange={(e) => {
                        const next = [...state.school.milestones];
                        next[idx] = {
                          ...ms,
                          status: e.target.value as 'todo' | 'in_progress' | 'done' | 'not_applicable',
                        };
                        setState({ ...state, school: { ...state.school, milestones: next } });
                      }}
                      className="h-7 text-xs w-28"
                    >
                      <option value="todo">To do</option>
                      <option value="in_progress">In progress</option>
                      <option value="done">Done</option>
                      <option value="not_applicable">N/A</option>
                    </Select>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
