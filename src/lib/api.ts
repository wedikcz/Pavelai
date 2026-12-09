import type {
  AiBrief,
  AiProviderId,
  AnalyticsRange,
  ApprovalRequest,
  ArtifactManifest,
  CreditLedgerEntry,
  EvidenceItem,
  Mission,
  MissionEvent,
  MissionTask,
  NetworkScope,
  PlanDefinition,
  PlanTier,
  PublicUser,
  Workspace,
  WorkspaceAnalyticsReport,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspacePolicyConfig,
  WorkspaceRole,
} from '../shared/types.ts';

export interface ProviderStatus {
  id: AiProviderId;
  label: string;
  configured: boolean;
  note: string;
}

export interface WorkspaceSummary extends Workspace {
  role: WorkspaceRole;
}

export interface AuthMeResponse {
  user: PublicUser;
  activeWorkspaceId: string;
  workspaces: WorkspaceSummary[];
  providers: ProviderStatus[];
}

export interface WorkspaceOverviewResponse {
  workspace: Workspace;
  role: WorkspaceRole;
  missions: Mission[];
  tasks: MissionTask[];
  events: MissionEvent[];
  evidence: EvidenceItem[];
  approvals: ApprovalRequest[];
  artifacts: ArtifactManifest[];
  briefs: AiBrief[];
  ledger: CreditLedgerEntry[];
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
  plans: PlanDefinition[];
  creditPackages: Array<{
    id: 'pack_100' | 'pack_500' | 'pack_2000';
    label: string;
    credits: number;
    priceUsd: number;
  }>;
  providers: ProviderStatus[];
  localFirstMode: boolean;
  stripeConfigured: boolean;
}

let memoryToken: string | null = null;

export function setMemoryToken(token: string | null): void {
  memoryToken = token;
}

async function request<T>(
  path: string,
  options: RequestInit & { workspaceId?: string } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'PavelAI-Studio');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (options.workspaceId) {
    headers.set('X-Workspace-Id', options.workspaceId);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!response.ok) {
    const message =
      typeof parsed.error === 'string'
        ? parsed.error
        : `Požadavek selhal se stavem HTTP ${response.status}`;
    throw new Error(message);
  }

  return parsed as T;
}

