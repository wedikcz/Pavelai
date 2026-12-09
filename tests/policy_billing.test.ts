import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCreditMutation,
  computeWebhookSignature,
  verifyWebhookSignature,
} from '../server/lib/billing.ts';
import {
  evaluateToolPolicy,
  hasPermission,
  validateSafeExternalUrl,
} from '../server/lib/policy.ts';
import type { CreditLedgerEntry, Workspace } from '../src/shared/types.ts';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_test_1',
    name: 'Test Workspace',
    slug: 'test-workspace',
    plan: 'pro',
    creditBalance: 100,
    monthlyCreditQuota: 2500,
    policy: {
      strictT2Approval: false,
      defaultNetworkScope: 'allowlist',
      allowlistedHosts: ['api.github.com'],
      killSwitchActive: false,
      preferredProvider: 'gemini',
      localFirstMode: true,
      localLlmModel: 'qwen2.5-coder:14b',
    },
    createdByUserId: 'usr_1',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('Zero-Trust Policy Engine denies unknown tools and kill-switch overrides', () => {
  const ws = makeWorkspace();
  const unknownRes = evaluateToolPolicy({
    toolName: 'arbitrary_shell_exec',
    networkScope: 'open',
    policyConfig: ws.policy,
    remainingMissionBudget: 50,
    workspaceCreditBalance: 100,
  });
  assert.equal(unknownRes.verdict, 'deny');

  ws.policy.killSwitchActive = true;
  const killedRes = evaluateToolPolicy({
    toolName: 'workspace_context_scan',
    networkScope: 'offline',
    policyConfig: ws.policy,
    remainingMissionBudget: 50,
    workspaceCreditBalance: 100,
  });
  assert.equal(killedRes.verdict, 'deny');
});

test('SSRF Guard blocks private, loopback, and metadata addresses even in open scope', () => {
  const blockedUrls = [
    'http://127.0.0.1:8080/admin',
    'http://localhost:3000/api/health',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.1.50/internal',
    'http://10.0.0.5/secret',
    'http://[::ffff:127.0.0.1]/admin',
    'http://[::ffff:169.254.169.254]/latest/meta-data/',
    'http://[::]/',
    'file:///etc/passwd',
  ];

  for (const url of blockedUrls) {
    const check = validateSafeExternalUrl(url, 'open', []);
    assert.equal(check.allowed, false, `Expected ${url} to be blocked`);
  }

  const unlisted = validateSafeExternalUrl('https://evil.example.com/hook', 'allowlist', [
    'api.github.com',
  ]);
  assert.equal(unlisted.allowed, false);

  const allowed = validateSafeExternalUrl('https://api.github.com/repos/a/b', 'allowlist', [
    'api.github.com',
  ]);
  assert.equal(allowed.allowed, true);
});

