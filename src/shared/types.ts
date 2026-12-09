import { z } from 'zod';

export type WorkspaceRole = 'owner' | 'admin' | 'operator' | 'viewer';
export type PlanTier = 'free' | 'starter' | 'pro' | 'team' | 'enterprise';
export type NetworkScope = 'offline' | 'allowlist' | 'open';
export type PolicyTier = 'T0' | 'T1' | 'T2' | 'T3' | 'T4';

export type MissionStatus =
  | 'draft'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'killed';

export type TaskStatus =
  | 'pending'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'healed'
  | 'failed'
  | 'blocked';

export type EvidenceStatus = 'supported' | 'unverified' | 'contradicted';

export type AiProviderId =
  | 'gemini'
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'local_ollama'
  | 'deterministic_fallback';

export type LedgerEntryType =
  | 'grant'
  | 'topup'
  | 'mission_reserve'
  | 'mission_spend'
  | 'mission_refund'
  | 'brief_spend';

export type AnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'custom';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  activeWorkspaceId: string;
  expiresAt: string;
  createdAt: string;
}

export interface WorkspacePolicyConfig {
  strictT2Approval: boolean;
  defaultNetworkScope: NetworkScope;
  allowlistedHosts: string[];
  killSwitchActive: boolean;
  preferredProvider: AiProviderId;
  localFirstMode: boolean;
  localLlmModel: string;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  plan: PlanTier;
  creditBalance: number;
  monthlyCreditQuota: number;
  policy: WorkspacePolicyConfig;
  createdByUserId: string;
  createdAt: string;
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  email: string;
  name: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  email: string;
  role: WorkspaceRole;
  token: string;
  status: 'pending' | 'accepted' | 'revoked';
  invitedByUserId: string;
  createdAt: string;
}

export interface CreditLedgerEntry {
  id: string;
  workspaceId: string;
  idempotencyKey: string;
  type: LedgerEntryType;
  amount: number;
  balanceAfter: number;
  description: string;
  referenceId: string;
  actorUserId: string;
  createdAt: string;
}

