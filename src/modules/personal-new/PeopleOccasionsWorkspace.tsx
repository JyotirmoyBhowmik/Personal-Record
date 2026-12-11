import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Bell,
  Gift,
  Plus,
  Trash2,
  UserCheck,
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
import { computeUpcomingOccasions } from '../../lib/engines/personalModulesEngine';
import { formatINR } from '../../lib/utils';

interface GiftHistoryItem {
  date: string;
  occasion: string;
  gift: string;
  amountInr?: number;
}

interface PersonRow extends DbCollectionItem {
  fullName: string;
  relationship: string;
  birthday?: string | null;
  anniversary?: string | null;
  phone?: string | null;
  email?: string | null;
  vaultContactId?: string | null;
  giftIdeas?: string | null;
  giftHistory: GiftHistoryItem[];
  notes?: string | null;
}

interface OccasionRow extends DbCollectionItem {
  personId?: string | null;
  title: string;
  occasionDate: string;
  occasionType: string;
  remindDays: number[];
  giftBudget: number | string;
  giftStatus: string;
  giftGiven?: string | null;
}

interface VaultContactSummary extends DbCollectionItem {
  fullName?: string;
  name?: string;
  relationship?: string;
}

type PeopleTab = 'upcoming' | 'people' | 'occasions';

