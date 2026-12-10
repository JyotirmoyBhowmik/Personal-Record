import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  CalendarPlus,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  Select,
  StatusText,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import {
  APPOINTMENT_SERVICES,
  APPOINTMENT_SLOTS,
  deleteBookingFromPg,
  exportBookingsToCsv,
  generateAppointmentIcs,
  hasSlotConflict,
  hydrateBookingsFromPg,
  parseBookingsCsv,
  syncBookingToPg,
  type Booking,
} from '../../lib/engines/appointmentBookingEngine';
import { downloadTextFile, formatDate, formatINR, generateId } from '../../lib/utils';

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
    paymentStatus: 'unpaid',
    meetingLink: 'https://meet.google.com/sec-arch-ist',
  },
];

export const AppointmentBookingModule: React.FC = () => {
  const { data: rawBookings, setData, replace } = useModuleState<Booking[]>('appointment-booking', DEFAULT_BOOKINGS);
  const bookings = Array.isArray(rawBookings) ? rawBookings : DEFAULT_BOOKINGS;

  const [view, setView] = useState<'manage' | 'preview'>('manage');
  const [form, setForm] = useState({
    clientName: '',
    clientContact: '',
    service: '60-min Security Architecture Audit',
    feeInr: 4_500,
    date: new Date().toISOString().slice(0, 10),
    timeSlot: APPOINTMENT_SLOTS[0],
    meetingLink: '',
    notes: '',
  });
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    void (async () => {
      const pgRows = await hydrateBookingsFromPg();
      if (pgRows && pgRows.length > 0) {
        setData(pgRows);
      } else if (pgRows && pgRows.length === 0 && bookings.length > 0) {
        for (const existing of bookings) {
          await syncBookingToPg(existing);
        }
      }
    })();
  }, [setData, bookings]);

  const conflictCheck = useMemo(
    () =>
      hasSlotConflict(bookings, {
        id: 'candidate',
        date: form.date,
        timeSlot: form.timeSlot,
        service: form.service,
      }),
    [bookings, form.date, form.timeSlot, form.service],
  );

  const stats = useMemo(() => {
    let upcoming = 0;
    let completed = 0;
    let totalRevenue = 0;
    for (const b of bookings) {
      if (b.status === 'Cancelled') continue;
      if (b.status === 'Completed') {
        completed++;
        totalRevenue += b.feeInr;
      } else {
        upcoming++;
        if (b.paymentStatus === 'paid') totalRevenue += b.feeInr;
      }
    }
    return { upcoming, completed, totalRevenue };
  }, [bookings]);

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.clientName.trim()) return;

    if (conflictCheck.conflict) {
      toast.error(
        `Double-booking blocked: ${form.date} at ${form.timeSlot} overlaps with ${conflictCheck.conflictingBooking?.clientName}.`,
      );
      return;
    }

    const created: Booking = {
      ...form,
      id: generateId(),
      status: 'Confirmed',
      paymentStatus: 'unpaid',
    };

    const syncRes = await syncBookingToPg(created);
    if (syncRes.conflictError) {
      toast.error(syncRes.conflictError);
      return;
    }

    const finalRecord = syncRes.booking ?? created;
    setData((prev) => [finalRecord, ...(Array.isArray(prev) ? prev : [])]);
    setForm((f) => ({ ...f, clientName: '', clientContact: '', notes: '' }));
    toast.success('Appointment booked and synced with Postgres.');
  };

  const handleUpdateBooking = (targetId: string, updater: (b: Booking) => Booking) => {
    let updated: Booking | null = null;
    setData((prev) =>
      prev.map((x) => {
        if (x.id === targetId) {
          updated = updater(x);
          return updated;
        }
        return x;
      }),
    );
    if (updated) {
      void syncBookingToPg(updated);
    }
  };

  const handleDeleteBooking = (b: Booking) => {
    setData((p) => p.filter((x) => x.id !== b.id));
    void deleteBookingFromPg(b);
    toast.success('Appointment removed');
  };

  const handleDownloadIcs = (b: Booking) => {
    const ics = generateAppointmentIcs(b);
    downloadTextFile(
      `appointment-${b.date}-${b.clientName.replace(/[^a-zA-Z0-9_-]/g, '_')}.ics`,
      ics,
      'text/calendar',
    );
    toast.success('Downloaded .ics calendar invite');
  };

  const handleExportCsv = () => {
    const csv = exportBookingsToCsv(bookings);
    downloadTextFile(`appointments-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
    toast.success(`Exported ${bookings.length} appointment(s) to CSV`);
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const parsed = parseBookingsCsv(text);
      if (parsed.length === 0) {
        toast.error('No valid appointments found in CSV');
        return;
      }
      setData((prev) => [...parsed, ...(Array.isArray(prev) ? prev : [])]);
      for (const item of parsed) {
        await syncBookingToPg(item);
      }
      toast.success(`Imported ${parsed.length} appointment(s) from CSV`);
    };
    reader.readAsText(file);
    e.target.value = '';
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
        if (Array.isArray(inc)) {
          const next = inc as Booking[];
          void replace(next);
          for (const item of next) {
            void syncBookingToPg(item);
          }
        }
      }}
      actions={
        <>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportCsv}
          />
          <Button variant="outline" size="sm" onClick={handleExportCsv}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => csvInputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <SegmentedTabs
            value={view}
            onChange={setView}
            options={[
              { value: 'manage', label: 'Manage Bookings' },
              { value: 'preview', label: 'Client Booking Page' },
            ]}
          />
        </>
      }
    >
      {/* KPI & Public Booking Gate Info */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Upcoming Sessions</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{stats.upcoming}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Completed Sessions</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {stats.completed}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Realized Consulting Fees</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(stats.totalRevenue)}</div>
        </Card>
        <Card className="p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Public Booking Route</span>
            <Badge tone="neutral">
              <ShieldCheck className="h-3 w-3 mr-1 inline" />
              Rate-Limited + CAPTCHA
            </Badge>
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs font-mono">
            <a
              href="/book/consultation"
              className="text-primary hover:underline inline-flex items-center gap-1"
            >
              /book/consultation <ExternalLink className="h-3 w-3" />
            </a>
            <span className="text-muted-foreground">·</span>
            <a
              href="/book/architecture-review"
              className="text-primary hover:underline inline-flex items-center gap-1"
            >
              /book/architecture-review <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </Card>
      </div>

      {view === 'preview' ? (
        <Card className="max-w-xl mx-auto p-6 space-y-5">
          <div className="border-b border-border pb-4">
            <div className="text-xs text-muted-foreground">personal.jyotirmoyb.com · Consulting Booking (IST)</div>
            <h2 className="text-lg font-bold text-foreground mt-1">Book a Session with Jyotirmoy</h2>
            <p className="text-xs text-muted-foreground mt-1">
              Select a service, date, and IST time slot below. Protected against double-booking in Postgres.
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
                  const preset = APPOINTMENT_SERVICES.find((s) => s.title === val);
                  const fee = preset ? preset.feeInr : val.includes('30-min') ? 2_000 : val.includes('Firewall') ? 7_500 : 4_500;
                  setForm({ ...form, service: val, feeInr: fee });
                }}
              >
                {APPOINTMENT_SERVICES.map((svc) => (
                  <option key={svc.slug} value={svc.title}>
                    {svc.title} — {formatINR(svc.feeInr)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="bk-date">Preferred Date</Label>
                <Input
                  id="bk-date"
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                  required
                />
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="bk-slot">Time Slot (IST)</Label>
                  {conflictCheck.conflict && <Badge tone="danger">Slot Taken</Badge>}
                </div>
                <Select
                  id="bk-slot"
                  value={form.timeSlot}
                  onChange={(e) => setForm({ ...form, timeSlot: e.target.value })}
                >
                  {APPOINTMENT_SLOTS.map((s) => (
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
                <Input
                  id="bk-cname"
                  value={form.clientName}
                  onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label htmlFor="bk-ccont">Email or WhatsApp Number</Label>
                <Input
                  id="bk-ccont"
                  value={form.clientContact}
                  onChange={(e) => setForm({ ...form, clientContact: e.target.value })}
                  placeholder="email or 9198..."
                  required
                />
              </div>
            </div>
            <Button type="submit" className="w-full" disabled={conflictCheck.conflict}>
              Confirm Booking ({formatINR(form.feeInr)})
            </Button>
          </form>
        </Card>
      ) : (
        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-foreground">Quick Add Appointment</h2>
              {conflictCheck.conflict && (
                <Badge tone="danger">
                  Overlaps with {conflictCheck.conflictingBooking?.clientName} ({form.timeSlot})
                </Badge>
              )}
            </div>
            <form onSubmit={handleBook} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <div>
                <Label htmlFor="m-cn">Client Name</Label>
                <Input
                  id="m-cn"
                  value={form.clientName}
                  onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label htmlFor="m-cc">Email / WhatsApp</Label>
                <Input
                  id="m-cc"
                  value={form.clientContact}
                  onChange={(e) => setForm({ ...form, clientContact: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label htmlFor="m-sv">Service</Label>
                <Input
                  id="m-sv"
                  value={form.service}
                  onChange={(e) => setForm({ ...form, service: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="m-dt">Date</Label>
                <Input
                  id="m-dt"
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="m-sl">Slot (IST)</Label>
                <Select
                  id="m-sl"
                  value={form.timeSlot}
                  onChange={(e) => setForm({ ...form, timeSlot: e.target.value })}
                >
                  {APPOINTMENT_SLOTS.map((s) => (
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
            <EmptyState
              title="No appointments booked"
              description="Switch to Client Booking Page or load a sample appointment."
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    setData(DEFAULT_BOOKINGS);
                    for (const item of DEFAULT_BOOKINGS) void syncBookingToPg(item);
                  }}
                >
                  Load Sample Appointment
                </Button>
              }
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 text-left font-medium">Client</th>
                      <th className="px-4 py-2.5 text-left font-medium">Service</th>
                      <th className="px-4 py-2.5 text-left font-medium">Date &amp; Time (IST)</th>
                      <th className="px-4 py-2.5 text-right font-medium">Fee (INR)</th>
                      <th className="px-4 py-2.5 text-left font-medium">Payment</th>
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
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          {formatINR(b.feeInr)}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateBooking(b.id, (curr) => ({
                                ...curr,
                                paymentStatus: curr.paymentStatus === 'paid' ? 'unpaid' : 'paid',
                              }))
                            }
                            className="cursor-pointer"
                            title="Toggle payment status"
                          >
                            <Badge tone={b.paymentStatus === 'paid' ? 'ok' : 'warn'}>
                              {b.paymentStatus === 'paid' ? 'Paid' : 'Unpaid'}
                            </Badge>
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <StatusText
                            tone={
                              b.status === 'Completed'
                                ? 'ok'
                                : b.status === 'Cancelled'
                                  ? 'danger'
                                  : 'warn'
                            }
                          >
                            {b.status}
                          </StatusText>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                          <Button variant="outline" size="sm" onClick={() => sendReminder(b)}>
                            <Bell className="h-3.5 w-3.5" />
                            Remind
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleDownloadIcs(b)}
                            title="Download .ics calendar invite"
                          >
                            <CalendarPlus className="h-3.5 w-3.5" />
                            .ics
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              handleUpdateBooking(b.id, (curr) => ({
                                ...curr,
                                status: 'Completed',
                                paymentStatus: 'paid',
                              }))
                            }
                            title="Mark completed"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </Button>
                          {b.status !== 'Cancelled' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                handleUpdateBooking(b.id, (curr) => ({
                                  ...curr,
                                  status: 'Cancelled',
                                }))
                              }
                              title="Cancel appointment (releases slot)"
                            >
                              <XCircle className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDeleteBooking(b)}
                            aria-label="Delete booking"
                          >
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
