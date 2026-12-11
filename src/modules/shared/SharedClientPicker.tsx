import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, RefreshCw } from 'lucide-react';
import { Select } from '../../components/ui/primitives';
import { apiFetch } from '../../lib/csrf-client';
import type { SharedClientRecord } from '../merged/sharedClientsEngine';

interface SharedClientPickerProps {
  roleFilter?: 'client' | 'supplier' | 'all';
  label?: string;
  selectedClientId?: string;
  onSelect: (client: SharedClientRecord) => void;
}

/**
 * Shared Clients & Suppliers directory selector backed by `/api/clients-projects`.
 * Used by GST Invoice, Appointment Booking, and Inventory Tracker so clients and
 * suppliers are entered once in the shared directory.
 */
export const SharedClientPicker: React.FC<SharedClientPickerProps> = ({
  roleFilter = 'all',
  label = 'Pick from Shared Clients Directory',
  selectedClientId = '',
  onSelect,
}) => {
  const [clients, setClients] = useState<SharedClientRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/clients-projects?pageSize=200');
      if (!res.ok) return;
      const j = await res.json();
      const rows: SharedClientRecord[] = Array.isArray(j.items)
        ? j.items
        : Array.isArray(j.data)
          ? j.data
          : [];
      const filtered = rows.filter((c) => {
        const role = (c.clientRole || 'client').toLowerCase();
        if (roleFilter === 'supplier') return role === 'supplier' || role === 'both';
        if (roleFilter === 'client') return role === 'client' || role === 'both';
        return true;
      });
      setClients(filtered);
    } catch {
      // Non-blocking selector
    } finally {
      setLoading(false);
    }
  }, [roleFilter]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  return (
    <div className="rounded-lg border border-primary/20 bg-primary/[0.03] px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
      <div className="flex items-center gap-1.5 font-medium text-foreground">
        <Building2 className="h-3.5 w-3.5 text-primary" />
        <span>{label}</span>
      </div>
      <Select
        aria-label={label}
        value={selectedClientId}
        onChange={(e) => {
          const picked = clients.find((c) => c.id === e.target.value);
          if (picked) onSelect(picked);
        }}
        className="max-w-xs h-8 text-xs"
      >
        <option value="">
          {loading ? 'Loading directory...' : `Select (${clients.length} available)`}
        </option>
        {clients.map((c) => (
          <option key={c.id} value={c.id}>
            {c.clientName}
            {c.gstin ? ` · ${c.gstin}` : c.email ? ` · ${c.email}` : c.phone ? ` · ${c.phone}` : ''}
          </option>
        ))}
      </Select>
      <button
        type="button"
        onClick={() => void loadClients()}
        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
        title="Refresh shared directory"
      >
        <RefreshCw className="h-3 w-3" />
        <span>Refresh</span>
      </button>
      <Link
        to="/professional/business/clients-projects"
        className="ml-auto text-primary font-medium hover:underline"
      >
        Manage Directory &amp; Merge Review →
      </Link>
    </div>
  );
};
