import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

process.env.PAVELAI_DB_PATH = '.data/pavelai-intent-test-db.json';

import {
  classifyPromptNeedsDeployment,
  deriveMissionTitle,
  detectSuggestedTargetUrl,
  getCurrentStageHint,
  getHumanMissionStatusLabel,
} from '../server/lib/intent.ts';
import { createApp } from '../server.ts';
import { store } from '../server/lib/store.ts';
import type { Mission, MissionTask } from '../src/shared/types.ts';

test('deriveMissionTitle and intent classifiers parse natural language prompts cleanly', () => {
  const shortTitle = deriveMissionTitle('  Zkontrolovat API bránu. Další detaily následují.');
  assert.equal(shortTitle, 'Zkontrolovat API bránu');

  const longTitle = deriveMissionTitle(
    'Navrhni kompletní zabezpečení produkčního mikroservisního ekosystému s důrazem na nulovou důvěru a rotaci klíčů',
  );
  assert.ok(longTitle.length <= 70);
  assert.ok(longTitle.endsWith('…'));

  assert.equal(classifyPromptNeedsDeployment('Připrav produkční nasazení nové verze API'), true);
  assert.equal(classifyPromptNeedsDeployment('Analyzuj logy v offline režimu'), false);

  assert.equal(
    detectSuggestedTargetUrl('Zkontroluj repozitář https://api.github.com/repos/pavelai/studio.'),
    'https://api.github.com/repos/pavelai/studio',
  );
  assert.equal(detectSuggestedTargetUrl('Bez externího URL'), undefined);
});

test('Human status labels and stage hints reflect mission state accurately', () => {
  const mission: Mission = {
    id: 'mis_1',
    workspaceId: 'ws_1',
    title: 'Test',
    objective: 'Test objective',
    status: 'awaiting_approval',
    networkScope: 'offline',
    provider: 'deterministic_fallback',
    budgetCredits: 30,
    spentCredits: 10,
    promptTokens: 100,
    completionTokens: 200,
    lastSeq: 3,
    createdByUserId: 'usr_1',
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
  const tasks: MissionTask[] = [
    {
      id: 'tsk_1',
      missionId: 'mis_1',
      workspaceId: 'ws_1',
      key: 'step_4',
      title: 'Schválená změna produkčního nasazení',
      toolName: 'production_deploy_release',
      tier: 'T4',
      targetResource: 'prod-release:core',
      dependsOn: [],
      status: 'awaiting_approval',
      creditCost: 12,
      promptTokens: 0,
      completionTokens: 0,
      healingAttempts: 0,
    },
  ];

  assert.equal(getHumanMissionStatusLabel('running'), 'Probíhá validace');
  assert.equal(getHumanMissionStatusLabel('awaiting_approval'), 'Čeká na schválení');
  assert.equal(getHumanMissionStatusLabel('completed'), 'Dokončeno');
  assert.ok(getCurrentStageHint(mission, tasks).includes('prod-release:core'));
});

test('Natural-language chat mission and quick brief derive titles & return human summary', async () => {
  store.resetForTests();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'architekt@pavelai.cz' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };

    // Send a single natural-language prompt without title/budget/scope
    const missionRes = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/missions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        objective: 'Připrav produkční nasazení kontrolní brány a zkontroluj politiku.',
      }),
    });
    assert.equal(missionRes.status, 201);
    const missionPayload = (await missionRes.json()) as {
      mission: Mission;
      tasks: MissionTask[];
    };
    assert.ok(missionPayload.mission.title.includes('Připrav produkční nasazení'));
    assert.equal(missionPayload.mission.status, 'awaiting_approval');
    assert.ok(missionPayload.mission.assistantSummary);
    assert.ok(missionPayload.tasks.some((t) => t.tier === 'T4'));

    // Quick brief without title
    const briefRes = await fetch(`${baseUrl}/api/workspaces/ws_pavelai_core/briefs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        prompt: 'Navrhni krátké shrnutí ochrany před SSRF útoky.',
      }),
    });
    assert.equal(briefRes.status, 201);
    const briefPayload = (await briefRes.json()) as {
      brief: { title: string; summary: string; providerUsed: string };
    };
    assert.ok(briefPayload.brief.title.length >= 3);
    assert.ok(briefPayload.brief.summary.length > 10);
    assert.equal(briefPayload.brief.providerUsed, 'deterministic_fallback');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    fs.rmSync(path.resolve(process.cwd(), '.data/pavelai-intent-test-db.json'), { force: true });
  }
});
