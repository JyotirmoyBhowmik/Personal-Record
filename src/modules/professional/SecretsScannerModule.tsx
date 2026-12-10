import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  Copy,
  Download,
  EyeOff,
  FileSpreadsheet,
  FileUp,
  KeyRound,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Label,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { parseCsv, toCsv } from '../../lib/csv';
import {
  generateGithubActionsWorkflow,
  generatePreCommitHookScript,
  scanForSecrets,
  type SecretFinding,
  type SecretSuppressionEntry,
} from '../../lib/engines/secretsScanner';
import { downloadTextFile } from '../../lib/utils';

const SUPPRESSION_STORAGE_KEY = 'pr_secrets_suppressions_v1';
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'pdf', 'zip', 'tar', 'gz', '7z',
  'woff', 'woff2', 'ttf', 'eot', 'mp3', 'mp4', 'mov', 'exe', 'dll', 'so', 'dylib', 'bin', 'class', 'jar',
]);
const MAX_SCAN_FILE_BYTES = 1024 * 1024; // 1 MB per text file

interface ScannedFile {
  name: string;
  content: string;
}

function loadSuppressions(): SecretSuppressionEntry[] {
  try {
    const raw = localStorage.getItem(SUPPRESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SecretSuppressionEntry[]) : [];
  } catch {
    return [];
  }
}

function isLikelyBinaryName(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return BINARY_EXTENSIONS.has(ext);
}