test('T3 and T4 actions require human approval bound to target until approved', () => {
  const ws = makeWorkspace();
  const pending = evaluateToolPolicy({
    toolName: 'production_deploy_release',
    networkScope: 'allowlist',
    policyConfig: ws.policy,
    targetUrl: 'https://api.github.com/deployments',
    targetResource: 'prod-release:test',
    remainingMissionBudget: 50,
    workspaceCreditBalance: 100,
    alreadyApprovedForTarget: false,
  });
  assert.equal(pending.verdict, 'require_approval');
  assert.equal(pending.tier, 'T4');

  const approved = evaluateToolPolicy({
    toolName: 'production_deploy_release',
    networkScope: 'allowlist',
    policyConfig: ws.policy,
    targetUrl: 'https://api.github.com/deployments',
    targetResource: 'prod-release:test',
    remainingMissionBudget: 50,
    workspaceCreditBalance: 100,
    alreadyApprovedForTarget: true,
  });
  assert.equal(approved.verdict, 'allow');

  // T2 strictT2Approval toggle
  const t2Normal = evaluateToolPolicy({
    toolName: 'external_gateway_fetch',
    networkScope: 'allowlist',
    policyConfig: ws.policy,
    targetUrl: 'https://api.github.com/repos/test',
    targetResource: 'https://api.github.com/repos/test',
    remainingMissionBudget: 50,
    workspaceCreditBalance: 100,
  });
  assert.equal(t2Normal.tier, 'T2');
  assert.equal(t2Normal.verdict, 'allow');

  ws.policy.strictT2Approval = true;
  const t2StrictPending = evaluateToolPolicy({
    toolName: 'external_gateway_fetch',
    networkScope: 'allowlist',
    policyConfig: ws.policy,
    targetUrl: 'https://api.github.com/repos/test',
    targetResource: 'https://api.github.com/repos/test',
    remainingMissionBudget: 50,
    workspaceCreditBalance: 100,
    alreadyApprovedForTarget: false,
  });
  assert.equal(t2StrictPending.tier, 'T2');
  assert.equal(t2StrictPending.verdict, 'require_approval');

  const t2StrictApproved = evaluateToolPolicy({
    toolName: 'external_gateway_fetch',
    networkScope: 'allowlist',
    policyConfig: ws.policy,
    targetUrl: 'https://api.github.com/repos/test',
    targetResource: 'https://api.github.com/repos/test',
    remainingMissionBudget: 50,
    workspaceCreditBalance: 100,
    alreadyApprovedForTarget: true,
  });
  assert.equal(t2StrictApproved.verdict, 'allow');
});

test('RBAC permission matrix restricts viewer and allows operator/admin/owner', () => {
  assert.equal(hasPermission('viewer', 'mission:read'), true);
  assert.equal(hasPermission('viewer', 'mission:create'), false);
  assert.equal(hasPermission('viewer', 'approval:decide'), false);
  assert.equal(hasPermission('operator', 'approval:decide'), true);
  assert.equal(hasPermission('operator', 'billing:manage'), false);
  assert.equal(hasPermission('admin', 'billing:manage'), true);
  assert.equal(hasPermission('owner', 'workspace:delete'), true);
});

test('Credit ledger prevents double-debit via idempotencyKey and blocks negative balance', () => {
  const ws = makeWorkspace({ creditBalance: 20 });
  const ledger: CreditLedgerEntry[] = [];

  const first = applyCreditMutation({
    workspace: ws,
    ledger,
    idempotencyKey: 'key_charge_1',
    type: 'mission_spend',
    delta: -12,
    description: 'Krok 1',
    referenceId: 'tsk_1',
    actorUserId: 'usr_1',
  });
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);
  assert.equal(ws.creditBalance, 8);

  const duplicate = applyCreditMutation({
    workspace: ws,
    ledger,
    idempotencyKey: 'key_charge_1',
    type: 'mission_spend',
    delta: -12,
    description: 'Krok 1',
    referenceId: 'tsk_1',
    actorUserId: 'usr_1',
  });
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(ws.creditBalance, 8);
  assert.equal(ledger.length, 1);

  const overdraft = applyCreditMutation({
    workspace: ws,
    ledger,
    idempotencyKey: 'key_charge_2',
    type: 'mission_spend',
    delta: -10,
    description: 'Překročení',
    referenceId: 'tsk_2',
    actorUserId: 'usr_1',
  });
  assert.equal(overdraft.ok, false);
  assert.equal(ws.creditBalance, 8);
});

test('Webhook HMAC-SHA256 verification validates signature securely', () => {
  const payload = JSON.stringify({ eventId: 'evt_1', workspaceId: 'ws_1', credits: 100 });
  const secret = 'super-secret-webhook-key';
  const sig = computeWebhookSignature(payload, secret);

  assert.equal(verifyWebhookSignature(payload, `sha256=${sig}`, secret), true);
  assert.equal(verifyWebhookSignature(payload, 'sha256=deadbeef', secret), false);
  assert.equal(verifyWebhookSignature(`${payload} `, `sha256=${sig}`, secret), false);
});
