import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  AnalyticsRange,
  Workspace,
  WorkspaceAnalyticsReport,
} from '../shared/types.ts';
import { api } from '../lib/api.ts';
import { EmptyStateBox, MetricCell, SurfacePanel } from './studio-ui.tsx';

interface AnalyticsViewProps {
  workspace: Workspace;
}

const RANGE_OPTIONS: Array<{ id: AnalyticsRange; label: string }> = [
  { id: '24h', label: '24 hodin' },
  { id: '7d', label: '7 dní' },
  { id: '30d', label: '30 dní' },
  { id: '90d', label: '90 dní' },
  { id: 'custom', label: 'Vlastní rozsah' },
];

export function AnalyticsView({ workspace }: AnalyticsViewProps) {
  const [range, setRange] = useState<AnalyticsRange>('30d');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));

  const [report, setReport] = useState<WorkspaceAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAnalytics = useCallback(
    async (targetRange: AnalyticsRange, from?: string, to?: string) => {
      setLoading(true);
      setError(null);
      try {
        const data = await api.getAnalytics(workspace.id, targetRange, from, to);
        setReport(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Načtení analytických dat selhalo.');
      } finally {
        setLoading(false);
      }
    },
    [workspace.id],
  );

  useEffect(() => {
    if (range !== 'custom') {
      fetchAnalytics(range);
    }
  }, [range, fetchAnalytics]);

  function handleCustomSubmit(e: FormEvent) {
    e.preventDefault();
    fetchAnalytics('custom', customFrom, customTo);
  }

  const maxCreditsInBucket = report
    ? Math.max(1, ...report.dailySeries.map((b) => b.creditsSpent))
    : 1;
  const maxTokensInBucket = report
    ? Math.max(1, ...report.dailySeries.map((b) => b.tokensUsed))
    : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Analytika provozu a spotřeby</h1>
          <p className="mt-1 text-sm text-slate-400">
            Úspěšnost misí, čerpání kreditů a spotřeba tokenů v reálném čase pro workspace {workspace.name}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0A0C10] border border-[#1C212B] rounded-md">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setRange(opt.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                range === opt.id
                  ? 'bg-[#1D2536] text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {range === 'custom' ? (
        <SurfacePanel className="p-4">
          <form onSubmit={handleCustomSubmit} className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="an-from" className="block text-xs text-slate-300 mb-1">
                Od data
              </label>
              <input
                id="an-from"
                type="date"
                required
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-3 py-1.5 text-xs font-mono bg-[#000000] border border-[#283145] rounded-md text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="an-to" className="block text-xs text-slate-300 mb-1">
                Do data
              </label>
              <input
                id="an-to"
                type="date"
                required
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-3 py-1.5 text-xs font-mono bg-[#000000] border border-[#283145] rounded-md text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md cursor-pointer"
            >
              Použít rozsah
            </button>
          </form>
        </SurfacePanel>
      ) : null}

      {error ? (
        <SurfacePanel className="p-5 flex flex-wrap items-center justify-between gap-4 border-rose-500/40">
          <div role="alert" className="text-xs text-rose-300">
            {error}
          </div>
          <button
            type="button"
            onClick={() =>
              fetchAnalytics(
                range,
                range === 'custom' ? customFrom : undefined,
                range === 'custom' ? customTo : undefined,
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#181F2E] hover:bg-[#222B3F] text-slate-200 border border-[#2C364C] rounded cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Zkusit znovu</span>
          </button>
        </SurfacePanel>
      ) : null}

      {loading ? (
        <div className="space-y-6" aria-busy="true" aria-label="Načítání analytiky">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-24 bg-[#0A0C10] border border-[#1C212B] rounded-lg animate-pulse"
              />
            ))}
          </div>
          <div className="h-56 bg-[#0A0C10] border border-[#1C212B] rounded-lg animate-pulse" />
        </div>
      ) : report ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCell
              label="Úspěšnost misí"
              value={`${report.summary.missionSuccessRate} %`}
              subtext={`${report.summary.completedMissions} dokončeno · ${report.summary.failedMissions} selhalo`}
            />
            <MetricCell
              label="Spotřeba kreditů"
              value={`${report.summary.creditsConsumed} kr.`}
              subtext={`Připsáno: +${report.summary.creditsGranted} kr.`}
            />
            <MetricCell
              label="Spotřeba tokenů"
              value={report.summary.totalTokens.toLocaleString('cs-CZ')}
              subtext={`Vstup ${report.summary.promptTokens} · Výstup ${report.summary.completionTokens}`}
            />
            <MetricCell
              label="Self-Healing zásahy"
              value={report.summary.selfHealedTasks}
              subtext={`Čeká na schválení: ${report.summary.awaitingApprovalMissions}`}
            />
          </div>

          {report.dailySeries.length === 0 ? (
            <EmptyStateBox
              title="Žádná analytická aktivita ve zvoleném období"
              description="V tomto časovém okně zatím neproběhly žádné mise, briefy ani kreditní transakce. Zvolte širší rozsah nebo spusťte novou misi."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <SurfacePanel className="lg:col-span-7 p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-100">
                    Časová řada spotřeby kreditů a tokenů
                  </h2>
                  <span className="text-xs font-mono text-slate-400">
                    {report.dailySeries.length} intervalů
                  </span>
                </div>

                <div className="space-y-3">
                  {report.dailySeries.map((bucket) => {
                    const creditPct = Math.round((bucket.creditsSpent / maxCreditsInBucket) * 100);
                    const tokenPct = Math.round((bucket.tokensUsed / maxTokensInBucket) * 100);
                    return (
                      <div key={bucket.bucketKey} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono text-slate-300">{bucket.label}</span>
                          <span className="font-mono tabular-nums text-slate-400">
                            {bucket.missionsCompleted}/{bucket.missionsTotal} misí · {bucket.creditsSpent} kr. · {bucket.tokensUsed.toLocaleString('cs-CZ')} tok.
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="h-2 bg-[#000000] border border-[#171B24] rounded overflow-hidden">
                            <div
                              className="h-full bg-amber-500"
                              style={{ width: `${Math.max(creditPct, bucket.creditsSpent > 0 ? 6 : 0)}%` }}
                            />
                          </div>
                          <div className="h-2 bg-[#000000] border border-[#171B24] rounded overflow-hidden">
                            <div
                              className="h-full bg-sky-400"
                              style={{ width: `${Math.max(tokenPct, bucket.tokensUsed > 0 ? 6 : 0)}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="pt-2 border-t border-[#171B24] flex items-center gap-6 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-2">
                    <span className="w-3 h-2 bg-amber-500 inline-block rounded-sm" />
                    Spotřebované kredity
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="w-3 h-2 bg-sky-400 inline-block rounded-sm" />
                    Spotřebované tokeny
                  </span>
                </div>
              </SurfacePanel>

              <SurfacePanel className="lg:col-span-5 p-5 space-y-4">
                <h2 className="text-base font-semibold text-slate-100">
                  Rozpad podle AI brány
                </h2>
                {report.providerBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-400">Žádné záznamy providerů v tomto okně.</p>
                ) : (
                  <div className="overflow-x-auto border border-[#171B24] rounded-md">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#000000] text-slate-400 border-b border-[#171B24]">
                        <tr>
                          <th className="py-2 px-3 font-medium">Provider</th>
                          <th className="py-2 px-3 font-medium text-right">Mise</th>
                          <th className="py-2 px-3 font-medium text-right">Briefy</th>
                          <th className="py-2 px-3 font-medium text-right">Tokeny</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A202E]">
                        {report.providerBreakdown.map((item) => (
                          <tr key={item.provider} className="hover:bg-[#141925]">
                            <td className="py-2.5 px-3 font-mono text-slate-200">
                              {item.provider}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                              {item.missionsCount}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                              {item.briefsCount}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-100 font-semibold">
                              {item.totalTokens.toLocaleString('cs-CZ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </SurfacePanel>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
