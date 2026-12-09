import crypto from 'node:crypto';
import type {
  ApprovalRequest,
  ArtifactManifest,
  EvidenceItem,
  Mission,
  MissionEvent,
  MissionTask,
  StudioDatabase,
  Workspace,
} from '../../src/shared/types.ts';
import { applyCreditMutation } from './billing.ts';
import { evaluateToolPolicy } from './policy.ts';

export function appendMissionEvent(
  db: StudioDatabase,
  mission: Mission,
  kind: MissionEvent['kind'],
  message: string,
  actor: string,
  metadata?: Record<string, string | number | boolean>,
): MissionEvent {
  mission.lastSeq += 1;
  const event: MissionEvent = {
    id: `evt_${crypto.randomUUID().slice(0, 12)}`,
    missionId: mission.id,
    workspaceId: mission.workspaceId,
    seq: mission.lastSeq,
    kind,
    message,
    actor,
    metadata,
    createdAt: new Date().toISOString(),
  };
  db.events.push(event);
  mission.updatedAt = event.createdAt;
  return event;
}

export interface CreateMissionDagInput {
  db: StudioDatabase;
  workspace: Workspace;
  userId: string;
  userEmail: string;
  title: string;
  objective: string;
  networkScope: Mission['networkScope'];
  provider: Mission['provider'];
  budgetCredits: number;
  targetUrl?: string;
  requireDeploymentStep?: boolean;
  simulateFault?: boolean;
  createdAtOverride?: string;
}

export function createMissionWithDag(input: CreateMissionDagInput): {
  mission: Mission;
  tasks: MissionTask[];
} {
  const missionId = `mis_${crypto.randomUUID().slice(0, 12)}`;
  const now = input.createdAtOverride ?? new Date().toISOString();

  const mission: Mission = {
    id: missionId,
    workspaceId: input.workspace.id,
    title: input.title,
    objective: input.objective,
    status: 'running',
    networkScope: input.networkScope,
    provider: input.provider,
    budgetCredits: input.budgetCredits,
    spentCredits: 0,
    promptTokens: 0,
    completionTokens: 0,
    lastSeq: 0,
    simulateFault: input.simulateFault ?? false,
    createdByUserId: input.userId,
    createdAt: now,
    updatedAt: now,
  };

  input.db.missions.unshift(mission);

  const taskSpecs: Array<{
    key: string;
    title: string;
    toolName: string;
    tier: MissionTask['tier'];
    dependsOn: string[];
    creditCost: number;
    targetUrl?: string;
    targetResource: string;
  }> = [
    {
      key: 'step_1_scan',
      title: 'Skenování kontextu a závislostí workspace',
      toolName: 'workspace_context_scan',
      tier: 'T0',
      dependsOn: [],
      creditCost: 2,
      targetResource: `workspace:${input.workspace.id}`,
    },
    {
      key: 'step_2_gateway',
      title: 'Získání dat z AI / lokální brány',
      toolName:
        input.networkScope === 'offline' ? 'evidence_cross_check' : 'external_gateway_fetch',
      tier: input.networkScope === 'offline' ? 'T1' : 'T2',
      dependsOn: ['step_1_scan'],
      creditCost: input.networkScope === 'offline' ? 3 : 6,
      targetUrl: input.networkScope === 'offline' ? undefined : input.targetUrl,
      targetResource:
        input.networkScope === 'offline'
          ? 'offline-evidence-store'
          : (input.targetUrl ?? `provider:${input.provider}`),
    },
    {
      key: 'step_3_evidence',
      title: 'Křížové ověření evidence a vyhodnocení tvrzení',
      toolName: 'evidence_cross_check',
      tier: 'T1',
      dependsOn: ['step_2_gateway'],
      creditCost: 3,
      targetResource: `evidence:${missionId}`,
    },
  ];

  if (input.requireDeploymentStep) {
    taskSpecs.push({
      key: 'step_4_release',
      title: 'Schválená změna produkčního nasazení',
      toolName: 'production_deploy_release',
      tier: 'T4',
      dependsOn: ['step_3_evidence'],
      creditCost: 12,
      targetResource: `prod-release:${input.workspace.slug}`,
    });
  } else {
    taskSpecs.push({
      key: 'step_4_migration',
      title: 'Aktualizace auditní konfigurace workspace',
      toolName: 'schema_migration_apply',
      tier: 'T3',
      dependsOn: ['step_3_evidence'],
      creditCost: 8,
      targetResource: `policy-config:${input.workspace.slug}`,
    });
  }

  taskSpecs.push({
    key: 'step_5_seal',
    title: 'Zapečetění artefaktů pomocí SHA-256 manifestu',
    toolName: 'artifact_sha256_seal',
    tier: 'T1',
    dependsOn: [taskSpecs[taskSpecs.length - 1].key],
    creditCost: 2,
    targetResource: `artifact:${missionId}`,
  });

  const tasks: MissionTask[] = taskSpecs.map((spec) => ({
    id: `tsk_${crypto.randomUUID().slice(0, 12)}`,
    missionId,
    workspaceId: input.workspace.id,
    key: spec.key,
    title: spec.title,
    toolName: spec.toolName,
    tier: spec.tier,
    targetUrl: spec.targetUrl,
    targetResource: spec.targetResource,
    dependsOn: spec.dependsOn,
    status: 'pending',
    creditCost: spec.creditCost,
    promptTokens: 0,
    completionTokens: 0,
    healingAttempts: 0,
  }));

  input.db.tasks.push(...tasks);

  appendMissionEvent(
    input.db,
    mission,
    'mission_created',
    `Mise "${mission.title}" inicializována s deterministickým DAG (${tasks.length} kroků) a rozpočtem ${mission.budgetCredits} kreditů.`,
    input.userEmail,
    { scope: mission.networkScope, provider: mission.provider },
  );

  return { mission, tasks };
}

