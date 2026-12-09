import { useEffect } from 'react';
import { Download, X } from 'lucide-react';
import type {
  ArtifactManifest,
  CreditLedgerEntry,
  EvidenceItem,
  Mission,
  MissionEvent,
  MissionTask,
  PlanDefinition,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
} from '../shared/types.ts';
import {
  EmptyStateBox,
  EvidenceStatusTag,
  MissionStatusTag,
  SurfacePanel,
  TierLabel,
} from './studio-ui.tsx';
import { AnalyticsView } from './analytics-view.tsx';
import { BillingView } from './billing-view.tsx';
import { PolicyView, TeamView } from './team-policy-view.tsx';

export type InspectorTab = 'mission' | 'analytics' | 'billing' | 'policy';

interface InspectorModalProps {
  open: boolean;
  activeTab: InspectorTab;
  onSelectTab: (tab: InspectorTab) => void;
  onClose: () => void;
  workspace: Workspace;
  role: WorkspaceRole;
  mission: Mission | null;
  tasks: MissionTask[];
  events: MissionEvent[];
  evidence: EvidenceItem[];
  artifacts: ArtifactManifest[];
  plans: PlanDefinition[];
  creditPackages: Array<{
    id: 'pack_100' | 'pack_500' | 'pack_2000';
    label: string;
    credits: number;
    priceUsd: number;
  }>;
  ledger: CreditLedgerEntry[];
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
  stripeConfigured: boolean;
  onRefresh: () => Promise<void>;
}

