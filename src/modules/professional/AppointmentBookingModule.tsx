import React, { useState } from 'react';
import { Bell, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, SegmentedTabs, Select, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { formatDate, formatINR, generateId } from '../../lib/utils';

interface Booking {
  id: string;
  clientName: string;
  clientContact: string;
  service: string;
  feeInr: number;
  date: string;
  timeSlot: string;
  status: 'Confirmed' | 'Pending' | 'Completed';
}

const SLOTS = ['10:00 IST', '11:30 IST', '15:00 IST', '17:00 IST', '19:30 IST'];

const DEFAULT_BOOKINGS: Booking[] = [
  {
    id: 'bk1',
    clientName: 'Siddharth Nair',
    clientContact: 'siddharth@example.in',
    service: '60-min Security Architecture Audit',
    feeInr: 4_500,
    date: '2026-12-12',
    timeSlot: '11:30 IST',
    status: 'Confirmed',
  },
];

export const AppointmentBookingModule: React.FC = () => {
  const { data: bookings, setData, replace } = useModuleState<Booking[]>('appointment-booking', DEFAULT_BOOKINGS);
  const [view, setView] = useState<'manage' | 'preview'>('manage');
  const [form, setForm] = useState({
    clientName: '',
    clientContact: '',
    service: '60-min Security Architecture Audit',
    feeInr: 4_500,
    date: new Date().toISOString().slice(0, 10),
    timeSlot: SLOTS[0],
  });

  const handleBook = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.clientName.trim()) return;
    setData((prev) => [{ ...form, id: generateId(), status: 'Confirmed' }, ...prev]);
    setForm((f) => ({ ...f, clientName: '', clientContact: '' }));
    toast.success('Appointment booked and saved locally.');
  };

  const sendReminder = (b: Booking) => {
    const msg = `Reminder: Your ${b.service} with Jyotirmoy Bhowmik is scheduled on ${formatDate(b.date)} at ${b.timeSlot}.`;
    const a = document.createElement('a');
    if (b.clientContact.includes('@')) {
      a.href = `mailto:${encodeURIComponent(b.clientContact)}?subject=${encodeURIComponent('Appointment Reminder')}&body=${encodeURIComponent(msg)}`;
    } else {
      const digits = b.clientContact.replace(/[^0-9]/g, '');
      a.href = `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    a.click();
  };

  return (
    <ModuleShell
      moduleId="appointment-booking"
      exportData={bookings}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as Booking[]);
      }}
      actions={
        <SegmentedTabs
          value={view}
          onChange={setView}
          options={[
            { value: 'manage', label: 'Manage Bookings' },
            { value: 'preview', label: 'Client Booking Page' },
          ]}
        />
      }
    >
      {view === 'preview' ? (
        <Card className="max-w-xl mx-auto p-6 space-y-5">
          <div className="border-b border-border pb-4">
            <div className="text-xs text-muted-foreground">personal.jyotirmoyb.com · Consulting Booking</div>
            <h2 className="text-lg font-bold text-foreground mt-1">Book a Session with Jyotirmoy</h2>
            <p className="text-xs text-muted-foreground mt-1">
              Select a service, date, and IST time slot below. Instant confirmation.
            </p>
          </div>
          <form onSubmit={handleBook} className="space-y-4">
            <div>
              <Label htmlFor="bk-svc">Consultation Type</Label>
              <Select
                id="bk-svc"
                value={form.service}
                onChange={(e) => {
                  const val = e.target.value;
                  const fee = val.includes('30-min') ? 2_000 : val.includes('Firewall') ? 7_500 : 4_500;
                  setForm({ ...form, service: val, feeInr: fee });
                }}
              >
                <option value="30-min Advisory Call">30-min Advisory Call — ₹2,000</option>
                <option value="60-min Security Architecture Audit">60-min Security Architecture Audit — ₹4,500</option>
                <option value="90-min Firewall & Cloud Deep Dive">90-min Firewall &amp; Cloud Deep Dive — ₹7,500</option>
              </Select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="bk-date">Preferred Date</Label>
                <Input id="bk-date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
              </div>
              <div>
                <Label htmlFor="bk-slot">Time Slot (IST)</Label>
                <Select id="bk-slot" value={form.timeSlot} onChange={(e) => setForm({ ...form, timeSlot: e.target.value })}>
                  {SLOTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="bk-cname">Your Name</Label>
                <Input id="bk-cname" value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} required />
              </div>
              <div>
                <Label htmlFor="bk-ccont">Email or WhatsApp Number</Label>
                <Input id="bk-ccont" value={form.clientContact} onChange={(e) => setForm({ ...form, clientContact: e.target.value })} placeholder="email or 9198..." required />
              </div>
            </div>
            <Button type="submit" className="w-full">
              Confirm Booking ({formatINR(form.feeInr)})
            </Button>
          </form>
        </Card>
      ) : (
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-foreground mb-3">Quick Add Appointment</h2>
            <form onSubmit={handleBook} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <div>
                <Label htmlFor="m-cn">Client Name</Label>
                <Input id="m-cn" value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} required />
              </div>
              <div>
                <Label htmlFor="m-cc">Email / WhatsApp</Label>
                <Input id="m-cc" value={form.clientContact} onChange={(e) => setForm({ ...form, clientContact: e.target.value })} required />
              </div>
              <div>
                <Label htmlFor="m-sv">Service</Label>
                <Input id="m-sv" value={form.service} onChange={(e) => setForm({ ...form, service: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="m-dt">Date</Label>
                <Input id="m-dt" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="m-sl">Slot</Label>
                <Select id="m-sl" value={form.timeSlot} onChange={(e) => setForm({ ...form, timeSlot: e.target.value })}>
                  {SLOTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </div>
              <Button type="submit" className="w-full">
                <Plus className="h-4 w-4" />
                Add Slot
              </Button>
            </form>
          </Card>

          {bookings.length === 0 ? (
            <EmptyState title="No appointments booked" description="Switch to Client Booking Page or add a slot above." />
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 text-left font-medium">Client</th>
                      <th className="px-4 py-2.5 text-left font-medium">Service</th>
                      <th className="px-4 py-2.5 text-left font-medium">Date &amp; Time</th>
                      <th className="px-4 py-2.5 text-right font-medium">Fee</th>
                      <th className="px-4 py-2.5 text-left font-medium">Status</th>
                      <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {bookings.map((b) => (
                      <tr key={b.id} className="hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{b.clientName}</div>
                          <div className="text-xs text-muted-foreground">{b.clientContact}</div>
                        </td>
                        <td className="px-4 py-3 text-xs">{b.service}</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {formatDate(b.date)} · {b.timeSlot}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{formatINR(b.feeInr)}</td>
                        <td className="px-4 py-3">
                          <StatusText tone={b.status === 'Completed' ? 'ok' : 'warn'}>{b.status}</StatusText>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                          <Button variant="outline" size="sm" onClick={() => sendReminder(b)}>
                            <Bell className="h-3.5 w-3.5" />
                            Remind
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setData((p) => p.map((x) => (x.id === b.id ? { ...x, status: 'Completed' } : x)))
                            }
                            title="Mark completed"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setData((p) => p.filter((x) => x.id !== b.id))} aria-label="Delete booking">
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}
    </ModuleShell>
  );
};