export const PeopleOccasionsWorkspace: React.FC = () => {
  const [tab, setTab] = useState<PeopleTab>('upcoming');

  const peopleCol = useDbModuleCollection<PersonRow>({ moduleId: 'people-occasions', apiSlug: 'people-occasions' });
  const occasionsCol = useDbModuleCollection<OccasionRow>({ moduleId: 'occasion-reminders', apiSlug: 'occasion-reminders' });
  const vaultContactsCol = useDbModuleCollection<VaultContactSummary>({ moduleId: 'vault-contacts', apiSlug: 'vault-contacts' });

  // Person form
  const [showPersonForm, setShowPersonForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [relationship, setRelationship] = useState('Family');
  const [birthday, setBirthday] = useState('');
  const [anniversary, setAnniversary] = useState('');
  const [vaultContactId, setVaultContactId] = useState('');
  const [giftIdeas, setGiftIdeas] = useState('');
  const [notes, setNotes] = useState('');

  // Quick gift history form
  const [giftTargetPersonId, setGiftTargetPersonId] = useState<string | null>(null);
  const [giftDesc, setGiftDesc] = useState('');
  const [giftOccasion, setGiftOccasion] = useState('Birthday');
  const [giftAmount, setGiftAmount] = useState('');

  // Occasion form
  const [showOccForm, setShowOccForm] = useState(false);
  const [occPersonId, setOccPersonId] = useState('');
  const [occTitle, setOccTitle] = useState('');
  const [occDate, setOccDate] = useState('');
  const [occType, setOccType] = useState('birthday');
  const [occBudget, setOccBudget] = useState('');
  const [occGiftGiven, setOccGiftGiven] = useState('');

  const upcoming = useMemo(
    () => computeUpcomingOccasions(peopleCol.items, occasionsCol.items),
    [occasionsCol.items, peopleCol.items],
  );

  const vaultContactById = useMemo(
    () => new Map(vaultContactsCol.items.map((c) => [c.id, c])),
    [vaultContactsCol.items],
  );
  const personById = useMemo(
    () => new Map(peopleCol.items.map((p) => [p.id, p])),
    [peopleCol.items],
  );

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) return;
    await peopleCol.createItem({
      fullName: fullName.trim(),
      relationship: relationship.trim() || 'Friend',
      birthday: birthday || null,
      anniversary: anniversary || null,
      vaultContactId: vaultContactId || null,
      giftIdeas: giftIdeas.trim() || null,
      giftHistory: [],
      notes: notes.trim() || null,
    });
    toast.success('Person added.');
    setShowPersonForm(false);
    setFullName('');
    setBirthday('');
    setAnniversary('');
    setVaultContactId('');
    setGiftIdeas('');
    setNotes('');
  };

  const handleLogGiftHistory = async (person: PersonRow) => {
    if (!giftDesc.trim()) return;
    const entry: GiftHistoryItem = {
      date: new Date().toISOString().slice(0, 10),
      occasion: giftOccasion.trim() || 'Occasion',
      gift: giftDesc.trim(),
      amountInr: giftAmount ? Number(giftAmount) : undefined,
    };
    await peopleCol.updateItem(person.id, {
      giftHistory: [entry, ...(Array.isArray(person.giftHistory) ? person.giftHistory : [])],
    });
    toast.success('Gift history recorded.');
    setGiftTargetPersonId(null);
    setGiftDesc('');
    setGiftAmount('');
  };

  const handleSaveOccasion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!occTitle.trim() || !occDate) return;
    await occasionsCol.createItem({
      personId: occPersonId || null,
      title: occTitle.trim(),
      occasionDate: occDate,
      occasionType: occType,
      remindDays: [7, 1],
      giftBudget: Number(occBudget) || 0,
      giftStatus: occGiftGiven.trim() ? 'given' : 'pending',
      giftGiven: occGiftGiven.trim() || null,
    });
    toast.success('Occasion saved with 7-day & 1-day reminders.');
    setShowOccForm(false);
    setOccTitle('');
    setOccDate('');
    setOccBudget('');
    setOccGiftGiven('');
  };

  const dueSoonCount = upcoming.filter((u) => u.daysUntil <= 7).length;

  return (
    <ModuleShell
      moduleId="people-occasions"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => { setTab('occasions'); setShowOccForm((v) => !v); }}>
            <Plus className="h-4 w-4" />
            Add Occasion
          </Button>
          <Button size="sm" onClick={() => { setTab('people'); setShowPersonForm((v) => !v); }}>
            <Plus className="h-4 w-4" />
            Add Person
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Top Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Reminders Within 7 Days</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">{dueSoonCount}</p>
            <p className="mt-1 text-xs text-muted-foreground">Alerts trigger 7 days & 1 day ahead</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">People Tracked</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">{peopleCol.items.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">Birthdays, anniversaries & gift ideas</p>
          </Card>
          <Card className="p-4 flex flex-col justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Vault Contacts Link</p>
              <p className="mt-0.5 text-xs text-foreground">
                Sensitive addresses & phone numbers live in Vault Contacts
              </p>
            </div>
            <Link
              to="/personal/vault-health/vault?tab=contacts"
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Open Vault Contacts <ArrowUpRight className="h-3 w-3" />
            </Link>
          </Card>
        </div>

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'upcoming', label: `Upcoming (${upcoming.length})` },
            { value: 'people', label: `People & Gifts (${peopleCol.items.length})` },
            { value: 'occasions', label: `Occasions (${occasionsCol.items.length})` },
          ]}
        />

        {/* Tab 1: Upcoming (7-day & 1-day reminders) */}
        {tab === 'upcoming' && (
          upcoming.length === 0 ? (
            <EmptyState
              title="No upcoming birthdays or occasions"
              description="Add people with birthdays/anniversaries or custom occasions to get automatic 7-day and 1-day ahead reminders."
              actionLabel="Add Person"
              onAction={() => { setTab('people'); setShowPersonForm(true); }}
            />
          ) : (
            <Card className="divide-y divide-border overflow-hidden">
              {upcoming.map((item) => (
                <div key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Bell className={`h-4 w-4 shrink-0 ${item.daysUntil <= 1 ? 'text-rose-600 dark:text-rose-400' : item.daysUntil <= 7 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`} />
                      <span className="text-sm font-medium text-foreground">{item.title}</span>
                      <span className="text-xs text-muted-foreground">· {item.occasionType}</span>
                    </div>
                    {item.giftIdeas && (
                      <p className="text-xs text-muted-foreground pl-6">Gift ideas: {item.giftIdeas}</p>
                    )}
                  </div>
                  <div className="text-right text-xs tabular-nums font-mono shrink-0">
                    <p className="font-semibold text-foreground">
                      {item.daysUntil === 0
                        ? 'Today'
                        : item.daysUntil === 1
                          ? 'Tomorrow (1-day alert)'
                          : item.daysUntil <= 7
                            ? `In ${item.daysUntil} days (7-day window)`
                            : `In ${item.daysUntil} days`}
                    </p>
                    <p className="text-muted-foreground">{item.nextDate}</p>
                  </div>
                </div>
              ))}
            </Card>
          )
        )}

        {/* Tab 2: People & Gift History */}
        {tab === 'people' && (
          <div className="space-y-4">
            {showPersonForm && (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-foreground">Add Person</h3>
                  <Button size="icon" variant="ghost" onClick={() => setShowPersonForm(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <form onSubmit={handleSavePerson} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Full Name *</Label>
                    <Input required value={fullName} onChange={(e) => setFullName(e.target.value)} />
                  </div>
                  <div>
                    <Label>Relationship</Label>
                    <Input value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Family, Friend, Colleague" />
                  </div>
                  <div>
                    <Label>Link to Vault Contact (Optional)</Label>
                    <Select value={vaultContactId} onChange={(e) => setVaultContactId(e.target.value)}>
                      <option value="">Not linked</option>
                      {vaultContactsCol.items.map((c) => (
                        <option key={c.id} value={c.id}>{c.fullName || c.name || c.id.slice(0, 8)}</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Birthday</Label>
                    <Input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} />
                  </div>
                  <div>
                    <Label>Anniversary</Label>
                    <Input type="date" value={anniversary} onChange={(e) => setAnniversary(e.target.value)} />
                  </div>
                  <div className="md:col-span-3">
                    <Label>Gift Ideas</Label>
                    <Textarea value={giftIdeas} onChange={(e) => setGiftIdeas(e.target.value)} placeholder="Favourite books, coffee roasters, brands, sizes..." />
                  </div>
                  <div className="md:col-span-3">
                    <Label>Notes</Label>
                    <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowPersonForm(false)}>Cancel</Button>
                    <Button type="submit">Save Person</Button>
                  </div>
                </form>
              </Card>
            )}

            {peopleCol.items.length === 0 ? (
              <EmptyState title="No people saved yet" description="Keep track of birthdays, anniversaries, gift ideas, past gifts, and optional links to Vault Contacts." />
            ) : (
              <div className="space-y-3">
                {peopleCol.items.map((p) => {
                  const linkedVaultContact = p.vaultContactId ? vaultContactById.get(p.vaultContactId) : undefined;
                  const history = Array.isArray(p.giftHistory) ? p.giftHistory : [];
                  return (
                    <Card key={p.id} className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-foreground">{p.fullName}</span>
                            <span className="text-xs text-muted-foreground">· {p.relationship}</span>
                            {p.vaultContactId && (
                              <Link
                                to="/personal/vault-health/vault?tab=contacts"
                                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                              >
                                <UserCheck className="h-3.5 w-3.5" />
                                {linkedVaultContact?.fullName || linkedVaultContact?.name || 'Vault Contact'}
                              </Link>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground tabular-nums font-mono">
                            {p.birthday ? `Birthday: ${p.birthday.slice(0, 10)}` : 'No birthday'}
                            {p.anniversary ? ` · Anniversary: ${p.anniversary.slice(0, 10)}` : ''}
                          </p>
                          {p.giftIdeas && (
                            <p className="text-xs text-foreground">Ideas: {p.giftIdeas}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setGiftTargetPersonId(giftTargetPersonId === p.id ? null : p.id)}
                          >
                            <Gift className="h-3.5 w-3.5" />
                            Log Gift
                          </Button>
                          <Button size="icon" variant="ghost" onClick={() => void peopleCol.deleteItem(p.id)}>
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        </div>
                      </div>

                      {giftTargetPersonId === p.id && (
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-border">
                          <Input value={giftOccasion} onChange={(e) => setGiftOccasion(e.target.value)} placeholder="Occasion" />
                          <Input value={giftDesc} onChange={(e) => setGiftDesc(e.target.value)} placeholder="Gift given..." className="sm:col-span-2" />
                          <div className="flex gap-2">
                            <Input type="number" min="0" value={giftAmount} onChange={(e) => setGiftAmount(e.target.value)} placeholder="₹" />
                            <Button size="sm" onClick={() => void handleLogGiftHistory(p)}>Save</Button>
                          </div>
                        </div>
                      )}

                      {history.length > 0 && (
                        <div className="border-t border-border pt-2 space-y-1">
                          <p className="text-[11px] font-medium text-muted-foreground">Gift History</p>
                          {history.map((g, idx) => (
                            <p key={idx} className="text-xs text-muted-foreground">
                              {g.date} · {g.occasion} — <span className="text-foreground">{g.gift}</span>
                              {g.amountInr ? ` (${formatINR(g.amountInr)})` : ''}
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

        {/* Tab 3: Occasions */}
        {tab === 'occasions' && (
          <div className="space-y-4">
            {showOccForm && (
              <Card className="p-5">
                <form onSubmit={handleSaveOccasion} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <Label>Occasion Title *</Label>
                    <Input required value={occTitle} onChange={(e) => setOccTitle(e.target.value)} placeholder="Diwali family gifts / Parents Anniversary" />
                  </div>
                  <div>
                    <Label>Date *</Label>
                    <Input type="date" required value={occDate} onChange={(e) => setOccDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Type</Label>
                    <Select value={occType} onChange={(e) => setOccType(e.target.value)}>
                      <option value="birthday">Birthday</option>
                      <option value="anniversary">Anniversary</option>
                      <option value="festival">Festival</option>
                      <option value="milestone">Milestone</option>
                      <option value="other">Other</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Linked Person</Label>
                    <Select value={occPersonId} onChange={(e) => setOccPersonId(e.target.value)}>
                      <option value="">None</option>
                      {peopleCol.items.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                    </Select>
                  </div>
                  <div>
                    <Label>Gift Budget (₹)</Label>
                    <Input type="number" min="0" value={occBudget} onChange={(e) => setOccBudget(e.target.value)} />
                  </div>
                  <div>
                    <Label>Gift Given / Planned</Label>
                    <Input value={occGiftGiven} onChange={(e) => setOccGiftGiven(e.target.value)} />
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowOccForm(false)}>Cancel</Button>
                    <Button type="submit">Save Occasion</Button>
                  </div>
                </form>
              </Card>
            )}

            <Card className="divide-y divide-border overflow-hidden">
              {occasionsCol.items.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">No custom occasions recorded.</p>
              ) : (
                occasionsCol.items.map((o) => (
                  <div key={o.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {o.title}
                        {o.personId && personById.get(o.personId) ? ` · ${personById.get(o.personId)?.fullName}` : ''}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums font-mono">
                        {o.occasionDate.slice(0, 10)} · {o.occasionType} · Reminds 7d & 1d ahead
                        {Number(o.giftBudget) > 0 ? ` · Budget ${formatINR(Number(o.giftBudget))}` : ''}
                        {o.giftGiven ? ` · Gift: ${o.giftGiven}` : ''}
                      </p>
                    </div>
                    <Button size="icon" variant="ghost" onClick={() => void occasionsCol.deleteItem(o.id)}>
                      <Trash2 className="h-4 w-4 text-muted-foreground" />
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