export const api = {
  demoLogin(email?: string) {
    return request<{ token: string; user: PublicUser; activeWorkspaceId: string }>(
      '/api/auth/demo',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
      },
    );
  },

  register(payload: {
    email: string;
    name: string;
    password: string;
    workspaceName?: string;
  }) {
    return request<{ token: string; user: PublicUser; activeWorkspaceId: string }>(
      '/api/auth/register',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  login(payload: { email: string; password: string }) {
    return request<{ token: string; user: PublicUser; activeWorkspaceId: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  session() {
    return request<({ authenticated: true } & AuthMeResponse) | { authenticated: false }>(
      '/api/auth/session',
    );
  },

  me() {
    return request<AuthMeResponse>('/api/auth/me');
  },

  createWorkspace(name: string, plan: PlanTier = 'starter') {
    return request<{ workspace: Workspace }>('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name, plan }),
    });
  },

  switchWorkspace(workspaceId: string) {
    return request<{ activeWorkspaceId: string; role: WorkspaceRole }>(
      `/api/workspaces/${workspaceId}/switch`,
      { method: 'POST' },
    );
  },

  getOverview(workspaceId: string) {
    return request<WorkspaceOverviewResponse>(
      `/api/workspaces/${workspaceId}/overview`,
      { workspaceId },
    );
  },

  createMission(
    workspaceId: string,
    payload: {
      title?: string;
      objective: string;
      networkScope?: NetworkScope;
      provider?: AiProviderId;
      budgetCredits?: number;
      targetUrl?: string;
      requireDeploymentStep?: boolean;
      simulateFault?: boolean;
    },
  ) {
    return request<{ mission: Mission; tasks: MissionTask[] }>(
      `/api/workspaces/${workspaceId}/missions`,
      {
        method: 'POST',
        workspaceId,
        body: JSON.stringify(payload),
      },
    );
  },

  killMission(workspaceId: string, missionId: string) {
    return request<{ mission: Mission }>(
      `/api/workspaces/${workspaceId}/missions/${missionId}/kill`,
      {
        method: 'POST',
        workspaceId,
      },
    );
  },

  decideApproval(
    workspaceId: string,
    approvalId: string,
    decision: 'approved' | 'rejected',
    note?: string,
  ) {
    return request<{ approval: ApprovalRequest; mission: Mission }>(
      `/api/workspaces/${workspaceId}/approvals/${approvalId}/decide`,
      {
        method: 'POST',
        workspaceId,
        body: JSON.stringify({ decision, note }),
      },
    );
  },

  generateBrief(
    workspaceId: string,
    payload: {
      title?: string;
      prompt: string;
      provider?: AiProviderId;
      localModel?: string;
    },
  ) {
    return request<{ brief: AiBrief }>(`/api/workspaces/${workspaceId}/briefs`, {
      method: 'POST',
      workspaceId,
      body: JSON.stringify(payload),
    });
  },

  topUpCredits(
    workspaceId: string,
    packageId: 'pack_100' | 'pack_500' | 'pack_2000',
    idempotencyKey: string,
  ) {
    return request<{ ok: boolean; newBalance: number }>(
      `/api/workspaces/${workspaceId}/billing/topup`,
      {
        method: 'POST',
        workspaceId,
        body: JSON.stringify({ packageId, idempotencyKey }),
      },
    );
  },

  switchPlan(workspaceId: string, plan: PlanTier) {
    return request<{ workspace: Workspace }>(`/api/workspaces/${workspaceId}/billing/plan`, {
      method: 'POST',
      workspaceId,
      body: JSON.stringify({ plan }),
    });
  },

  triggerTestWebhook(workspaceId: string, eventId: string, credits: number) {
    return request<{ ok: boolean; duplicate: boolean; newBalance: number }>(
      `/api/workspaces/${workspaceId}/billing/test-webhook`,
      {
        method: 'POST',
        workspaceId,
        body: JSON.stringify({
          eventId,
          credits,
        }),
      },
    );
  },

  inviteMember(workspaceId: string, email: string, role: 'admin' | 'operator' | 'viewer') {
    return request<{ member?: WorkspaceMember; invite?: WorkspaceInvite }>(
      `/api/workspaces/${workspaceId}/invites`,
      {
        method: 'POST',
        workspaceId,
        body: JSON.stringify({ email, role }),
      },
    );
  },

  updateMemberRole(workspaceId: string, memberId: string, role: WorkspaceRole) {
    return request<{ member: WorkspaceMember }>(
      `/api/workspaces/${workspaceId}/members/${memberId}/role`,
      {
        method: 'PATCH',
        workspaceId,
        body: JSON.stringify({ role }),
      },
    );
  },

  getAnalytics(
    workspaceId: string,
    range: AnalyticsRange,
    from?: string,
    to?: string,
  ) {
    const qs = new URLSearchParams({ range });
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    return request<WorkspaceAnalyticsReport>(
      `/api/workspaces/${workspaceId}/analytics?${qs.toString()}`,
      { workspaceId },
    );
  },

  grantInternalCredits(
    workspaceId: string,
    credits: number,
    reason: string,
    idempotencyKey: string,
  ) {
    return request<{ ok: boolean; duplicate: boolean; newBalance: number }>(
      `/api/workspaces/${workspaceId}/billing/internal-grant`,
      {
        method: 'POST',
        workspaceId,
        body: JSON.stringify({ credits, reason, idempotencyKey }),
      },
    );
  },

  updatePolicy(workspaceId: string, policy: Partial<WorkspacePolicyConfig>) {
    return request<{ workspace: Workspace }>(`/api/workspaces/${workspaceId}/policy`, {
      method: 'PATCH',
      workspaceId,
      body: JSON.stringify(policy),
    });
  },
};
