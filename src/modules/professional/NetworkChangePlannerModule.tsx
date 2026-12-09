import React, { useState } from 'react';
import { Download, Plus, Printer, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { downloadTextFile, generateId } from '../../lib/utils';

interface CheckStep {
  id: string;
  phase: 'Pre-Check' | 'Execution' | 'Rollback' | 'Post-Validation';
  description: string;
  command: string;
  done: boolean;
}

interface ChangePlan {
  ticketId: string;
  title: string;
  changeWindow: string;
  owner: string;
  riskLevel: 'Low' | 'Medium' | 'High';
  scope: string;
  rollbackTrigger: string;
  steps: CheckStep[];
}

const DEFAULT_PLAN: ChangePlan = {
  ticketId: 'CHG0048219',
  title: 'Core Firewall HA Failover & PAN-OS 11.1 Upgrade',
  changeWindow: '2026-12-13 01:00–04:00 IST',
  owner: 'Jyotirmoy Bhowmik',
  riskLevel: 'High',
  scope: 'DC-BLR-FW01 / DC-BLR-FW02 (Active/Passive HA pair) and upstream BGP peers',
  rollbackTrigger: 'Packet loss > 2% for 5 minutes or BGP session fails to reach Established within 10 minutes post-failover.',
  steps: [
    { id: 'st1', phase: 'Pre-Check', description: 'Export full device state & running config backup', command: 'save config to pre-chg-48219.xml', done: true },
    { id: 'st2', phase: 'Pre-Check', description: 'Capture BGP summary, ARP table, and active session count', command: 'show routing protocol bgp summary; show session info', done: false },
    { id: 'st3', phase: 'Execution', description: 'Upgrade passive peer FW02 and verify HA sync', command: 'request system software install version 11.1.4', done: false },
    { id: 'st4', phase: 'Execution', description: 'Suspend active FW01 to trigger graceful HA failover', command: 'request high-availability state suspend', done: false },
    { id: 'st5', phase: 'Rollback', description: 'Restore FW01 as active and boot previous software partition', command: 'request high-availability state functional', done: false },
    { id: 'st6', phase: 'Post-Validation', description: 'Verify zero dropped critical flows & synthetic HTTPS probes green', command: 'show high-availability state; test security-policy-match', done: false },
  ],
};

const PHASES: CheckStep['phase'][] = ['Pre-Check', 'Execution', 'Rollback', 'Post-Validation'];

export const NetworkChangePlannerModule: React.FC = () => {
  const { data: plan, setData, replace } = useModuleState<ChangePlan>('network-change-planner', DEFAULT_PLAN);
  const [stepPhase, setStepPhase] = useState<CheckStep['phase']>('Pre-Check');
  const [stepDesc, setStepDesc] = useState('');
  const [stepCmd, setStepCmd] = useState('');

  const addStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stepDesc.trim()) return;
    setData((prev) => ({
      ...prev,
      steps: [...prev.steps, { id: generateId(), phase: stepPhase, description: stepDesc.trim(), command: stepCmd.trim(), done: false }],
    }));
    setStepDesc('');
    setStepCmd('');
  };

  const exportMarkdown = () => {
    const lines = [
      `# Network Change Plan — ${plan.ticketId}`,
      '',
      `**Title:** ${plan.title}  `,
      `**Change Window:** ${plan.changeWindow}  `,
      `**Owner:** ${plan.owner}  `,
      `**Risk Level:** ${plan.riskLevel}  `,
      `**Scope:** ${plan.scope}`,
      '',
      `## Rollback Trigger`,
      plan.rollbackTrigger,
      '',
    ];
    for (const phase of PHASES) {
      lines.push(`## ${phase}`);
      for (const s of plan.steps.filter((x) => x.phase === phase)) {
        lines.push(`- [${s.done ? 'x' : ' '}] ${s.description}${s.command ? ` (\`${s.command}\`)` : ''}`);
      }
      lines.push('');
    }
    downloadTextFile(`${plan.ticketId || 'change-plan'}.md`, lines.join('\n'), 'text/markdown');
    toast.success('Exported Markdown change report.');
  };

  const completed = plan.steps.filter((s) => s.done).length;

  return (
    <ModuleShell
      moduleId="network-change-planner"
      exportData={plan}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'steps' in inc) void replace(inc as ChangePlan);
      }}
      actions={
        <>
          <Button variant="outline" size="sm" onClick={exportMarkdown}>
            <Download className="h-3.5 w-3.5" />
            Markdown
          </Button>
          <Button variant="default" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </Button>
        </>
      }
    >
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Change Window Metadata</h2>
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            Progress: {completed} / {plan.steps.length} steps verified
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="nc-id">Change Ticket ID</Label>
            <Input id="nc-id" value={plan.ticketId} onChange={(e) => setData((p) => ({ ...p, ticketId: e.target.value }))} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="nc-title">Change Title</Label>
            <Input id="nc-title" value={plan.title} onChange={(e) => setData((p) => ({ ...p, title: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="nc-risk">Risk Level</Label>
            <Select id="nc-risk" value={plan.riskLevel} onChange={(e) => setData((p) => ({ ...p, riskLevel: e.target.value as ChangePlan['riskLevel'] }))}>
              <option value="Low">Low</option>
              <option value="Medium">Medium</option>
              <option value="High">High</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="nc-win">Maintenance Window</Label>
            <Input id="nc-win" value={plan.changeWindow} onChange={(e) => setData((p) => ({ ...p, changeWindow: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="nc-owner">Implementer</Label>
            <Input id="nc-owner" value={plan.owner} onChange={(e) => setData((p) => ({ ...p, owner: e.target.value }))} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="nc-scope">Devices / Scope</Label>
            <Input id="nc-scope" value={plan.scope} onChange={(e) => setData((p) => ({ ...p, scope: e.target.value }))} />
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <Label htmlFor="nc-rb">Rollback Trigger Criteria</Label>
            <Textarea id="nc-rb" rows={2} value={plan.rollbackTrigger} onChange={(e) => setData((p) => ({ ...p, rollbackTrigger: e.target.value }))} />
          </div>
        </div>
      </Card>

      <Card className="no-print p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Add Checklist Step</h2>
        <form onSubmit={addStep} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-3">
            <Label htmlFor="nc-phase">Phase</Label>
            <Select id="nc-phase" value={stepPhase} onChange={(e) => setStepPhase(e.target.value as CheckStep['phase'])}>
              {PHASES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          </div>
          <div className="sm:col-span-4">
            <Label htmlFor="nc-sdesc">Action / Verification</Label>
            <Input id="nc-sdesc" value={stepDesc} onChange={(e) => setStepDesc(e.target.value)} placeholder="Describe verification step" required />
          </div>
          <div className="sm:col-span-3">
            <Label htmlFor="nc-scmd">CLI Command (optional)</Label>
            <Input id="nc-scmd" className="font-mono text-xs" value={stepCmd} onChange={(e) => setStepCmd(e.target.value)} placeholder="show ip bgp summary" />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" className="w-full">
              <Plus className="h-4 w-4" />
              Add
            </Button>
          </div>
        </form>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {PHASES.map((phase) => {
          const items = plan.steps.filter((s) => s.phase === phase);
          return (
            <Card key={phase} className="p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-border pb-2">
                <h3 className="text-sm font-semibold text-foreground">{phase}</h3>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {items.filter((x) => x.done).length}/{items.length}
                </span>
              </div>
              {items.length === 0 ? (
                <p className="text-xs text-muted-foreground">No steps added for {phase}.</p>
              ) : (
                <div className="space-y-2.5">
                  {items.map((s) => (
                    <div key={s.id} className="flex items-start justify-between gap-2 text-xs">
                      <label className="flex items-start gap-2 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={s.done}
                          onChange={() =>
                            setData((prev) => ({
                              ...prev,
                              steps: prev.steps.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)),
                            }))
                          }
                          className="mt-0.5 accent-primary"
                        />
                        <div>
                          <div className={s.done ? 'line-through text-muted-foreground' : 'text-foreground font-medium'}>
                            {s.description}
                          </div>
                          {s.command && <div className="mt-0.5 font-mono text-[11px] text-primary">{s.command}</div>}
                        </div>
                      </label>
                      <button
                        type="button"
                        onClick={() => setData((p) => ({ ...p, steps: p.steps.filter((x) => x.id !== s.id) }))}
                        className="no-print text-muted-foreground hover:text-foreground p-1 cursor-pointer"
                        aria-label="Delete step"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </ModuleShell>
  );
};