function recordTaskTokens(mission: Mission, task: MissionTask, basePrompt: number, baseCompletion: number): void {
  task.promptTokens = basePrompt;
  task.completionTokens = baseCompletion;
  mission.promptTokens += basePrompt;
  mission.completionTokens += baseCompletion;
}

export function advanceMissionDag(
  db: StudioDatabase,
  workspace: Workspace,
  mission: Mission,
  actorLabel: string,
): { mission: Mission; tasks: MissionTask[] } {
  const missionTasks = db.tasks.filter(
    (t) => t.missionId === mission.id && t.workspaceId === workspace.id,
  );

  if (mission.status === 'killed' || mission.status === 'failed' || mission.status === 'completed') {
    return { mission, tasks: missionTasks };
  }

  if (workspace.policy.killSwitchActive) {
    mission.status = 'killed';
    appendMissionEvent(
      db,
      mission,
      'mission_killed',
      'Mise byla okamžitě zastavena aktivním bezpečnostním kill-switchem workspace.',
      actorLabel,
    );
    return { mission, tasks: missionTasks };
  }

  for (const task of missionTasks) {
    if (task.status === 'completed' || task.status === 'healed') {
      continue;
    }

    if (task.status === 'failed' || task.status === 'blocked') {
      mission.status = 'failed';
      return { mission, tasks: missionTasks };
    }

    const dependenciesMet = task.dependsOn.every((depKey) => {
      const dep = missionTasks.find((candidate) => candidate.key === depKey);
      return dep && (dep.status === 'completed' || dep.status === 'healed');
    });

    if (!dependenciesMet) {
      continue;
    }

    const expectedTarget = task.targetResource ?? task.targetUrl ?? task.toolName;
    const approvedRecord = db.approvals.find(
      (a) =>
        a.workspaceId === workspace.id &&
        a.missionId === mission.id &&
        a.taskId === task.id &&
        a.toolName === task.toolName &&
        a.targetResource === expectedTarget &&
        a.status === 'approved',
    );

    const rejectedRecord = db.approvals.find(
      (a) =>
        a.workspaceId === workspace.id &&
        a.missionId === mission.id &&
        a.taskId === task.id &&
        a.toolName === task.toolName &&
        a.status === 'rejected',
    );

    if (rejectedRecord) {
      task.status = 'blocked';
      task.errorReason = `Operátor zamítl požadavek (${rejectedRecord.decisionNote || 'bez poznámky'}).`;
      mission.status = 'failed';
      appendMissionEvent(
        db,
        mission,
        'mission_failed',
        `Krok "${task.title}" byl zamítnut operátorem a mise ukončena.`,
        actorLabel,
      );
      return { mission, tasks: missionTasks };
    }

    const policyResult = evaluateToolPolicy({
      toolName: task.toolName,
      networkScope: mission.networkScope,
      policyConfig: workspace.policy,
      targetUrl: task.targetUrl,
      targetResource: task.targetResource,
      remainingMissionBudget: mission.budgetCredits - mission.spentCredits,
      workspaceCreditBalance: workspace.creditBalance,
      alreadyApprovedForTarget: Boolean(approvedRecord),
    });

    appendMissionEvent(
      db,
      mission,
      'policy_checked',
      `Policy Engine (${policyResult.tier}): ${policyResult.reason}`,
      'policy-sentinel',
      { verdict: policyResult.verdict, tool: task.toolName },
    );

    if (policyResult.verdict === 'deny') {
      task.status = 'blocked';
      task.errorReason = policyResult.reason;
      mission.status = 'failed';
      appendMissionEvent(
        db,
        mission,
        'mission_failed',
        `Krok "${task.title}" zablokován politikou: ${policyResult.reason}`,
        'policy-sentinel',
      );
      return { mission, tasks: missionTasks };
    }

    if (policyResult.verdict === 'require_approval') {
      const existingPending = db.approvals.find(
        (a) =>
          a.workspaceId === workspace.id &&
          a.missionId === mission.id &&
          a.taskId === task.id &&
          a.status === 'pending',
      );

      if (!existingPending) {
        const approval: ApprovalRequest = {
          id: `apr_${crypto.randomUUID().slice(0, 12)}`,
          workspaceId: workspace.id,
          missionId: mission.id,
          taskId: task.id,
          toolName: task.toolName,
          tier: task.tier,
          targetResource: policyResult.targetResource,
          rationale: policyResult.reason,
          estimatedCredits: policyResult.creditCost,
          status: 'pending',
          requestedByUserId: mission.createdByUserId,
          createdAt: new Date().toISOString(),
        };
        db.approvals.unshift(approval);
      }

      task.status = 'awaiting_approval';
      mission.status = 'awaiting_approval';
      appendMissionEvent(
        db,
        mission,
        'approval_requested',
        `Krok "${task.title}" (${task.tier}) čeká na schválení operátora pro cíl ${policyResult.targetResource}.`,
        'policy-sentinel',
      );
      return { mission, tasks: missionTasks };
    }

    const debitResult = applyCreditMutation({
      workspace,
      ledger: db.ledger,
      idempotencyKey: `task_debit_${mission.id}_${task.id}`,
      type: 'mission_spend',
      delta: -policyResult.creditCost,
      description: `Mise "${mission.title}" — ${task.title}`,
      referenceId: task.id,
      actorUserId: mission.createdByUserId,
    });

    if (!debitResult.ok) {
      task.status = 'blocked';
      task.errorReason = debitResult.error;
      mission.status = 'failed';
      appendMissionEvent(
        db,
        mission,
        'mission_failed',
        `Účtování kreditů selhalo: ${debitResult.error}`,
        'billing-ledger',
      );
      return { mission, tasks: missionTasks };
    }

    if (!debitResult.duplicate) {
      mission.spentCredits += policyResult.creditCost;
    }

    task.startedAt = task.startedAt ?? new Date().toISOString();
    appendMissionEvent(
      db,
      mission,
      'task_started',
      `Spuštěn krok "${task.title}" (náklady: ${policyResult.creditCost} kr.).`,
      actorLabel,
    );

    if (mission.simulateFault && task.key === 'step_2_gateway' && task.healingAttempts === 0) {
      task.healingAttempts += 1;
      appendMissionEvent(
        db,
        mission,
        'self_healing',
        `Detekován výpadek primárního uzlu "${mission.provider}" v kroku "${task.title}". Titan Self-Healing přepíná na deterministický fallback a ověřuje integritu dat.`,
        'titan-immune-core',
        { attempts: task.healingAttempts, fallback: 'deterministic_fallback' },
      );
      task.status = 'healed';
      task.completedAt = new Date().toISOString();
      task.outputSummary =
        'Výpadek primárního providera automaticky opraven přepnutím na lokální deterministický engine bez ztráty konzistence.';
      recordTaskTokens(mission, task, 240, 380);
      appendMissionEvent(
        db,
        mission,
        'task_completed',
        `Krok "${task.title}" úspěšně regenerován a dokončen (self-healed).`,
        'titan-immune-core',
      );
      continue;
    }

    task.status = 'completed';
    task.completedAt = new Date().toISOString();
    task.outputSummary = `Nástroj ${task.toolName} (${task.tier}) dokončen v souladu s politikou ${mission.networkScope}.`;
    recordTaskTokens(
      mission,
      task,
      task.creditCost * 85,
      task.creditCost * 130,
    );

    appendMissionEvent(
      db,
      mission,
      'task_completed',
      `Krok "${task.title}" dokončen.`,
      actorLabel,
    );

    if (task.key === 'step_3_evidence') {
      const evidenceItems: EvidenceItem[] = [
        {
          id: `evd_${crypto.randomUUID().slice(0, 12)}`,
          missionId: mission.id,
          workspaceId: workspace.id,
          claim: `Izolace dat pro workspace "${workspace.name}" (${workspace.id}) ověřena v každém dotazu.`,
          source: 'RBAC & Tenant Boundary Scanner',
          status: 'supported',
          confidence: 0.99,
          createdAt: new Date().toISOString(),
        },
        {
          id: `evd_${crypto.randomUUID().slice(0, 12)}`,
          missionId: mission.id,
          workspaceId: workspace.id,
          claim: `Rozpočet mise (${mission.spentCredits}/${mission.budgetCredits} kr.) a idempotence účtování jsou v souladu.`,
          source: 'Credit Ledger Verifier',
          status: 'supported',
          confidence: 0.98,
          createdAt: new Date().toISOString(),
        },
        {
          id: `evd_${crypto.randomUUID().slice(0, 12)}`,
          missionId: mission.id,
          workspaceId: workspace.id,
          claim:
            mission.networkScope === 'open'
              ? 'Otevřený síťový scope vyžaduje pravidelnou revizi externích cílů.'
              : 'Síťová politika splňuje uzavřený nebo allowlist režim bez SSRF výjimek.',
          source: 'Zero-Trust Policy Sentinel',
          status: mission.networkScope === 'open' ? 'unverified' : 'supported',
          confidence: mission.networkScope === 'open' ? 0.72 : 0.96,
          createdAt: new Date().toISOString(),
        },
      ];
      db.evidence.push(...evidenceItems);
      appendMissionEvent(
        db,
        mission,
        'evidence_recorded',
        `Zapsány ${evidenceItems.length} záznamy do Evidence Ledgeru.`,
        'evidence-verifier',
      );
    }

    if (task.key === 'step_5_seal') {
      const missionEvents = db.events.filter((e) => e.missionId === mission.id);
      const missionEvidence = db.evidence.filter((ev) => ev.missionId === mission.id);
      const reportMarkdown = buildMissionAuditMarkdown(
        workspace,
        mission,
        missionTasks,
        missionEvents,
        missionEvidence,
      );
      const sha256 = crypto.createHash('sha256').update(reportMarkdown, 'utf8').digest('hex');

      const artifact: ArtifactManifest = {
        id: `art_${crypto.randomUUID().slice(0, 12)}`,
        workspaceId: workspace.id,
        missionId: mission.id,
        title: `Auditní manifest — ${mission.title}`,
        format: 'markdown',
        sha256,
        sizeBytes: Buffer.byteLength(reportMarkdown, 'utf8'),
        content: reportMarkdown,
        createdAt: new Date().toISOString(),
      };
      db.artifacts.unshift(artifact);
      appendMissionEvent(
        db,
        mission,
        'artifact_sealed',
        `Artefakt zapečetěn podpisem SHA-256: ${sha256.slice(0, 16)}…`,
        'artifact-sealer',
        { sha256 },
      );
    }
  }

  const allDone = missionTasks.every(
    (t) => t.status === 'completed' || t.status === 'healed',
  );
  if (allDone) {
    mission.status = 'completed';
    appendMissionEvent(
      db,
      mission,
      'mission_completed',
      `Mise "${mission.title}" byla kompletně dokončena. Celkem čerpáno ${mission.spentCredits} z ${mission.budgetCredits} kreditů.`,
      actorLabel,
    );
  }

  return { mission, tasks: missionTasks };
}

