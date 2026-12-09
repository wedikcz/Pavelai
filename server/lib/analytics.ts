import type {
  AiProviderId,
  AnalyticsDailyBucket,
  AnalyticsProviderStat,
  AnalyticsRange,
  StudioDatabase,
  WorkspaceAnalyticsReport,
} from '../../src/shared/types.ts';

export interface AnalyticsRangeBounds {
  range: AnalyticsRange;
  fromMs: number;
  toMs: number;
  fromIso: string;
  toIso: string;
}

export function resolveAnalyticsRange(
  range: AnalyticsRange,
  customFrom?: string,
  customTo?: string,
  nowMs: number = Date.now(),
): { ok: true; bounds: AnalyticsRangeBounds } | { ok: false; error: string } {
  if (range === 'custom') {
    if (!customFrom || !customTo) {
      return {
        ok: false,
        error: 'Pro vlastní časový rozsah je nutné zadat počáteční i koncové datum.',
      };
    }
    const fromParsed = Date.parse(customFrom);
    const toParsed = Date.parse(customTo);
    if (Number.isNaN(fromParsed) || Number.isNaN(toParsed)) {
      return { ok: false, error: 'Neplatný formát data v časovém rozsahu.' };
    }
    // Include full end day if date-only string YYYY-MM-DD was provided
    const endAdjusted =
      /^\d{4}-\d{2}-\d{2}$/.test(customTo) ? toParsed + 86_399_999 : toParsed;
    if (fromParsed > endAdjusted) {
      return {
        ok: false,
        error: 'Počáteční datum nesmí být pozdější než koncové datum.',
      };
    }
    return {
      ok: true,
      bounds: {
        range,
        fromMs: fromParsed,
        toMs: endAdjusted,
        fromIso: new Date(fromParsed).toISOString(),
        toIso: new Date(endAdjusted).toISOString(),
      },
    };
  }

  const durationMap: Record<Exclude<AnalyticsRange, 'custom'>, number> = {
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
    '90d': 90 * 24 * 60 * 60 * 1000,
  };

  const fromMs = nowMs - durationMap[range];
  return {
    ok: true,
    bounds: {
      range,
      fromMs,
      toMs: nowMs,
      fromIso: new Date(fromMs).toISOString(),
      toIso: new Date(nowMs).toISOString(),
    },
  };
}

function toBucketKey(isoDate: string, hourly: boolean): { key: string; label: string } {
  const date = new Date(isoDate);
  if (hourly) {
    const hour = String(date.getUTCHours()).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    return {
      key: `${date.toISOString().slice(0, 13)}`,
      label: `${day}.${month}. ${hour}:00`,
    };
  }
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return {
    key: isoDate.slice(0, 10),
    label: `${day}.${month}.`,
  };
}

