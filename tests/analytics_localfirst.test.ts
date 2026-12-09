import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

process.env.PAVELAI_DB_PATH = '.data/pavelai-test-analytics-db.json';

import { createApp } from '../server.ts';
import { generateBriefWithGateway } from '../server/lib/aiGateway.ts';
import { computeWorkspaceAnalytics, resolveAnalyticsRange } from '../server/lib/analytics.ts';
import { createSeedDatabase, store } from '../server/lib/store.ts';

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
    fs.rmSync(path.resolve(process.cwd(), '.data/pavelai-test-analytics-db.json'), {
      force: true,
    });
  }
}

test('Analytics range resolver validates custom dates and computes 24h vs 30d buckets', () => {
  const invalid = resolveAnalyticsRange('custom', '2026-12-10', '2026-12-01');
  assert.equal(invalid.ok, false);

  const db = createSeedDatabase();
  const bounds24 = resolveAnalyticsRange('24h');
  const bounds30 = resolveAnalyticsRange('30d');
  assert.equal(bounds24.ok, true);
  assert.equal(bounds30.ok, true);

  if (bounds24.ok && bounds30.ok) {
    const rep24 = computeWorkspaceAnalytics(db, 'ws_pavelai_core', bounds24.bounds);
    const rep30 = computeWorkspaceAnalytics(db, 'ws_pavelai_core', bounds30.bounds);

    assert.ok(rep30.summary.totalMissions >= rep24.summary.totalMissions);
    assert.ok(rep30.summary.totalTokens > 0);
    assert.ok(rep30.summary.missionSuccessRate > 0);
    assert.ok(rep30.dailySeries.length >= 1);
    assert.ok(rep30.providerBreakdown.length >= 1);

    // Tenant B has zero missions in seed data -> empty series
    const repB = computeWorkspaceAnalytics(db, 'ws_sandbox_edge', bounds30.bounds);
    assert.equal(repB.summary.totalMissions, 0);
    assert.equal(repB.summary.creditsConsumed, 0);
  }
});

test('Zero-API-Key gateway operates cleanly without external keys and records tokens', async () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const prevLocal = process.env.LOCAL_LLM_BASE_URL;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.LOCAL_LLM_BASE_URL;

  try {
    const res = await generateBriefWithGateway({
      title: 'Zero-Key lokální brief',
      prompt: 'Navrhni lokální workflow bez placených klíčů.',
      provider: 'openai',
      workspaceName: 'PavelAI Core Lab',
      localFirstMode: true,
    });
    assert.equal(res.providerUsed, 'deterministic_fallback');
    assert.equal(res.fallbackUsed, true);
    assert.ok(res.promptTokens > 0);
    assert.ok(res.completionTokens > 0);
    assert.ok(res.architectureNotes.length >= 3);
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevOpenAi !== undefined) process.env.OPENAI_API_KEY = prevOpenAi;
    if (prevLocal !== undefined) process.env.LOCAL_LLM_BASE_URL = prevLocal;
  }
});

test('HTTP integration: healthcheck, analytics tenant isolation, and internal credit grant RBAC', async () => {
  await withServer(async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      status: string;
      localFirstMode: boolean;
      billingMode: string;
    };
    assert.equal(health.status, 'ok');
    assert.equal(typeof health.localFirstMode, 'boolean');
    assert.ok(['local_internal_ledger', 'stripe_webhook'].includes(health.billingMode));

    // Owner login
    const ownerRes = await fetch(`${baseUrl}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'architekt@pavelai.cz' }),
    });
    const owner = (await ownerRes.json()) as { token: string };

    // Analytics endpoint returns valid aggregated metrics
    const anRes = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/analytics?range=7d`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(anRes.status, 200);
    const anJson = (await anRes.json()) as {
      workspaceId: string;
      summary: { totalMissions: number; totalTokens: number; selfHealedTasks: number };
    };
    assert.equal(anJson.workspaceId, 'ws_pavelai_core');
    assert.ok(anJson.summary.totalMissions >= 2);
    assert.ok(anJson.summary.totalTokens > 0);
    assert.ok(anJson.summary.selfHealedTasks >= 1);

    // Invalid custom date range returns 400
    const badRange = await fetch(
      `${baseUrl}/api/workspaces/ws_pavelai_core/analytics?range=custom&from=2026-12-10&to=2026-12-01`,
      { headers: { Authorization: `Bearer ${owner.token}` } },
    );
    assert.equal(badRange.status, 400);

    // Operator cannot grant internal credits (RBAC billing:manage required)
    const opRes = await fetch(`${baseUrl}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'operator@pavelai.cz' }),
    });
    const op = (await opRes.json()) as { token: string };

    const opGrant = await fetch(
      `${baseUrl}/api/workspaces/ws_pavelai_core/billing/internal-grant`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${op.token}`,
        },
        body: JSON.stringify({
          credits: 500,
          reason: 'Neoprávněné navýšení',
          idempotencyKey: 'op_grant_denied_1',
        }),
      },
    );
    assert.equal(opGrant.status, 403);

    // Owner grants internal credits idempotently
    const ownerGrant1 = await fetch(
      `${baseUrl}/api/workspaces/ws_pavelai_core/billing/internal-grant`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.token}`,
        },
        body: JSON.stringify({
          credits: 300,
          reason: 'Lokální sprint alokace',
          idempotencyKey: 'owner_grant_idemp_1',
        }),
      },
    );
    assert.equal(ownerGrant1.status, 200);
    const g1 = (await ownerGrant1.json()) as { duplicate: boolean; newBalance: number };
    assert.equal(g1.duplicate, false);

    const ownerGrant2 = await fetch(
      `${baseUrl}/api/workspaces/ws_pavelai_core/billing/internal-grant`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.token}`,
        },
        body: JSON.stringify({
          credits: 300,
          reason: 'Lokální sprint alokace',
          idempotencyKey: 'owner_grant_idemp_1',
        }),
      },
    );
    assert.equal(ownerGrant2.status, 200);
    const g2 = (await ownerGrant2.json()) as { duplicate: boolean; newBalance: number };
    assert.equal(g2.duplicate, true);
    assert.equal(g2.newBalance, g1.newBalance);

    // Cross-tenant isolation check on analytics
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'isolated@example.cz',
        name: 'Isolated User',
        password: 'StrongPassword123!',
      }),
    });
    const reg = (await regRes.json()) as { token: string };
    const crossAnalytics = await fetch(
      `${baseUrl}/api/workspaces/ws_pavelai_core/analytics?range=30d`,
      { headers: { Authorization: `Bearer ${reg.token}` } },
    );
    assert.equal(crossAnalytics.status, 403);
  });
});