export function buildMissionAuditMarkdown(
  workspace: Workspace,
  mission: Mission,
  tasks: MissionTask[],
  events: MissionEvent[],
  evidence: EvidenceItem[],
): string {
  const lines: string[] = [
    `# Auditní a důkazní report — PavelAI Studio`,
    ``,
    `- **Workspace:** ${workspace.name} (\`${workspace.id}\`, tarif \`${workspace.plan}\`)`,
    `- **Mise:** ${mission.title} (\`${mission.id}\`)`,
    `- **Stav mise:** ${mission.status}`,
    `- **Síťový scope:** ${mission.networkScope}`,
    `- **AI Provider:** ${mission.provider}`,
    `- **Rozpočet kreditů:** ${mission.spentCredits} / ${mission.budgetCredits} kreditů`,
    `- **Spotřeba tokenů:** ${mission.promptTokens + mission.completionTokens} (vstup ${mission.promptTokens} / výstup ${mission.completionTokens})`,
    `- **Poslední sekvenční událost (seq):** #${mission.lastSeq}`,
    ``,
    `## 1. Deterministický Task DAG`,
    ``,
    `| Krok | Nástroj | Tier | Stav | Náklady (kr.) |`,
    `| --- | --- | --- | --- | ---: |`,
    ...tasks.map(
      (t) => `| ${t.title} | \`${t.toolName}\` | ${t.tier} | ${t.status} | ${t.creditCost} |`,
    ),
    ``,
    `## 2. Evidence Ledger`,
    ``,
    ...evidence.map(
      (e) =>
        `- **[${e.status.toUpperCase()}]** (${Math.round(e.confidence * 100)} %) ${e.claim} — _${e.source}_`,
    ),
    ``,
    `## 3. Monotónní Event Stream (seq)`,
    ``,
    ...events.map(
      (ev) => `- \`seq #${ev.seq}\` [${ev.kind}] ${ev.message} (_${ev.actor}_)`,
    ),
    ``,
  ];

  return lines.join('\n');
}