export function computeWorkspaceAnalytics(
  db: StudioDatabase,
  workspaceId: string,
  bounds: AnalyticsRangeBounds,
): WorkspaceAnalyticsReport {
  const inBounds = (iso: string): boolean => {
    const t = Date.parse(iso);
    return !Number.isNaN(t) && t >= bounds.fromMs && t <= bounds.toMs;
  };

  const missions = db.missions.filter(
    (m) => m.workspaceId === workspaceId && inBounds(m.createdAt),
  );
  const missionIds = new Set(missions.map((m) => m.id));
  const tasks = db.tasks.filter(
    (t) => t.workspaceId === workspaceId && missionIds.has(t.missionId),
  );
  const briefs = db.briefs.filter(
    (b) => b.workspaceId === workspaceId && inBounds(b.createdAt),
  );
  const ledger = db.ledger.filter(
    (l) => l.workspaceId === workspaceId && inBounds(l.createdAt),
  );

  const completedMissions = missions.filter((m) => m.status === 'completed').length;
  const failedMissions = missions.filter(
    (m) => m.status === 'failed' || m.status === 'killed',
  ).length;
  const awaitingApprovalMissions = missions.filter(
    (m) => m.status === 'awaiting_approval',
  ).length;
  const finishedCount = completedMissions + failedMissions;
  const missionSuccessRate =
    finishedCount > 0 ? Math.round((completedMissions / finishedCount) * 100) : 0;

  const selfHealedTasks = tasks.filter((t) => t.status === 'healed').length;

  let creditsConsumed = 0;
  let creditsGranted = 0;
  for (const entry of ledger) {
    if (entry.amount < 0) {
      creditsConsumed += Math.abs(entry.amount);
    } else {
      creditsGranted += entry.amount;
    }
  }

  let promptTokens = 0;
  let completionTokens = 0;
  for (const m of missions) {
    promptTokens += m.promptTokens ?? 0;
    completionTokens += m.completionTokens ?? 0;
  }
  for (const b of briefs) {
    promptTokens += b.promptTokens ?? 0;
    completionTokens += b.completionTokens ?? 0;
  }

  const hourly = bounds.range === '24h';
  const bucketMap = new Map<string, AnalyticsDailyBucket>();

  const ensureBucket = (iso: string): AnalyticsDailyBucket => {
    const { key, label } = toBucketKey(iso, hourly);
    let bucket = bucketMap.get(key);
    if (!bucket) {
      bucket = {
        bucketKey: key,
        label,
        missionsTotal: 0,
        missionsCompleted: 0,
        creditsSpent: 0,
        tokensUsed: 0,
      };
      bucketMap.set(key, bucket);
    }
    return bucket;
  };

  for (const m of missions) {
    const b = ensureBucket(m.createdAt);
    b.missionsTotal += 1;
    if (m.status === 'completed') {
      b.missionsCompleted += 1;
    }
    b.tokensUsed += (m.promptTokens ?? 0) + (m.completionTokens ?? 0);
  }

  for (const br of briefs) {
    const b = ensureBucket(br.createdAt);
    b.tokensUsed += (br.promptTokens ?? 0) + (br.completionTokens ?? 0);
  }

  for (const l of ledger) {
    if (l.amount < 0) {
      const b = ensureBucket(l.createdAt);
      b.creditsSpent += Math.abs(l.amount);
    }
  }

  const dailySeries = Array.from(bucketMap.values()).sort((a, b) =>
    a.bucketKey.localeCompare(b.bucketKey),
  );

  const providerMap = new Map<AiProviderId, AnalyticsProviderStat>();
  const ensureProvider = (provider: AiProviderId): AnalyticsProviderStat => {
    let stat = providerMap.get(provider);
    if (!stat) {
      stat = {
        provider,
        missionsCount: 0,
        briefsCount: 0,
        totalTokens: 0,
      };
      providerMap.set(provider, stat);
    }
    return stat;
  };

  for (const m of missions) {
    const stat = ensureProvider(m.provider);
    stat.missionsCount += 1;
    stat.totalTokens += (m.promptTokens ?? 0) + (m.completionTokens ?? 0);
  }
  for (const br of briefs) {
    const stat = ensureProvider(br.providerUsed);
    stat.briefsCount += 1;
    stat.totalTokens += (br.promptTokens ?? 0) + (br.completionTokens ?? 0);
  }

  const providerBreakdown = Array.from(providerMap.values()).sort(
    (a, b) => b.totalTokens - a.totalTokens,
  );

  return {
    workspaceId,
    range: bounds.range,
    fromIso: bounds.fromIso,
    toIso: bounds.toIso,
    summary: {
      totalMissions: missions.length,
      completedMissions,
      failedMissions,
      awaitingApprovalMissions,
      missionSuccessRate,
      selfHealedTasks,
      creditsConsumed,
      creditsGranted,
      netCreditDelta: creditsGranted - creditsConsumed,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
    },
    dailySeries,
    providerBreakdown,
  };
}
