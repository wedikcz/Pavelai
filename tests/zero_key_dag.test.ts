import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

process.env.PAVELAI_DB_PATH = '.data/pavelai-test-zerokey-db.json';

import { createApp } from '../server.ts';
import { generateBriefWithGateway, getProviderAvailability } from '../server/lib/aiGateway.ts';
import { advanceMissionDag, createMissionWithDag } from '../server/lib/orchestrator.ts';
import { createSeedDatabase, store } from '../server/lib/store.ts';
import type { AiProviderId } from '../src/shared/types.ts';

const API_KEY_ENV_VARS = [
  'GEMINI_API_KEY',
  'OPENROUTER_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'STRIPE_SECRET_KEY',
  'BILLING_WEBHOOK_SECRET',
  'RESEND_API_KEY',
  'LOCAL_LLM_BASE_URL',
] as const;

function withNoApiKeys<T>(fn: () => Promise<T>): Promise<T> {
  const backup: Record<string, string | undefined> = {};
  for (const key of API_KEY_ENV_VARS) {
    backup[key] = process.env[key];
    delete process.env[key];
  }
  return fn().finally(() => {
    for (const key of API_KEY_ENV_VARS) {
      if (backup[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = backup[key];
      }
    }
  });
}

async function withServer(run: (baseUrl: string) => Promise<void>) {
  store.resetForTests();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    fs.rmSync(path.resolve(process.cwd(), '.data/pavelai-test-zerokey-db.json'), { force: true });
  }
}

test('Deterministic local Task DAG executes complete T0->T4->SHA-256 lifecycle with ZERO API keys', async () => {
  await withNoApiKeys(async () => {
    const providers = getProviderAvailability();
    const deterministic = providers.find((p) => p.id === 'deterministic_fallback');
    assert.ok(deterministic?.configured);

    for (const extId of ['gemini', 'openrouter', 'openai', 'anthropic', 'local_ollama'] as const) {
      const ext = providers.find((p) => p.id === extId);
      assert.equal(ext?.configured, false, `${extId} should report unconfigured when keys are removed`);
    }

    const db = createSeedDatabase();
    const ws = db.workspaces.find((w) => w.id === 'ws_pavelai_core')!;
    const balanceBefore = ws.creditBalance;

    // Enable strict T2 approval to verify T2 + T4 approval gates sequentially
    ws.policy.strictT2Approval = true;

    const { mission } = createMissionWithDag({
      db,
      workspace: ws,
      userId: 'usr_demo_owner',
      userEmail: 'architekt@pavelai.cz',
      title: 'Zero-Key deterministický DAG test',
      objective: 'Ověřit plný běh lokálního Task DAG bez externích API klíčů.',
      networkScope: 'allowlist',
      provider: 'openai',
      budgetCredits: 60,
      targetUrl: 'https://api.github.com/repos/pavelai/studio',
      requireDeploymentStep: true,
      simulateFault: true,
    });

    // Step 1 (T0) completes automatically; Step 2 (T2) pauses because strictT2Approval=true
    let progress = advanceMissionDag(db, ws, mission, 'architekt@pavelai.cz');
    assert.equal(progress.mission.status, 'awaiting_approval');
    const t2Approval = db.approvals.find(
      (a) => a.missionId === mission.id && a.tier === 'T2' && a.status === 'pending',
    );
    assert.ok(t2Approval, 'Expected T2 step to pause for human approval under strictT2Approval');

    t2Approval.status = 'approved';
    t2Approval.decidedByUserId = 'usr_demo_owner';
    t2Approval.decidedAt = new Date().toISOString();

    // After T2 approval: T2 self-heals fault, T1 evidence completes, T4 deployment pauses
    progress = advanceMissionDag(db, ws, mission, 'architekt@pavelai.cz');
    assert.equal(progress.mission.status, 'awaiting_approval');
    const t4Approval = db.approvals.find(
      (a) => a.missionId === mission.id && a.tier === 'T4' && a.status === 'pending',
    );
    assert.ok(t4Approval, 'Expected T4 step to pause for human approval');

    t4Approval.status = 'approved';
    t4Approval.decidedByUserId = 'usr_demo_owner';
    t4Approval.decidedAt = new Date().toISOString();

    // After T4 approval: T4 + T1 SHA-256 seal complete the mission
    progress = advanceMissionDag(db, ws, mission, 'architekt@pavelai.cz');
    assert.equal(progress.mission.status, 'completed');
    assert.equal(
      progress.tasks.every((t) => t.status === 'completed' || t.status === 'healed'),
      true,
    );

    const artifact = db.artifacts.find((a) => a.missionId === mission.id);
    assert.ok(artifact);
    assert.match(artifact.sha256, /^[0-9a-f]{64}$/);
    assert.equal(ws.creditBalance, balanceBefore - mission.spentCredits);

    // Verify all external AI providers gracefully replace missing API keys with deterministic local output
    const allProviders: AiProviderId[] = [
      'deterministic_fallback',
      'local_ollama',
      'gemini',
      'openrouter',
      'openai',
      'anthropic',
    ];
    for (const provider of allProviders) {
      const brief = await generateBriefWithGateway({
        title: `Test ${provider}`,
        prompt: 'Navrhni lokální workflow bez API klíčů.',
        provider,
        workspaceName: ws.name,
        localFirstMode: true,
      });
      assert.equal(brief.providerUsed, 'deterministic_fallback');
      assert.equal(brief.modelName, 'pavelai-deterministic-architect-v1');
      assert.ok(brief.summary.length > 20);
    }
  });
});