export const SecretsScannerModule: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'scan' | 'suppressions' | 'generators'>('scan');
  const [pastedText, setPastedText] = useState('');
  const [uploadedFiles, setUploadedFiles] = useState<ScannedFile[]>([]);
  const [scanSummaryNote, setScanSummaryNote] = useState('');
  const [suppressions, setSuppressions] = useState<SecretSuppressionEntry[]>(() => loadSuppressions());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [scanningZip, setScanningZip] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const csvImportRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SUPPRESSION_STORAGE_KEY, JSON.stringify(suppressions));
    } catch {
      // Ignore quota errors
    }
  }, [suppressions]);

  const suppressedSet = useMemo(
    () => new Set(suppressions.map((s) => s.fingerprint)),
    [suppressions],
  );

  const allSources = useMemo<ScannedFile[]>(() => {
    const list: ScannedFile[] = [];
    if (pastedText.trim()) {
      list.push({ name: 'pasted-text', content: pastedText });
    }
    return [...list, ...uploadedFiles];
  }, [pastedText, uploadedFiles]);

  const findings = useMemo<SecretFinding[]>(() => {
    const out: SecretFinding[] = [];
    for (const src of allSources) {
      out.push(...scanForSecrets(src.content, src.name, suppressedSet));
    }
    return out;
  }, [allSources, suppressedSet]);

  const handleLocalFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const loaded: ScannedFile[] = [];
    let skipped = 0;
    for (const f of files) {
      if (isLikelyBinaryName(f.name) || f.size > MAX_SCAN_FILE_BYTES) {
        skipped++;
        continue;
      }
      loaded.push({ name: f.name, content: await f.text() });
    }
    setUploadedFiles((prev) => [...prev, ...loaded]);
    setScanSummaryNote(
      `Loaded ${loaded.length} file(s) locally${skipped ? ` (skipped ${skipped} binary/oversized file(s))` : ''}.`,
    );
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanningZip(true);
    try {
      const zip = await JSZip.loadAsync(file);
      const extracted: ScannedFile[] = [];
      let skipped = 0;

      const entries = Object.values(zip.files);
      for (const entry of entries) {
        if (entry.dir) continue;
        if (
          entry.name.includes('node_modules/') ||
          entry.name.startsWith('.git/') ||
          isLikelyBinaryName(entry.name)
        ) {
          skipped++;
          continue;
        }
        const text = await entry.async('string');
        if (text.length > MAX_SCAN_FILE_BYTES || text.includes('\u0000')) {
          skipped++;
          continue;
        }
        extracted.push({ name: `${file.name}/${entry.name}`, content: text });
      }
      setUploadedFiles((prev) => [...prev, ...extracted]);
      setScanSummaryNote(
        `Scanned ${extracted.length} text file(s) from ${file.name} in-browser${skipped ? ` (${skipped} skipped)` : ''}.`,
      );
      toast.success(`Extracted & scanned ${extracted.length} file(s) locally.`);
    } catch {
      toast.error('Could not open .zip archive locally.');
    } finally {
      setScanningZip(false);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const suppressFinding = (f: SecretFinding) => {
    if (suppressedSet.has(f.fingerprint)) return;
    const entry: SecretSuppressionEntry = {
      fingerprint: f.fingerprint,
      type: f.type,
      note: `${f.file}:L${f.line} (masked ${f.redactedMatch})`,
      addedAt: new Date().toISOString(),
    };
    setSuppressions((prev) => [entry, ...prev]);
    toast.success('Suppressed by hash only (raw secret is never saved).');
  };

  const removeSuppression = (fp: string) => {
    setSuppressions((prev) => prev.filter((s) => s.fingerprint !== fp));
  };

  const handleExportFindingsCsv = () => {
    const rows = findings.map((f) => ({
      file: f.file,
      line: f.line,
      type: f.type,
      severity: f.severity,
      redactedMatch: f.redactedMatch,
      fingerprint: f.fingerprint,
      entropy: f.entropy,
      recommendation: f.recommendation,
    }));
    downloadTextFile('secrets-scan-masked.csv', toCsv(rows), 'text/csv;charset=utf-8');
    toast.success(`Exported ${rows.length} masked finding(s) to CSV.`);
  };

  const handleExportSuppressionsCsv = () => {
    downloadTextFile(
      'secrets-suppressions-hashes.csv',
      toCsv(suppressions.map((s) => ({ ...s }))),
      'text/csv;charset=utf-8',
    );
    toast.success('Exported hash-only suppression list.');
  };

  const handleImportSuppressionsCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseCsv(String(reader.result || ''));
        const next: SecretSuppressionEntry[] = parsed
          .filter((r) => r.fingerprint)
          .map((r) => ({
            fingerprint: r.fingerprint,
            type: r.type || 'Suppressed Finding',
            note: r.note || '',
            addedAt: r.addedAt || new Date().toISOString(),
          }));
        setSuppressions((prev) => {
          const existing = new Set(prev.map((x) => x.fingerprint));
          return [...next.filter((x) => !existing.has(x.fingerprint)), ...prev];
        });
        toast.success(`Imported ${next.length} hash suppression(s).`);
      } catch {
        toast.error('Invalid suppression CSV.');
      }
      if (csvImportRef.current) csvImportRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const preCommitScript = useMemo(() => generatePreCommitHookScript(), []);
  const ghActionsYaml = useMemo(() => generateGithubActionsWorkflow(), []);

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      toast.success(`Copied ${label}.`);
    } catch {
      toast.error('Clipboard copy unavailable.');
    }
  };

  const criticalCount = findings.filter((f) => f.severity === 'Critical').length;
  const highCount = findings.filter((f) => f.severity === 'High').length;

  return (
    <ModuleShell
      moduleId="secrets-scanner"
      exportData={{
        scannedFiles: allSources.map((s) => s.name),
        findingCount: findings.length,
        findings,
        suppressions,
      }}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'suppressions' in inc && Array.isArray((inc as { suppressions: unknown }).suppressions)) {
          setSuppressions((inc as { suppressions: SecretSuppressionEntry[] }).suppressions);
          toast.success('Imported hash-only suppression list.');
        }
      }}
      actions={
        <>
          <input
            ref={csvImportRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportSuppressionsCsv}
          />
          <Button variant="outline" size="sm" onClick={() => csvImportRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import Suppressions CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportFindingsCsv}
            disabled={!findings.length}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export Masked CSV
          </Button>
        </>
      }
    >
      {/* Privacy Guarantee Banner + Tab Switcher */}
      <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs">
          <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-foreground">
              100% Client-Side Scanner — Zero Server Uploads
            </div>
            <p className="text-muted-foreground">
              Pasted text, local files, and `.zip` archives never leave your browser. Suppression lists save only one-way hashes in local storage.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 shrink-0">
          <Button
            size="sm"
            variant={activeTab === 'scan' ? 'default' : 'outline'}
            onClick={() => setActiveTab('scan')}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Scanner ({findings.length})
          </Button>
          <Button
            size="sm"
            variant={activeTab === 'suppressions' ? 'default' : 'outline'}
            onClick={() => setActiveTab('suppressions')}
          >
            <EyeOff className="h-3.5 w-3.5" />
            Suppressions ({suppressions.length})
          </Button>
          <Button
            size="sm"
            variant={activeTab === 'generators' ? 'default' : 'outline'}
            onClick={() => setActiveTab('generators')}
          >
            <Terminal className="h-3.5 w-3.5" />
            Hooks &amp; CI
          </Button>
        </div>
      </Card>

      {activeTab === 'scan' && (
        <>
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Scan Text, Files, or `.zip` Archive Locally
                </h2>
                <p className="text-xs text-muted-foreground">
                  Detects AWS, GCP, Azure, GitHub, Slack, Stripe, JWT, PEM private keys, DB URLs with credentials, and high-entropy assignments.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  onChange={(e) => void handleLocalFiles(e)}
                  className="hidden"
                />
                <input
                  ref={zipInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  onChange={(e) => void handleZipUpload(e)}
                  className="hidden"
                />
                <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <FileUp className="h-3.5 w-3.5" />
                  Add Local Files
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={scanningZip}
                  onClick={() => zipInputRef.current?.click()}
                >
                  <Archive className="h-3.5 w-3.5" />
                  {scanningZip ? 'Extracting...' : 'Scan .zip Archive'}
                </Button>
                {(pastedText || uploadedFiles.length > 0) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setPastedText('');
                      setUploadedFiles([]);
                      setScanSummaryNote('');
                    }}
                  >
                    Clear All
                  </Button>
                )}
              </div>
            </div>

            {scanSummaryNote && (
              <div className="text-xs text-muted-foreground font-mono">{scanSummaryNote}</div>
            )}

            {uploadedFiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {uploadedFiles.slice(0, 12).map((f) => (
                  <Badge key={f.name} tone="neutral">
                    {f.name}
                  </Badge>
                ))}
                {uploadedFiles.length > 12 && (
                  <Badge tone="neutral">+{uploadedFiles.length - 12} more files</Badge>
                )}
              </div>
            )}

            <div>
              <Label htmlFor="sec-input">
                Paste code, `.env`, git diff, CI log, or config snippet
              </Label>
              <Textarea
                id="sec-input"
                rows={8}
                className="font-mono text-xs"
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste text here or upload files / .zip archive above..."
              />
            </div>
          </Card>

          {allSources.length === 0 ? (
            <EmptyState
              title="Ready to scan locally"
              description="Paste code or load local files / .zip archives above. All matching runs strictly inside your browser."
            />
          ) : findings.length === 0 ? (
            <Card className="p-6 text-center">
              <StatusText tone="ok">
                Clean — No unsuppressed secret patterns or high-entropy credential assignments detected across {allSources.length} source(s).
              </StatusText>
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <div className="border-b border-border px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-red-600 dark:text-red-400" />
                  <h2 className="text-sm font-semibold text-foreground">
                    Potential Secrets Detected ({findings.length})
                  </h2>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {criticalCount > 0 && <Badge tone="danger">{criticalCount} Critical</Badge>}
                  {highCount > 0 && <Badge tone="warn">{highCount} High</Badge>}
                  <span className="text-muted-foreground">Values masked for safety</span>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                      <th className="px-4 py-2 text-left font-medium">Location</th>
                      <th className="px-4 py-2 text-left font-medium">Type</th>
                      <th className="px-4 py-2 text-left font-medium">Severity</th>
                      <th className="px-4 py-2 text-left font-medium">Masked Preview</th>
                      <th className="px-4 py-2 text-right font-medium">Entropy</th>
                      <th className="px-4 py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {findings.map((f) => {
                      const isExpanded = expandedId === f.id;
                      return (
                        <React.Fragment key={f.id}>
                          <tr className="hover:bg-muted/30">
                            <td className="px-4 py-2.5 font-mono text-[11px] max-w-[180px] truncate">
                              {f.file}:L{f.line}
                            </td>
                            <td className="px-4 py-2.5 font-medium text-foreground">{f.type}</td>
                            <td className="px-4 py-2.5">
                              <StatusText tone={f.severity === 'Critical' ? 'danger' : 'warn'}>
                                {f.severity}
                              </StatusText>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-muted-foreground">
                              {f.redactedMatch}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                              {f.entropy}
                            </td>
                            <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setExpandedId(isExpanded ? null : f.id)}
                              >
                                {isExpanded ? 'Hide Steps' : 'Remediate'}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => suppressFinding(f)}
                              >
                                <EyeOff className="h-3 w-3" />
                                Suppress
                              </Button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-muted/20">
                              <td colSpan={6} className="px-4 py-3 space-y-2">
                                <div className="text-foreground font-medium">{f.recommendation}</div>
                                <ol className="list-decimal pl-5 space-y-1 text-muted-foreground">
                                  {f.remediationSteps.map((step, idx) => (
                                    <li key={idx}>{step}</li>
                                  ))}
                                </ol>
                                <div className="font-mono text-[11px] text-muted-foreground">
                                  Fingerprint hash: {f.fingerprint}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      {activeTab === 'suppressions' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Hash-Only Suppression List ({suppressions.length})
              </h2>
              <p className="text-xs text-muted-foreground">
                Only non-reversible hashes are stored locally in your browser so false positives stay hidden without ever saving raw secrets.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!suppressions.length}
              onClick={handleExportSuppressionsCsv}
            >
              <Download className="h-3.5 w-3.5" />
              Export Hashes CSV
            </Button>
          </div>

          {suppressions.length === 0 ? (
            <EmptyState
              title="No suppressed hashes"
              description="Click 'Suppress' on any false positive in the Scanner tab to record its hash here."
            />
          ) : (
            <div className="divide-y divide-border text-xs">
              {suppressions.map((s) => (
                <div
                  key={s.fingerprint}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium text-foreground">{s.type}</div>
                    <div className="font-mono text-[11px] text-muted-foreground truncate">
                      Hash: {s.fingerprint} · {s.note}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeSuppression(s.fingerprint)}
                    className="text-muted-foreground hover:text-destructive p-1 cursor-pointer"
                    aria-label="Remove suppression"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {activeTab === 'generators' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Git Pre-Commit Hook</h2>
                <p className="text-xs text-muted-foreground">
                  Save to <code>.git/hooks/pre-commit</code> and run <code>chmod +x</code>.
                </p>
              </div>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText(preCommitScript, 'pre-commit hook')}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadTextFile('pre-commit', preCommitScript, 'text/x-shellscript')}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </Button>
              </div>
            </div>
            <Textarea
              readOnly
              rows={15}
              className="font-mono text-[11px] bg-muted/30"
              value={preCommitScript}
            />
          </Card>

          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">GitHub Actions Secret Guard</h2>
                <p className="text-xs text-muted-foreground">
                  Save to <code>.github/workflows/secrets-scan.yml</code> for CI enforcement.
                </p>
              </div>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText(ghActionsYaml, 'GitHub Actions workflow')}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadTextFile('secrets-scan.yml', ghActionsYaml, 'text/yaml')}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </Button>
              </div>
            </div>
            <Textarea
              readOnly
              rows={15}
              className="font-mono text-[11px] bg-muted/30"
              value={ghActionsYaml}
            />
          </Card>
        </div>
      )}
    </ModuleShell>
  );
};
