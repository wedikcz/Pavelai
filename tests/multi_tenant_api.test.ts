import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

process.env.PAVELAI_DB_PATH = '.data/pavelai-test-db.json';

import { createApp } from '../server.ts';
import { computeWebhookSignature } from '../server/lib/billing.ts';
import { store } from '../server/lib/store.ts';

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
    fs.rmSync(path.resolve(process.cwd(), '.data/pavelai-test-db.json'), { force: true });
  }
}

test('Multi-tenant isolation, RBAC, Mission DAG, Self-Healing, and Webhook idempotency', async () => {
  await withServer(async (baseUrl) => {
    // 1. Unauthenticated access must fail with 401
    const unauth = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/overview`);
    assert.equal(unauth.status, 401);

    // 2. Register Tenant B and verify isolation from Tenant A (ws_pavelai_core)
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tenantb@example.cz',
        name: 'Tenant B Owner',
        password: 'StrongPassword123!',
        workspaceName: 'Izolovaný Tenant B',
      }),
    });
    assert.equal(regRes.status, 201);
    const regData = (await regRes.json()) as { token: string; activeWorkspaceId: string };
    assert.ok(regData.token);
    assert.notEqual(regData.activeWorkspaceId, 'ws_pavelai_core');

    const crossTenantRead = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/overview`, {
      headers: { Authorization: `Bearer ${regData.token}` },
    });
    assert.equal(crossTenantRead.status, 403);

    // 3. Viewer role RBAC check on ws_pavelai_core
    const viewerLogin = await fetch(`${baseUrl}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'auditor@pavelai.cz' }),
    });
    assert.equal(viewerLogin.status, 200);
    const viewerData = (await viewerLogin.json()) as { token: string };

    const viewerOverview = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/overview`, {
      headers: { Authorization: `Bearer ${viewerData.token}` },
    });
    assert.equal(viewerOverview.status, 200);

    const viewerCreateMission = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/missions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${viewerData.token}`,
      },
      body: JSON.stringify({
        title: 'Nepovolená mise',
        objective: 'Pozorovatel nesmí vytvořit misi',
        networkScope: 'offline',
        provider: 'deterministic_fallback',
        budgetCredits: 25,
      }),
    });
    assert.equal(viewerCreateMission.status, 403);

    // 4. Owner creates mission with simulated fault -> pauses at T3 approval -> approve -> self-healed & sealed
    const ownerLogin = await fetch(`${baseUrl}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'architekt@pavelai.cz' }),
    });
    const ownerData = (await ownerLogin.json()) as { token: string };

    const createRes = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/missions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerData.token}`,
      },
      body: JSON.stringify({
        title: 'Integrační self-healing test',
        objective: 'Ověřit celý průběh Task DAG a následný export reportu',
        networkScope: 'offline',
        provider: 'deterministic_fallback',
        budgetCredits: 50,
        simulateFault: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const createdMission = (await createRes.json()) as {
      mission: { id: string; status: string };
      tasks: Array<{ status: string }>;
    };
    assert.equal(createdMission.mission.status, 'awaiting_approval');
    assert.ok(createdMission.tasks.some((t) => t.status === 'healed'));

    // Fetch overview to locate the pending approval for this mission
    const ovRes = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/overview`, {
      headers: { Authorization: `Bearer ${ownerData.token}` },
    });
    const ov = (await ovRes.json()) as {
      approvals: Array<{ id: string; missionId: string; status: string }>;
    };
    const pendingApproval = ov.approvals.find(
      (a) => a.missionId === createdMission.mission.id && a.status === 'pending',
    );
    assert.ok(pendingApproval);

    const approveRes = await fetch(
      `${baseUrl}/api/workspaces/ws_pavelai_core/approvals/${pendingApproval.id}/decide`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerData.token}`,
        },
        body: JSON.stringify({ decision: 'approved', note: 'Schváleno v testu' }),
      },
    );
    assert.equal(approveRes.status, 200);
    const approvedPayload = (await approveRes.json()) as {
      mission: { status: string; lastSeq: number };
    };
    assert.equal(approvedPayload.mission.status, 'completed');
    assert.ok(approvedPayload.mission.lastSeq >= 8);

    // Export markdown audit report
    const exportRes = await fetch(
      `${baseUrl}/api/workspaces/ws_pavelai_core/missions/${createdMission.mission.id}/export?format=markdown`,
      {
        headers: { Authorization: `Bearer ${ownerData.token}` },
      },
    );
    assert.equal(exportRes.status, 200);
    const exportMd = await exportRes.text();
    assert.ok(exportMd.includes('Auditní a důkazní report'));
    assert.ok(exportMd.includes('Integrační self-healing test'));

    // 5. Billing webhook requires secret & HMAC-SHA256 signature; authenticated test-webhook verifies idempotency
    const prevWebhookSecret = process.env.BILLING_WEBHOOK_SECRET;
    delete process.env.BILLING_WEBHOOK_SECRET;
    try {
      const unsignedNoSecret = await fetch(`${baseUrl}/api/webhooks/billing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'wh_test_evt_999',
          workspaceId: 'ws_pavelai_core',
          credits: 150,
        }),
      });
      assert.equal(unsignedNoSecret.status, 503);

      process.env.BILLING_WEBHOOK_SECRET = 'test-webhook-secret-key';
      const bodyStr = JSON.stringify({
        eventId: 'wh_test_evt_999',
        workspaceId: 'ws_pavelai_core',
        credits: 150,
      });

      const badSig = await fetch(`${baseUrl}/api/webhooks/billing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-pavelai-signature': 'sha256=invalid',
        },
        body: bodyStr,
      });
      assert.equal(badSig.status, 401);

      const sig = `sha256=${computeWebhookSignature(bodyStr, process.env.BILLING_WEBHOOK_SECRET)}`;
      const wh1 = await fetch(`${baseUrl}/api/webhooks/billing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pavelai-signature': sig },
        body: bodyStr,
      });
      assert.equal(wh1.status, 200);
      const wh1Json = (await wh1.json()) as { duplicate: boolean; newBalance: number };
      assert.equal(wh1Json.duplicate, false);

      const wh2 = await fetch(`${baseUrl}/api/webhooks/billing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pavelai-signature': sig },
        body: bodyStr,
      });
      assert.equal(wh2.status, 200);
      const wh2Json = (await wh2.json()) as { duplicate: boolean; newBalance: number };
      assert.equal(wh2Json.duplicate, true);
      assert.equal(wh2Json.newBalance, wh1Json.newBalance);

      // Authenticated local-first webhook idempotency test endpoint
      const localWh = await fetch(
        `${baseUrl}/api/workspaces/ws_pavelai_core/billing/test-webhook`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerData.token}`,
          },
          body: JSON.stringify({ eventId: 'local_wh_1', credits: 100 }),
        },
      );
      assert.equal(localWh.status, 200);
      const localWhJson = (await localWh.json()) as { duplicate: boolean; newBalance: number };
      assert.equal(localWhJson.duplicate, false);
      assert.equal(localWhJson.newBalance, wh1Json.newBalance + 100);
    } finally {
      if (prevWebhookSecret === undefined) {
        delete process.env.BILLING_WEBHOOK_SECRET;
      } else {
        process.env.BILLING_WEBHOOK_SECRET = prevWebhookSecret;
      }
    }
  });
});