test('Security audit PoC: demo allowlist, invite hijack prevention, owner escalation guard & T2-T4 RBAC', async () => {
  await withNoApiKeys(async () => {
    await withServer(async (baseUrl) => {
      // 1. Register a real user; try to hijack pending admin invite (secops@pavelai.cz) without inviteToken
      const hijackRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'secops@pavelai.cz',
          name: 'Attempted Hijacker',
          password: 'StrongPassword123!',
          workspaceName: 'Own Isolated Workspace',
        }),
      });
      assert.equal(hijackRes.status, 201);
      const hijackData = (await hijackRes.json()) as { token: string };

      const coreAccessAfterHijack = await fetch(
        `${baseUrl}/api/workspaces/ws_pavelai_core/overview`,
        { headers: { Authorization: `Bearer ${hijackData.token}` } },
      );
      assert.equal(
        coreAccessAfterHijack.status,
        403,
        'Registering an invited email without inviteToken must not grant workspace access',
      );

      // 2. Demo endpoint must reject non-demo registered emails
      const demoImpersonate = await fetch(`${baseUrl}/api/auth/demo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'secops@pavelai.cz' }),
      });
      assert.equal(demoImpersonate.status, 403);

      // 3. Cross-tenant approval IDOR & viewer RBAC check on T4 approval
      const ownerRes = await fetch(`${baseUrl}/api/auth/demo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'architekt@pavelai.cz' }),
      });
      const owner = (await ownerRes.json()) as { token: string };

      const ovRes = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/overview`, {
        headers: { Authorization: `Bearer ${owner.token}` },
      });
      const ov = (await ovRes.json()) as {
        approvals: Array<{ id: string; status: string; tier: string }>;
        members: Array<{ id: string; role: string }>;
      };
      const pendingT4 = ov.approvals.find((a) => a.status === 'pending' && a.tier === 'T4');
      assert.ok(pendingT4);

      const viewerRes = await fetch(`${baseUrl}/api/auth/demo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'auditor@pavelai.cz' }),
      });
      const viewer = (await viewerRes.json()) as { token: string };

      const viewerApprove = await fetch(
        `${baseUrl}/api/workspaces/ws_pavelai_core/approvals/${pendingT4.id}/decide`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${viewer.token}`,
          },
          body: JSON.stringify({ decision: 'approved' }),
        },
      );
      assert.equal(viewerApprove.status, 403);

      const crossTenantApprove = await fetch(
        `${baseUrl}/api/workspaces/ws_pavelai_core/approvals/${pendingT4.id}/decide`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hijackData.token}`,
          },
          body: JSON.stringify({ decision: 'approved' }),
        },
      );
      assert.equal(crossTenantApprove.status, 403);

      // 4. Promote operator -> admin as owner, then verify admin CANNOT escalate self to owner
      const operatorMember = ov.members.find((m) => m.role === 'operator');
      assert.ok(operatorMember);

      const promoteToAdmin = await fetch(
        `${baseUrl}/api/workspaces/ws_pavelai_core/members/${operatorMember.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${owner.token}`,
          },
          body: JSON.stringify({ role: 'admin' }),
        },
      );
      assert.equal(promoteToAdmin.status, 200);

      const opLoginRes = await fetch(`${baseUrl}/api/auth/demo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'operator@pavelai.cz' }),
      });
      const promotedAdmin = (await opLoginRes.json()) as { token: string };

      const escalateToOwner = await fetch(
        `${baseUrl}/api/workspaces/ws_pavelai_core/members/${operatorMember.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${promotedAdmin.token}`,
          },
          body: JSON.stringify({ role: 'owner' }),
        },
      );
      assert.equal(escalateToOwner.status, 403);
    });
  });
});