export interface MissionTask {
  id: string;
  missionId: string;
  workspaceId: string;
  key: string;
  title: string;
  toolName: string;
  tier: PolicyTier;
  targetUrl?: string;
  targetResource?: string;
  dependsOn: string[];
  status: TaskStatus;
  creditCost: number;
  promptTokens: number;
  completionTokens: number;
  healingAttempts: number;
  outputSummary?: string;
  errorReason?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface MissionEvent {
  id: string;
  missionId: string;
  workspaceId: string;
  seq: number;
  kind:
    | 'mission_created'
    | 'task_started'
    | 'policy_checked'
    | 'approval_requested'
    | 'approval_decided'
    | 'self_healing'
    | 'task_completed'
    | 'evidence_recorded'
    | 'artifact_sealed'
    | 'mission_completed'
    | 'mission_killed'
    | 'mission_failed';
  message: string;
  actor: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface EvidenceItem {
  id: string;
  missionId: string;
  workspaceId: string;
  claim: string;
  source: string;
  status: EvidenceStatus;
  confidence: number;
  createdAt: string;
}

export interface ApprovalRequest {
  id: string;
  workspaceId: string;
  missionId: string;
  taskId: string;
  toolName: string;
  tier: PolicyTier;
  targetResource: string;
  rationale: string;
  estimatedCredits: number;
  status: 'pending' | 'approved' | 'rejected';
  requestedByUserId: string;
  decidedByUserId?: string;
  decisionNote?: string;
  createdAt: string;
  decidedAt?: string;
}

export interface ArtifactManifest {
  id: string;
  workspaceId: string;
  missionId: string;
  title: string;
  format: 'json' | 'markdown';
  sha256: string;
  sizeBytes: number;
  content: string;
  createdAt: string;
}

export interface Mission {
  id: string;
  workspaceId: string;
  title: string;
  objective: string;
  status: MissionStatus;
  networkScope: NetworkScope;
  provider: AiProviderId;
  budgetCredits: number;
  spentCredits: number;
  promptTokens: number;
  completionTokens: number;
  lastSeq: number;
  simulateFault?: boolean;
  assistantSummary?: string;
  architectureNotes?: string[];
  riskChecklist?: string[];
  providerUsed?: AiProviderId;
  modelName?: string;
  fallbackUsed?: boolean;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiBrief {
  id: string;
  workspaceId: string;
  title: string;
  prompt: string;
  providerRequested: AiProviderId;
  providerUsed: AiProviderId;
  fallbackUsed: boolean;
  modelName: string;
  summary: string;
  architectureNotes: string[];
  riskChecklist: string[];
  creditCost: number;
  promptTokens: number;
  completionTokens: number;
  createdByUserId: string;
  createdAt: string;
}

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  audience: string;
  monthlyPriceUsd: number;
  includedCredits: number;
  maxMembers: number;
  maxConcurrentMissions: number;
  allowedScopes: NetworkScope[];
  slaLabel: string;
}

export interface AnalyticsDailyBucket {
  bucketKey: string;
  label: string;
  missionsTotal: number;
  missionsCompleted: number;
  creditsSpent: number;
  tokensUsed: number;
}

export interface AnalyticsProviderStat {
  provider: AiProviderId;
  missionsCount: number;
  briefsCount: number;
  totalTokens: number;
}

export interface WorkspaceAnalyticsReport {
  workspaceId: string;
  range: AnalyticsRange;
  fromIso: string;
  toIso: string;
  summary: {
    totalMissions: number;
    completedMissions: number;
    failedMissions: number;
    awaitingApprovalMissions: number;
    missionSuccessRate: number;
    selfHealedTasks: number;
    creditsConsumed: number;
    creditsGranted: number;
    netCreditDelta: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  dailySeries: AnalyticsDailyBucket[];
  providerBreakdown: AnalyticsProviderStat[];
}

export interface StudioDatabase {
  users: UserRecord[];
  sessions: SessionRecord[];
  workspaces: Workspace[];
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
  ledger: CreditLedgerEntry[];
  missions: Mission[];
  tasks: MissionTask[];
  events: MissionEvent[];
  evidence: EvidenceItem[];
  approvals: ApprovalRequest[];
  artifacts: ArtifactManifest[];
  briefs: AiBrief[];
}

export const CreateMissionSchema = z.object({
  title: z.string().trim().min(3, 'Název mise musí mít alespoň 3 znaky').max(120).optional(),
  objective: z.string().trim().min(4, 'Popište prosím cíl nebo úkol alespoň 4 znaky').max(2000),
  networkScope: z.enum(['offline', 'allowlist', 'open']).optional(),
  provider: z
    .enum([
      'gemini',
      'openrouter',
      'openai',
      'anthropic',
      'local_ollama',
      'deterministic_fallback',
    ])
    .optional(),
  budgetCredits: z.number().int().min(10).max(500).optional(),
  targetUrl: z.string().trim().optional(),
  requireDeploymentStep: z.boolean().optional(),
  simulateFault: z.boolean().optional(),
});

export const DecideApprovalSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(300).optional(),
});

export const GenerateBriefSchema = z.object({
  title: z.string().trim().min(3, 'Název briefu musí mít alespoň 3 znaky').max(120).optional(),
  prompt: z.string().trim().min(4, 'Zadejte prosím dotaz alespoň 4 znaky').max(2500),
  provider: z
    .enum([
      'gemini',
      'openrouter',
      'openai',
      'anthropic',
      'local_ollama',
      'deterministic_fallback',
    ])
    .optional(),
  localModel: z.string().trim().optional(),
});

export const InviteMemberSchema = z.object({
  email: z.string().trim().email('Zadejte platný e-mail'),
  role: z.enum(['admin', 'operator', 'viewer']),
});

export const UpdateMemberRoleSchema = z.object({
  role: z.enum(['owner', 'admin', 'operator', 'viewer']),
});

export const CreateWorkspaceSchema = z.object({
  name: z.string().trim().min(2, 'Název workspace musí mít alespoň 2 znaky').max(80),
  plan: z.enum(['free', 'starter', 'pro', 'team', 'enterprise']).optional(),
});

export const TopUpCreditsSchema = z.object({
  packageId: z.enum(['pack_100', 'pack_500', 'pack_2000']),
  idempotencyKey: z.string().trim().min(6).max(120),
});

export const InternalCreditGrantSchema = z.object({
  credits: z.number().int().min(10).max(10000),
  reason: z.string().trim().min(3, 'Uveďte důvod interního připsání').max(160),
  idempotencyKey: z.string().trim().min(6).max(120),
});

export const SwitchPlanSchema = z.object({
  plan: z.enum(['free', 'starter', 'pro', 'team', 'enterprise']),
});

export const TestWebhookSchema = z.object({
  eventId: z.string().trim().min(3, 'Zadejte eventId (min. 3 znaky)').max(120),
  credits: z.number().int().min(1).max(10000),
});

export const UpdatePolicySchema = z.object({
  strictT2Approval: z.boolean().optional(),
  defaultNetworkScope: z.enum(['offline', 'allowlist', 'open']).optional(),
  allowlistedHosts: z.array(z.string().trim().min(1)).max(20).optional(),
  killSwitchActive: z.boolean().optional(),
  preferredProvider: z
    .enum([
      'gemini',
      'openrouter',
      'openai',
      'anthropic',
      'local_ollama',
      'deterministic_fallback',
    ])
    .optional(),
  localFirstMode: z.boolean().optional(),
  localLlmModel: z.string().trim().min(1).max(80).optional(),
});

export const AnalyticsQuerySchema = z.object({
  range: z.enum(['24h', '7d', '30d', '90d', 'custom']).default('30d'),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
});