export function InspectorModal({
  open,
  activeTab,
  onSelectTab,
  onClose,
  workspace,
  role,
  mission,
  tasks,
  events,
  evidence,
  artifacts,
  plans,
  creditPackages,
  ledger,
  members,
  invites,
  stripeConfigured,
  onRefresh,
}: InspectorModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const missionTasks = mission ? tasks.filter((t) => t.missionId === mission.id) : [];
  const missionEvents = mission
    ? events.filter((e) => e.missionId === mission.id).sort((a, b) => a.seq - b.seq)
    : [];
  const missionEvidence = mission ? evidence.filter((ev) => ev.missionId === mission.id) : [];
  const missionArtifacts = mission ? artifacts.filter((ar) => ar.missionId === mission.id) : [];

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    ...(mission ? [{ id: 'mission' as const, label: 'Technický detail úkolu' }] : []),
    { id: 'analytics', label: 'Analytika' },
    { id: 'billing', label: 'Kredity a tarify' },
    { id: 'policy', label: 'RBAC, T0–T4 & Brána' },
  ];

  const effectiveTab =
    activeTab === 'mission' && !mission ? 'analytics' : activeTab;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pokročilý inspektor a nastavení workspace"
      className="fixed inset-0 z-50 bg-black/85 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl bg-[#050608] border-l border-[#1C212B] h-full flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-[#171B24] flex flex-wrap items-center justify-between gap-4 bg-[#000000]">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-100 truncate">
              Pokročilý detail & Nastavení · {workspace.name}
            </h2>
            <p className="text-xs text-slate-400">
              Task DAG (T0–T4), SHA-256 audit, analytika, kredity, RBAC a Zero-Trust politika
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Zavřít pokročilý detail"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0A0C10] hover:bg-[#141821] border border-[#1C212B] text-slate-200 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
            <span>Zavřít</span>
          </button>
        </div>

        {/* Inspector Tab Strip */}
        <div className="px-5 py-2.5 border-b border-[#171B24] flex flex-wrap items-center gap-1.5 bg-[#050608]">
          {tabs.map((tab) => {
            const active = effectiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-[#0E1219]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {effectiveTab === 'mission' && mission ? (
            <div className="space-y-6">
              <SurfacePanel className="p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono">
                      <span>{mission.id}</span>
                      <span>·</span>
                      <span>scope: {mission.networkScope}</span>
                      <span>·</span>
                      <span>{mission.spentCredits} / {mission.budgetCredits} kr.</span>
                    </div>
                    <h3 className="text-lg font-semibold text-slate-100">{mission.title}</h3>
                  </div>
                  <MissionStatusTag status={mission.status} />
                </div>

                {missionArtifacts.length > 0 ? (
                  <div className="pt-3 border-t border-[#171B24] flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs font-mono text-emerald-300 break-all">
                      SHA-256: {missionArtifacts[0].sha256}
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={`/api/workspaces/${workspace.id}/missions/${mission.id}/export?format=markdown`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#10131B] hover:bg-[#191F2C] border border-[#232B3B] text-slate-200 rounded-lg"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Export .md</span>
                      </a>
                      <a
                        href={`/api/workspaces/${workspace.id}/missions/${mission.id}/export?format=json`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#10131B] hover:bg-[#191F2C] border border-[#232B3B] text-slate-200 rounded-lg"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>JSON</span>
                      </a>
                    </div>
                  </div>
                ) : null}
              </SurfacePanel>

              {/* Deterministic Task DAG Table */}
              <SurfacePanel className="p-5 space-y-3">
                <h4 className="text-sm font-semibold text-slate-100">
                  Deterministický Task DAG ({missionTasks.length} kroků)
                </h4>
                <div className="overflow-x-auto border border-[#171B24] rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#000000] text-slate-400 border-b border-[#171B24]">
                      <tr>
                        <th className="py-2.5 px-3 font-medium">Krok & Nástroj</th>
                        <th className="py-2.5 px-3 font-medium">Tier</th>
                        <th className="py-2.5 px-3 font-medium">Stav</th>
                        <th className="py-2.5 px-3 font-medium text-right">Kredity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#141821]">
                      {missionTasks.map((task) => (
                        <tr key={task.id}>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-100">{task.title}</div>
                            <div className="text-[11px] font-mono text-slate-400">
                              {task.toolName}
                              {task.targetResource ? ` · ${task.targetResource}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <TierLabel tier={task.tier} />
                          </td>
                          <td className="py-2.5 px-3">
                            <MissionStatusTag status={task.status} />
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                            {task.creditCost} kr.
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SurfacePanel>

              {/* Evidence Ledger & Monotonic Seq Log */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <SurfacePanel className="p-5 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-100">
                    Evidence Ledger ({missionEvidence.length})
                  </h4>
                  {missionEvidence.length === 0 ? (
                    <EmptyStateBox
                      title="Žádné ověřené důkazy"
                      description="Záznamy přibudou po dokončení verifikačních kroků."
                    />
                  ) : (
                    <div className="divide-y divide-[#171B24]">
                      {missionEvidence.map((ev) => (
                        <div key={ev.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <EvidenceStatusTag status={ev.status} />
                            <span className="text-xs font-mono tabular-nums text-slate-400">
                              {Math.round(ev.confidence * 100)}%
                            </span>
                          </div>
                          <div className="text-xs text-slate-200">{ev.claim}</div>
                          <div className="text-[11px] font-mono text-slate-500">{ev.source}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </SurfacePanel>

                <SurfacePanel className="p-5 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-100">
                    Monotónní auditní stream ({missionEvents.length})
                  </h4>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#171B24] pr-1">
                    {missionEvents.map((ev) => (
                      <div key={ev.id} className="py-2.5 first:pt-0 last:pb-0 text-xs">
                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                          <span>seq #{ev.seq} · {ev.kind}</span>
                          <span>{ev.actor}</span>
                        </div>
                        <div className="mt-1 text-slate-200">{ev.message}</div>
                      </div>
                    ))}
                  </div>
                </SurfacePanel>
              </div>
            </div>
          ) : null}

          {effectiveTab === 'analytics' ? (
            <AnalyticsView key={workspace.id} workspace={workspace} />
          ) : null}

          {effectiveTab === 'billing' ? (
            <BillingView
              workspace={workspace}
              role={role}
              plans={plans}
              creditPackages={creditPackages}
              ledger={ledger}
              stripeConfigured={stripeConfigured}
              onRefresh={onRefresh}
            />
          ) : null}

          {effectiveTab === 'policy' ? (
            <div className="space-y-8">
              <PolicyView
                key={`pol_${workspace.id}`}
                workspace={workspace}
                role={role}
                onRefresh={onRefresh}
              />
              <TeamView
                key={`team_${workspace.id}`}
                workspace={workspace}
                role={role}
                members={members}
                invites={invites}
                onRefresh={onRefresh}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
