import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { Button, Input, Select } from '../ui/primitives';
import {
  DEFAULT_RELOCATION_REFERENCE_TABLES,
  REFERENCE_STALE_DAYS,
  auditRelocationReferenceTables,
  isReferenceRowStale,
  validateOfficialGovernmentUrl,
  type ReferenceVerificationStatus,
  type RelocationReferenceTables,
} from '../../lib/relocation-reference-data';

interface RelocationReferenceDataEditorProps {
  tables: RelocationReferenceTables;
  onChange: (next: RelocationReferenceTables) => void;
}

type TableKey = keyof RelocationReferenceTables;

const TABLE_TABS: Array<{ key: TableKey; label: string }> = [
  { key: 'statutoryClocks', label: 'Statutory Clocks' },
  { key: 'gratuityRules', label: 'Gratuity & Cap' },
  { key: 'hraCities', label: 'HRA Cities (50%/40%)' },
  { key: 'stateData', label: 'State Rules' },
  { key: 'taxFormsByYear', label: 'Tax Forms by Year' },
  { key: 'pfUanSteps', label: 'PF & UAN Steps' },
  { key: 'aadhaarKycSteps', label: 'Aadhaar & KYC Steps' },
];

export const RelocationReferenceDataEditor: React.FC<RelocationReferenceDataEditorProps> = ({
  tables,
  onChange,
}) => {
  const [subTab, setSubTab] = useState<TableKey>('statutoryClocks');
  const todayIso = new Date().toISOString().slice(0, 10);

  const safeTables: RelocationReferenceTables = useMemo(
    () => ({
      ...DEFAULT_RELOCATION_REFERENCE_TABLES,
      ...tables,
    }),
    [tables],
  );

  const audit = useMemo(
    () => auditRelocationReferenceTables(safeTables, todayIso),
    [safeTables, todayIso],
  );

  const updateRow = <K extends TableKey>(
    key: K,
    index: number,
    patch: Partial<RelocationReferenceTables[K][number]>,
  ) => {
    const nextArr = [...safeTables[key]];
    nextArr[index] = { ...nextArr[index], ...patch } as RelocationReferenceTables[K][number];
    onChange({ ...safeTables, [key]: nextArr });
  };

  const removeRow = <K extends TableKey>(key: K, index: number) => {
    const nextArr = safeTables[key].filter((_, idx) => idx !== index);
    onChange({ ...safeTables, [key]: nextArr });
  };

  const addRow = (key: TableKey) => {
    const id = `${key}-${Date.now()}`;
    const base = {
      id,
      source_url: '',
      last_verified: todayIso,
      status: 'unverified' as ReferenceVerificationStatus,
      notes: '',
    };
    if (key === 'statutoryClocks') {
      onChange({
        ...safeTables,
        statutoryClocks: [
          ...safeTables.statutoryClocks,
          { ...base, ruleName: 'New Statutory Rule', statute: '', timelineValue: '', companyPolicyContrast: '' },
        ],
      });
    } else if (key === 'gratuityRules') {
      onChange({
        ...safeTables,
        gratuityRules: [
          ...safeTables.gratuityRules,
          { ...base, parameter: 'New Parameter', ruleValue: '', citation: '' },
        ],
      });
    } else if (key === 'hraCities') {
      onChange({
        ...safeTables,
        hraCities: [
          ...safeTables.hraCities,
          { ...base, city: 'New City', state: '', ratePct: 40, effectiveFrom: '2026-04-01', aliases: '' },
        ],
      });
    } else if (key === 'stateData') {
      onChange({
        ...safeTables,
        stateData: [
          ...safeTables.stateData,
          {
            ...base,
            state: 'New State',
            professionalTax: '',
            stampDutyRegistration: '',
            tenancyNotes: '',
            policeRegistration: '',
            vehicleReregistrationTimeline: '',
          },
        ],
      });
    } else if (key === 'taxFormsByYear') {
      onChange({
        ...safeTables,
        taxFormsByYear: [
          ...safeTables.taxFormsByYear,
          { ...base, taxYear: 'FY 2026-27', actFramework: '', formPurpose: '', formName: '' },
        ],
      });
    } else if (key === 'pfUanSteps') {
      onChange({
        ...safeTables,
        pfUanSteps: [
          ...safeTables.pfUanSteps,
          {
            ...base,
            stepOrder: safeTables.pfUanSteps.length + 1,
            stepTitle: 'New EPF Step',
            portalAction: '',
            pitfallToAvoid: '',
          },
        ],
      });
    } else if (key === 'aadhaarKycSteps') {
      onChange({
        ...safeTables,
        aadhaarKycSteps: [
          ...safeTables.aadhaarKycSteps,
          {
            ...base,
            stepOrder: safeTables.aadhaarKycSteps.length + 1,
            entity: 'New KYC Entity',
            proofRequired: '',
            updateChannel: '',
            expectedTimeline: '',
          },
        ],
      });
    }
  };

  const renderMetaCells = (
    tableKey: TableKey,
    idx: number,
    row: { source_url: string; last_verified: string; status: ReferenceVerificationStatus },
  ) => {
    const stale = isReferenceRowStale(row.last_verified, todayIso, REFERENCE_STALE_DAYS);
    const urlCheck = validateOfficialGovernmentUrl(row.source_url);
    return (
      <>
        <td className="py-2 px-2 align-top min-w-[210px]">
          <div className="space-y-1">
            <Input
              value={row.source_url}
              onChange={(e) => updateRow(tableKey, idx, { source_url: e.target.value } as never)}
              placeholder="https://...gov.in/ or blank"
              aria-label="Official government source URL"
              className={`h-8 text-xs font-mono ${!urlCheck.ok ? 'border-red-500' : ''}`}
            />
            {!urlCheck.ok && (
              <p className="text-[11px] text-red-600 dark:text-red-400">{urlCheck.reason}</p>
            )}
            {urlCheck.ok && row.source_url && (
              <a
                href={row.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
              >
                <ExternalLink className="h-3 w-3" />
                <span>Verify portal</span>
              </a>
            )}
          </div>
        </td>
        <td className="py-2 px-2 align-top min-w-[140px]">
          <Input
            type="date"
            value={row.last_verified}
            onChange={(e) => updateRow(tableKey, idx, { last_verified: e.target.value } as never)}
            aria-label="Last verified date"
            className="h-8 text-xs font-mono"
          />
          {stale.stale && (
            <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              <Clock className="h-3 w-3 shrink-0" />
              <span>
                Stale ({stale.ageDays !== null ? `${stale.ageDays}d old` : 'unset'} &gt; {REFERENCE_STALE_DAYS}d)
              </span>
            </div>
          )}
        </td>
        <td className="py-2 px-2 align-top min-w-[125px]">
          <Select
            value={row.status}
            onChange={(e) =>
              updateRow(tableKey, idx, {
                status: e.target.value as ReferenceVerificationStatus,
              } as never)
            }
            aria-label="Verification status"
            className="h-8 text-xs"
          >
            <option value="verified">Verified</option>
            <option value="unverified">Unverified</option>
          </Select>
        </td>
        <td className="py-2 pl-2 align-top text-right">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => removeRow(tableKey, idx)}
            aria-label="Remove row"
          >
            <Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
          </Button>
        </td>
      </>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            Relocation Reference Tables (India Statutory, Tax, State, EPF &amp; KYC)
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Only official Indian government or statutory regulator domains (<code>.gov.in</code>, <code>.nic.in</code>, RBI, IRDAI, PFRDA, SEBI) are accepted for <code>source_url</code>. Leave blank when unverified. Rows older than {REFERENCE_STALE_DAYS} days show a stale warning.
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => addRow(subTab)}>
          <Plus className="h-3.5 w-3.5" />
          <span>Add Row</span>
        </Button>
      </div>

      {/* Audit summary strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="rounded-lg border border-border p-2.5">
          <div className="text-muted-foreground">Total Rules / Rows</div>
          <div className="text-base font-bold text-foreground tabular-nums mt-0.5">{audit.totalRows}</div>
        </div>
        <div className="rounded-lg border border-border p-2.5">
          <div className="text-muted-foreground flex items-center gap-1">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Verified</span>
          </div>
          <div className="text-base font-bold text-foreground tabular-nums mt-0.5">{audit.verifiedRows}</div>
        </div>
        <div className="rounded-lg border border-border p-2.5">
          <div className="text-muted-foreground flex items-center gap-1">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span>Unverified</span>
          </div>
          <div className="text-base font-bold text-foreground tabular-nums mt-0.5">{audit.unverifiedRows}</div>
        </div>
        <div className="rounded-lg border border-border p-2.5">
          <div className="text-muted-foreground flex items-center gap-1">
            <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span>Stale (&gt;90 days)</span>
          </div>
          <div className="text-base font-bold text-amber-700 dark:text-amber-300 tabular-nums mt-0.5">
            {audit.staleRows}
          </div>
        </div>
      </div>

      {audit.staleRows > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <strong>{audit.staleRows} reference row(s) are older than 90 days</strong> and need re-verification against official government portals before marking Verified.
          </div>
        </div>
      )}

      {/* Sub-table switcher */}
      <div className="flex flex-wrap gap-1.5 border-b border-border pb-3">
        {TABLE_TABS.map((t) => {
          const count = safeTables[t.key].length;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubTab(t.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                subTab === t.key
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Table Views */}
      <div className="overflow-x-auto">
        {subTab === 'statutoryClocks' && (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="py-2 pr-2">Rule &amp; Statute</th>
                <th className="py-2 px-2">Statutory Timeline</th>
                <th className="py-2 px-2">Company Policy Note</th>
                <th className="py-2 px-2">Official URL</th>
                <th className="py-2 px-2">Last Verified</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 pl-2 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {safeTables.statutoryClocks.map((row, idx) => (
                <tr key={row.id}>
                  <td className="py-2 pr-2 align-top min-w-[180px] space-y-1">
                    <Input
                      value={row.ruleName}
                      onChange={(e) => updateRow('statutoryClocks', idx, { ruleName: e.target.value })}
                      className="h-8 text-xs font-medium"
                    />
                    <Input
                      value={row.statute}
                      onChange={(e) => updateRow('statutoryClocks', idx, { statute: e.target.value })}
                      className="h-7 text-[11px]"
                      placeholder="Citation"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[170px]">
                    <Input
                      value={row.timelineValue}
                      onChange={(e) => updateRow('statutoryClocks', idx, { timelineValue: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[200px]">
                    <Input
                      value={row.companyPolicyContrast}
                      onChange={(e) =>
                        updateRow('statutoryClocks', idx, { companyPolicyContrast: e.target.value })
                      }
                      className="h-8 text-xs"
                    />
                  </td>
                  {renderMetaCells('statutoryClocks', idx, row)}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {subTab === 'gratuityRules' && (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="py-2 pr-2">Parameter</th>
                <th className="py-2 px-2">Rule / Formula / Cap</th>
                <th className="py-2 px-2">Citation</th>
                <th className="py-2 px-2">Official URL</th>
                <th className="py-2 px-2">Last Verified</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 pl-2 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {safeTables.gratuityRules.map((row, idx) => (
                <tr key={row.id}>
                  <td className="py-2 pr-2 align-top min-w-[160px]">
                    <Input
                      value={row.parameter}
                      onChange={(e) => updateRow('gratuityRules', idx, { parameter: e.target.value })}
                      className="h-8 text-xs font-medium"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[220px]">
                    <Input
                      value={row.ruleValue}
                      onChange={(e) => updateRow('gratuityRules', idx, { ruleValue: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[180px]">
                    <Input
                      value={row.citation}
                      onChange={(e) => updateRow('gratuityRules', idx, { citation: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </td>
                  {renderMetaCells('gratuityRules', idx, row)}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {subTab === 'hraCities' && (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="py-2 pr-2">City</th>
                <th className="py-2 px-2">State</th>
                <th className="py-2 px-2">Rate %</th>
                <th className="py-2 px-2">Effective</th>
                <th className="py-2 px-2">Official URL</th>
                <th className="py-2 px-2">Last Verified</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 pl-2 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {safeTables.hraCities.map((row, idx) => (
                <tr key={row.id}>
                  <td className="py-2 pr-2 align-top min-w-[140px]">
                    <Input
                      value={row.city}
                      onChange={(e) => updateRow('hraCities', idx, { city: e.target.value })}
                      className="h-8 text-xs font-medium"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[120px]">
                    <Input
                      value={row.state}
                      onChange={(e) => updateRow('hraCities', idx, { state: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </td>
                  <td className="py-2 px-2 align-top w-24">
                    <Select
                      value={String(row.ratePct)}
                      onChange={(e) =>
                        updateRow('hraCities', idx, { ratePct: Number(e.target.value) === 50 ? 50 : 40 })
                      }
                      className="h-8 text-xs font-mono"
                    >
                      <option value="50">50%</option>
                      <option value="40">40%</option>
                    </Select>
                  </td>
                  <td className="py-2 px-2 align-top w-32">
                    <Input
                      type="date"
                      value={row.effectiveFrom}
                      onChange={(e) => updateRow('hraCities', idx, { effectiveFrom: e.target.value })}
                      className="h-8 text-xs font-mono"
                    />
                  </td>
                  {renderMetaCells('hraCities', idx, row)}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {subTab === 'stateData' && (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="py-2 pr-2">State</th>
                <th className="py-2 px-2">PT &amp; Stamp Duty</th>
                <th className="py-2 px-2">Tenancy, Police &amp; RTO Timeline</th>
                <th className="py-2 px-2">Official URL</th>
                <th className="py-2 px-2">Last Verified</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 pl-2 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {safeTables.stateData.map((row, idx) => (
                <tr key={row.id}>
                  <td className="py-2 pr-2 align-top min-w-[120px]">
                    <Input
                      value={row.state}
                      onChange={(e) => updateRow('stateData', idx, { state: e.target.value })}
                      className="h-8 text-xs font-medium"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[200px] space-y-1">
                    <Input
                      value={row.professionalTax}
                      onChange={(e) => updateRow('stateData', idx, { professionalTax: e.target.value })}
                      placeholder="Professional Tax"
                      className="h-7 text-[11px]"
                    />
                    <Input
                      value={row.stampDutyRegistration}
                      onChange={(e) =>
                        updateRow('stateData', idx, { stampDutyRegistration: e.target.value })
                      }
                      placeholder="Stamp duty & registration"
                      className="h-7 text-[11px]"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[220px] space-y-1">
                    <Input
                      value={row.tenancyNotes}
                      onChange={(e) => updateRow('stateData', idx, { tenancyNotes: e.target.value })}
                      placeholder="Tenancy notes"
                      className="h-7 text-[11px]"
                    />
                    <Input
                      value={row.policeRegistration}
                      onChange={(e) => updateRow('stateData', idx, { policeRegistration: e.target.value })}
                      placeholder="Police registration"
                      className="h-7 text-[11px]"
                    />
                    <Input
                      value={row.vehicleReregistrationTimeline}
                      onChange={(e) =>
                        updateRow('stateData', idx, { vehicleReregistrationTimeline: e.target.value })
                      }
                      placeholder="Vehicle RTO timeline"
                      className="h-7 text-[11px]"
                    />
                  </td>
                  {renderMetaCells('stateData', idx, row)}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {subTab === 'taxFormsByYear' && (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="py-2 pr-2">Tax Year &amp; Act</th>
                <th className="py-2 px-2">Purpose</th>
                <th className="py-2 px-2">Form Name</th>
                <th className="py-2 px-2">Official URL</th>
                <th className="py-2 px-2">Last Verified</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 pl-2 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {safeTables.taxFormsByYear.map((row, idx) => (
                <tr key={row.id}>
                  <td className="py-2 pr-2 align-top min-w-[160px] space-y-1">
                    <Input
                      value={row.taxYear}
                      onChange={(e) => updateRow('taxFormsByYear', idx, { taxYear: e.target.value })}
                      className="h-8 text-xs font-medium"
                    />
                    <Input
                      value={row.actFramework}
                      onChange={(e) => updateRow('taxFormsByYear', idx, { actFramework: e.target.value })}
                      className="h-7 text-[11px]"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[170px]">
                    <Input
                      value={row.formPurpose}
                      onChange={(e) => updateRow('taxFormsByYear', idx, { formPurpose: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[190px]">
                    <Input
                      value={row.formName}
                      onChange={(e) => updateRow('taxFormsByYear', idx, { formName: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </td>
                  {renderMetaCells('taxFormsByYear', idx, row)}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {subTab === 'pfUanSteps' && (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="py-2 pr-2"># &amp; Step</th>
                <th className="py-2 px-2">Portal Action &amp; Pitfall</th>
                <th className="py-2 px-2">Official URL</th>
                <th className="py-2 px-2">Last Verified</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 pl-2 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {safeTables.pfUanSteps.map((row, idx) => (
                <tr key={row.id}>
                  <td className="py-2 pr-2 align-top min-w-[180px]">
                    <Input
                      value={row.stepTitle}
                      onChange={(e) => updateRow('pfUanSteps', idx, { stepTitle: e.target.value })}
                      className="h-8 text-xs font-medium"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[230px] space-y-1">
                    <Input
                      value={row.portalAction}
                      onChange={(e) => updateRow('pfUanSteps', idx, { portalAction: e.target.value })}
                      placeholder="Portal action"
                      className="h-7 text-[11px]"
                    />
                    <Input
                      value={row.pitfallToAvoid}
                      onChange={(e) => updateRow('pfUanSteps', idx, { pitfallToAvoid: e.target.value })}
                      placeholder="Pitfall to avoid"
                      className="h-7 text-[11px]"
                    />
                  </td>
                  {renderMetaCells('pfUanSteps', idx, row)}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {subTab === 'aadhaarKycSteps' && (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="py-2 pr-2">Entity</th>
                <th className="py-2 px-2">Proof, Channel &amp; Time</th>
                <th className="py-2 px-2">Official URL</th>
                <th className="py-2 px-2">Last Verified</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 pl-2 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {safeTables.aadhaarKycSteps.map((row, idx) => (
                <tr key={row.id}>
                  <td className="py-2 pr-2 align-top min-w-[160px]">
                    <Input
                      value={row.entity}
                      onChange={(e) => updateRow('aadhaarKycSteps', idx, { entity: e.target.value })}
                      className="h-8 text-xs font-medium"
                    />
                  </td>
                  <td className="py-2 px-2 align-top min-w-[230px] space-y-1">
                    <Input
                      value={row.proofRequired}
                      onChange={(e) => updateRow('aadhaarKycSteps', idx, { proofRequired: e.target.value })}
                      placeholder="Proof needed"
                      className="h-7 text-[11px]"
                    />
                    <Input
                      value={row.updateChannel}
                      onChange={(e) => updateRow('aadhaarKycSteps', idx, { updateChannel: e.target.value })}
                      placeholder="Update channel"
                      className="h-7 text-[11px]"
                    />
                    <Input
                      value={row.expectedTimeline}
                      onChange={(e) => updateRow('aadhaarKycSteps', idx, { expectedTimeline: e.target.value })}
                      placeholder="Timeline"
                      className="h-7 text-[11px]"
                    />
                  </td>
                  {renderMetaCells('aadhaarKycSteps', idx, row)}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
