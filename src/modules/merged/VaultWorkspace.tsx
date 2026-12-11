import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Copy, KeyRound, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, Label } from '../../components/ui/primitives';
import { DocumentVaultModule } from '../personal/DocumentVaultModule';
import { NotesVaultModule } from '../notes-vault';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';

type VaultTab = 'documents' | 'notes' | 'numbers' | 'contacts' | 'password-gen';

function resolveVaultTab(search: string): VaultTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'notes') return 'notes';
  if (tab === 'numbers') return 'numbers';
  if (tab === 'contacts') return 'contacts';
  if (tab === 'password-gen') return 'password-gen';
  return 'documents';
}

function generateCryptoPassword(length: number, includeSymbols: boolean): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*()-_=+[]{}';
  const charset = upper + lower + digits + (includeSymbols ? symbols : '');
  const bytes = new Uint32Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => charset[n % charset.length]).join('');
}

const PasswordGeneratorPanel: React.FC = () => {
  const [length, setLength] = useState(20);
  const [symbols, setSymbols] = useState(true);
  const [generated, setGenerated] = useState(() => generateCryptoPassword(20, true));

  const regenerate = () => setGenerated(generateCryptoPassword(length, symbols));

  return (
    <Card className="p-5 max-w-xl space-y-4">
      <div className="flex items-center gap-2">
        <KeyRound className="h-5 w-5 text-primary" aria-hidden="true" />
        <h2 className="text-base font-semibold text-foreground">
          CSPRNG Password & Passphrase Generator
        </h2>
      </div>
      <p className="text-xs text-muted-foreground">
        Generated strictly in your browser using WebCrypto <code>crypto.getRandomValues</code>. Nothing is sent to the server unless you copy and save it into an AES-GCM encrypted Note.
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <div className="space-y-1">
          <Label htmlFor="pw-length">Length ({length})</Label>
          <Input
            id="pw-length"
            type="range"
            min={12}
            max={64}
            value={length}
            onChange={(e) => {
              const next = Number(e.target.value);
              setLength(next);
              setGenerated(generateCryptoPassword(next, symbols));
            }}
            className="w-48"
          />
        </div>
        <label className="flex items-center gap-2 text-xs font-medium text-foreground pt-4 cursor-pointer">
          <input
            type="checkbox"
            checked={symbols}
            onChange={(e) => {
              setSymbols(e.target.checked);
              setGenerated(generateCryptoPassword(length, e.target.checked));
            }}
          />
          Include symbols
        </label>
      </div>
      <div className="flex items-center gap-2">
        <Input
          readOnly
          value={generated}
          aria-label="Generated password"
          className="font-mono text-sm"
        />
        <Button type="button" variant="outline" size="sm" onClick={regenerate}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Generate</span>
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            void navigator.clipboard.writeText(generated);
            toast.success('Copied password to clipboard');
          }}
        >
          <Copy className="h-3.5 w-3.5" />
          <span>Copy</span>
        </Button>
      </div>
    </Card>
  );
};

export const VaultWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveVaultTab(location.search);

  return (
    <ModuleShell moduleId="vault">
      <EmbeddedModuleProvider>
        {activeTab === 'documents' && <DocumentVaultModule />}
        {activeTab === 'notes' && <NotesVaultModule />}
        {activeTab === 'numbers' && <NotesVaultModule />}
        {activeTab === 'contacts' && (
          <StructuredCollectionPanel
            apiSlug="vault-contacts"
            isSensitive
            itemLabel="Vault Contact"
            primaryField="name"
            subtitleField="relationship"
            fields={[
              { key: 'name', label: 'Full Name', kind: 'text', required: true },
              { key: 'relationship', label: 'Role / Relationship', kind: 'text', defaultValue: 'Emergency Contact' },
              { key: 'phone', label: 'Phone Number', kind: 'text', required: true },
              { key: 'email', label: 'Email', kind: 'text' },
              { key: 'emergency', label: 'Mark as Emergency / ICE Contact', kind: 'checkbox', defaultValue: true },
              { key: 'notes', label: 'Notes (policy contact, doctor room, etc.)', kind: 'textarea' },
            ]}
            metrics={[
              { label: 'Contacts', compute: (rows) => String(rows.length) },
              { label: 'Emergency ICE', compute: (rows) => String(rows.filter((r) => Boolean(r.emergency)).length) },
            ]}
          />
        )}
        {activeTab === 'password-gen' && <PasswordGeneratorPanel />}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default VaultWorkspace;
