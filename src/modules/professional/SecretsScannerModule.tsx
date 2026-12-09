import React, { useMemo, useRef, useState } from 'react';
import { FileUp, KeyRound } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Label, StatusText, Textarea } from '../../components/ui/primitives';
import { scanForSecrets } from '../../lib/engines/secretsScanner';

export const SecretsScannerModule: React.FC = () => {
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const findings = useMemo(() => scanForSecrets(content), [content]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileName(f.name);
    setContent(await f.text());
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <ModuleShell moduleId="secrets-scanner" exportData={{ fileName, findingCount: findings.length, findings }}>
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Zero-Upload In-Browser Credential Scanner</h2>
            <p className="text-xs text-muted-foreground">
              Combines vendor signatures (AWS, GCP, GitHub, PEM, Stripe, DB URLs, JWT) with Shannon entropy scoring locally.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" onChange={(e) => void handleFile(e)} className="hidden" />
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <FileUp className="h-3.5 w-3.5" />
              Scan Local File
            </Button>
            {content && (
              <Button variant="ghost" size="sm" onClick={() => { setContent(''); setFileName(''); }}>
                Clear
              </Button>
            )}
          </div>
        </div>

        <div>
          <Label htmlFor="sec-input">
            Paste code, `.env`, Terraform plan, or config {fileName ? `(Loaded: ${fileName})` : ''}
          </Label>
          <Textarea
            id="sec-input"
            rows={9}
            className="font-mono text-xs"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Paste text or upload a file to scan for leaked credentials..."
          />
        </div>
      </Card>

      {content.trim() === '' ? (
        <EmptyState
          title="Ready to scan locally"
          description="Paste source code, configuration files, or upload a file above. Nothing is transmitted over the network."
        />
      ) : findings.length === 0 ? (
        <Card className="p-6 text-center">
          <StatusText tone="ok">Clean — No known secret patterns or high-entropy credential assignments detected.</StatusText>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-red-600 dark:text-red-400" />
              <h2 className="text-sm font-semibold text-foreground">
                Detected Potential Secrets ({findings.length})
              </h2>
            </div>
            <span className="text-xs text-muted-foreground">Matched values are redacted for safety</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-4 py-2 text-left font-medium">Line</th>
                  <th className="px-4 py-2 text-left font-medium">Type</th>
                  <th className="px-4 py-2 text-left font-medium">Severity</th>
                  <th className="px-4 py-2 text-left font-medium">Redacted Preview</th>
                  <th className="px-4 py-2 text-right font-medium">Entropy</th>
                  <th className="px-4 py-2 text-left font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {findings.map((f, i) => (
                  <tr key={i} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-mono tabular-nums">L{f.line}</td>
                    <td className="px-4 py-2.5 font-medium text-foreground">{f.type}</td>
                    <td className="px-4 py-2.5">
                      <StatusText tone={f.severity === 'Critical' ? 'danger' : 'warn'}>{f.severity}</StatusText>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">{f.redactedMatch}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{f.entropy}</td>
                    <td className="px-4 py-2.5 text-muted-foreground max-w-xs">{f.recommendation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
