/**
 * Merge B — Operations Engine (Runbooks + Change Plans + DR Tests)
 *
 * Shared governance model (`owner`, `systems`, `reviewDate`, `evidenceLinks`, `status`),
 * pre/post runbook linking for Change Plans, RTO/RPO evaluation for DR Tests,
 * and Risk Register escalation payload builder for failed DR tests.
 */

export interface OperationsGovernanceMeta {
  owner: string;
  systems: string;
  reviewDate: string | null;
  evidenceLinks: string[];
  status: string;
}

export interface DrTestEvaluation {
  rtoMet: boolean | null;
  rpoMet: boolean | null;
  passed: boolean | null;
  rtoDeltaMinutes: number | null;
  rpoDeltaMinutes: number | null;
  statusRecommendation: 'compliant' | 'at_risk' | 'overdue';
}

export function parseEvidenceLinks(raw: string | string[] | null | undefined): string[] {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function evaluateDrTestResult(params: {
  targetRtoMinutes: number;
  actualRtoMinutes?: number | null;
  targetRpoMinutes: number;
  actualRpoMinutes?: number | null;
  explicitPassed?: boolean | null;
}): DrTestEvaluation {
  const targetRto = Math.max(1, Number(params.targetRtoMinutes || 60));
  const targetRpo = Math.max(0, Number(params.targetRpoMinutes ?? 15));
  const actualRto =
    params.actualRtoMinutes !== undefined && params.actualRtoMinutes !== null && String(params.actualRtoMinutes) !== ''
      ? Number(params.actualRtoMinutes)
      : null;
  const actualRpo =
    params.actualRpoMinutes !== undefined && params.actualRpoMinutes !== null && String(params.actualRpoMinutes) !== ''
      ? Number(params.actualRpoMinutes)
      : null;

  const rtoMet = actualRto !== null && Number.isFinite(actualRto) ? actualRto <= targetRto : null;
  const rpoMet = actualRpo !== null && Number.isFinite(actualRpo) ? actualRpo <= targetRpo : null;
  const rtoDeltaMinutes = actualRto !== null && Number.isFinite(actualRto) ? actualRto - targetRto : null;
  const rpoDeltaMinutes = actualRpo !== null && Number.isFinite(actualRpo) ? actualRpo - targetRpo : null;

  let passed: boolean | null =
    typeof params.explicitPassed === 'boolean' ? params.explicitPassed : null;
  if (passed === null && (rtoMet !== null || rpoMet !== null)) {
    passed = (rtoMet ?? true) && (rpoMet ?? true);
  }

  const statusRecommendation: 'compliant' | 'at_risk' | 'overdue' =
    passed === false ? 'at_risk' : passed === true ? 'compliant' : 'overdue';

  return {
    rtoMet,
    rpoMet,
    passed,
    rtoDeltaMinutes,
    rpoDeltaMinutes,
    statusRecommendation,
  };
}

/**
 * Builds a Risk & Compliance register entry payload (`risk_register_items`)
 * from a failed DR test so operators can escalate in one click.
 */
export function buildRiskEntryFromFailedDrTest(params: {
  id: string;
  drServiceId: string;
  serviceName: string;
  owner?: string | null;
  systems?: string | null;
  targetRtoMinutes: number;
  actualRtoMinutes?: number | null;
  targetRpoMinutes: number;
  actualRpoMinutes?: number | null;
  runbookTitle?: string | null;
  drillNotes?: string | null;
  evidenceLinks?: string[];
  reviewDate?: string | null;
}): Record<string, unknown> {
  const evalResult = evaluateDrTestResult({
    targetRtoMinutes: params.targetRtoMinutes,
    actualRtoMinutes: params.actualRtoMinutes,
    targetRpoMinutes: params.targetRpoMinutes,
    actualRpoMinutes: params.actualRpoMinutes,
    explicitPassed: false,
  });

  const likelihood = 4;
  const impact = evalResult.rtoMet === false && evalResult.rpoMet === false ? 5 : 4;
  const riskScore = likelihood * impact;

  const rtoText = `RTO ${params.actualRtoMinutes ?? 'N/A'}m vs target ${params.targetRtoMinutes}m`;
  const rpoText = `RPO ${params.actualRpoMinutes ?? 'N/A'}m vs target ${params.targetRpoMinutes}m`;
  const runbookText = params.runbookTitle ? ` Linked runbook: ${params.runbookTitle}.` : '';
  const evidenceText =
    params.evidenceLinks && params.evidenceLinks.length > 0
      ? ` Evidence: ${params.evidenceLinks.join(', ')}.`
      : '';

  return {
    id: params.id,
    title: `DR Test Failure: ${params.serviceName} (${rtoText}; ${rpoText})`,
    category: 'Resilience & DR',
    likelihood,
    impact,
    riskScore,
    owner: params.owner?.trim() || 'DR Owner',
    mitigationPlan:
      `Remediate recovery bottleneck for ${params.systems || params.serviceName} and re-run failover drill.${runbookText}${params.drillNotes ? ` Notes: ${params.drillNotes}` : ''}${evidenceText}`.trim(),
    reviewDueDate: params.reviewDate || null,
    status: 'open',
    tags: ['dr-failure', 'operations', params.serviceName.toLowerCase().replace(/[^a-z0-9]+/g, '-')],
    meta: {
      sourceModule: 'operations',
      drServiceId: params.drServiceId,
      targetRtoMinutes: params.targetRtoMinutes,
      actualRtoMinutes: params.actualRtoMinutes ?? null,
      targetRpoMinutes: params.targetRpoMinutes,
      actualRpoMinutes: params.actualRpoMinutes ?? null,
    },
  };
}
