import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Download,
  FolderPlus,
  History,
  Layers,
  LogOut,
  Menu,
  MessageSquarePlus,
  Send,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AiBrief,
  AiProviderId,
  ApprovalRequest,
  ArtifactManifest,
  Mission,
  MissionTask,
  NetworkScope,
  PublicUser,
  Workspace,
  WorkspaceRole,
} from '../shared/types.ts';
import type { ProviderStatus, WorkspaceSummary } from '../lib/api.ts';
import { api } from '../lib/api.ts';
import { MissionStatusTag } from './studio-ui.tsx';
import type { InspectorTab } from './inspector-modal.tsx';

export type ChatItem =
  | { kind: 'mission'; id: string; createdAt: string; mission: Mission }
  | { kind: 'brief'; id: string; createdAt: string; brief: AiBrief };

interface ChatWorkspaceProps {
  user: PublicUser;
  workspaces: WorkspaceSummary[];
  activeWorkspace: Workspace;
  activeRole: WorkspaceRole;
  providers: ProviderStatus[];
  missions: Mission[];
  tasks: MissionTask[];
  approvals: ApprovalRequest[];
  artifacts: ArtifactManifest[];
  briefs: AiBrief[];
  onSwitchWorkspace: (workspaceId: string) => Promise<void>;
  onCreateWorkspace: (name: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
  onOpenInspector: (tab: InspectorTab, missionId?: string) => void;
}

const STARTER_PROMPTS: Array<{ label: string; prompt: string; mode: 'agent' | 'assistant' }> = [
  {
    label: 'Bezpečnostní audit API a konfigurace',
    prompt:
      'Proveď bezpečnostní audit API brány, ověř izolaci workspace a připrav návrh úprav bez externích klíčů.',
    mode: 'agent',
  },
  {
    label: 'Řízené produkční nasazení (s lidským potvrzením)',
    prompt:
      'Připrav produkční nasazení nové verze platební brány v2 včetně kontroly politik a zapečetění exportu.',
    mode: 'agent',
  },
  {
    label: 'Rychlý architektonický návrh',
    prompt:
      'Navrhni odolnou architekturu idempotentních platebních webhooků a sledování kreditního zůstatku.',
    mode: 'assistant',
  },
];

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('cs-CZ', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getProviderShortLabel(id: AiProviderId): string {
  switch (id) {
    case 'deterministic_fallback':
      return 'Lokální engine';
    case 'local_ollama':
      return 'Ollama / llama.cpp';
    case 'gemini':
      return 'Google Gemini';
    case 'openrouter':
      return 'OpenRouter';
    case 'openai':
      return 'OpenAI';
    case 'anthropic':
      return 'Anthropic Claude';
  }
}

export function ChatWorkspace({
  user,
  workspaces,
  activeWorkspace,
  activeRole,
  providers,
  missions,
  tasks,
  approvals,
  artifacts,
  briefs,
  onSwitchWorkspace,
  onCreateWorkspace,
  onRefresh,
  onLogout,
  onOpenInspector,
}: ChatWorkspaceProps) {
  const historyItems: ChatItem[] = [
    ...missions.map((mission) => ({
      kind: 'mission' as const,
      id: mission.id,
      createdAt: mission.createdAt,
      mission,
    })),
    ...briefs.map((brief) => ({
      kind: 'brief' as const,
      id: brief.id,
      createdAt: brief.createdAt,
      brief,
    })),
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'pending').length;

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newWsOpen, setNewWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [creatingWs, setCreatingWs] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const waiting = missions.find((m) => m.status === 'awaiting_approval');
    return waiting?.id ?? historyItems[0]?.id ?? null;
  });
  const [isNewMode, setIsNewMode] = useState<boolean>(historyItems.length === 0);

  // Composer states
  const [promptText, setPromptText] = useState('');
  const [chatMode, setChatMode] = useState<'agent' | 'assistant'>('agent');
  const [selectedProvider, setSelectedProvider] = useState<AiProviderId>(
    activeWorkspace.policy.preferredProvider,
  );
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [networkScope, setNetworkScope] = useState<NetworkScope>(
    activeWorkspace.policy.defaultNetworkScope,
  );
  const [budgetCredits, setBudgetCredits] = useState(35);
  const [targetUrl, setTargetUrl] = useState('');
  const [requireDeploymentStep, setRequireDeploymentStep] = useState(false);
  const [simulateFault, setSimulateFault] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [killingId, setKillingId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedProvider(activeWorkspace.policy.preferredProvider);
    setNetworkScope(activeWorkspace.policy.defaultNetworkScope);
  }, [activeWorkspace.id, activeWorkspace.policy.preferredProvider, activeWorkspace.policy.defaultNetworkScope]);

  useEffect(() => {
    if (!isNewMode && selectedId && !historyItems.some((item) => item.id === selectedId)) {
      const fallback = historyItems[0]?.id ?? null;
      setSelectedId(fallback);
      if (!fallback) setIsNewMode(true);
    }
  }, [activeWorkspace.id, historyItems, isNewMode, selectedId]);

  const activeItem = isNewMode
    ? null
    : historyItems.find((item) => item.id === selectedId) ?? historyItems[0] ?? null;

  const canMutate = activeRole !== 'viewer';
  const canDecide = activeRole === 'owner' || activeRole === 'admin' || activeRole === 'operator';

  async function handleCreateWs(e: FormEvent) {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setCreatingWs(true);
    setError(null);
    try {
      await onCreateWorkspace(newWsName.trim());
      setNewWsName('');
      setNewWsOpen(false);
      setIsNewMode(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vytvoření workspace selhalo.');
    } finally {
      setCreatingWs(false);
    }
  }

  async function submitPrompt(overridePrompt?: string, overrideMode?: 'agent' | 'assistant') {
    const cleanPrompt = (overridePrompt ?? promptText).trim();
    const activeMode = overrideMode ?? chatMode;
    if (cleanPrompt.length < 4 || submitting || !canMutate) {
      if (cleanPrompt.length > 0 && cleanPrompt.length < 4) {
        setError('Zadejte prosím alespoň 4 znaky.');
      }
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (activeMode === 'agent') {
        const res = await api.createMission(activeWorkspace.id, {
          objective: cleanPrompt,
          networkScope,
          provider: selectedProvider,
          budgetCredits: Number(budgetCredits),
          targetUrl: networkScope === 'offline' ? undefined : targetUrl || undefined,
          requireDeploymentStep: requireDeploymentStep || undefined,
          simulateFault: simulateFault || undefined,
        });
        setPromptText('');
        setOptionsOpen(false);
        await onRefresh();
        setSelectedId(res.mission.id);
        setIsNewMode(false);
      } else {
        const res = await api.generateBrief(activeWorkspace.id, {
          prompt: cleanPrompt,
          provider: selectedProvider,
          localModel:
            selectedProvider === 'local_ollama' ? activeWorkspace.policy.localLlmModel : undefined,
        });
        setPromptText('');
        setOptionsOpen(false);
        await onRefresh();
        setSelectedId(res.brief.id);
        setIsNewMode(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Odeslání požadavku selhalo.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitPrompt();
  }

  function handleTextareaKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitPrompt();
    }
  }

  async function handleDecision(approvalId: string, decision: 'approved' | 'rejected') {
    setError(null);
    setDecidingId(approvalId);
    try {
      await api.decideApproval(activeWorkspace.id, approvalId, decision, approvalNotes[approvalId]);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rozhodnutí selhalo.');
    } finally {
      setDecidingId(null);
    }
  }

  async function handleKillMission(missionId: string) {
    setError(null);
    setKillingId(missionId);
    try {
      await api.killMission(activeWorkspace.id, missionId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Zastavení úkolu selhalo.');
    } finally {
      setKillingId(null);
    }
  }

  const activeMissionTasks =
    activeItem?.kind === 'mission'
      ? tasks.filter((t) => t.missionId === activeItem.mission.id)
      : [];
  const activeMissionApproval =
    activeItem?.kind === 'mission'
      ? approvals.find((a) => a.missionId === activeItem.mission.id && a.status === 'pending')
      : undefined;
  const activeMissionArtifacts =
    activeItem?.kind === 'mission'
      ? artifacts.filter((a) => a.missionId === activeItem.mission.id)
      : [];

  const completedStepsCount = activeMissionTasks.filter(
    (t) => t.status === 'completed' || t.status === 'healed',
  ).length;
  const currentStep = activeMissionTasks.find(
    (t) => t.status === 'awaiting_approval' || t.status === 'running' || t.status === 'pending',
  );

  return (
    <div className="min-h-screen h-screen bg-[#000000] text-slate-100 flex overflow-hidden">
      {/* Left Collapsible Workspace & History Sidebar */}
      <aside
        className={`${
          mobileMenuOpen ? 'fixed inset-0 z-40 flex' : 'hidden'
        } lg:flex lg:w-[272px] lg:shrink-0 flex-col bg-[#050608] border-r border-[#171B24]`}
      >
        <div className="px-4 py-3.5 border-b border-[#171B24] flex items-center justify-between gap-2">
          <span className="text-base font-bold text-slate-100 font-['Bricolage_Grotesque'] whitespace-nowrap">
            PavelAI Studio
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Zavřít boční panel"
            className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* New Task Button */}
        <div className="p-3 border-b border-[#171B24] space-y-3">
          <button
            type="button"
            onClick={() => {
              setIsNewMode(true);
              setError(null);
              setMobileMenuOpen(false);
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4" aria-hidden="true" />
            <span>Nový úkol</span>
          </button>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="oled-ws-switcher" className="text-xs text-slate-400">
                Workspace
              </label>
              <button
                type="button"
                onClick={() => setNewWsOpen((v) => !v)}
                aria-label="Vytvořit nový workspace"
                className="inline-flex items-center gap-1 text-xs text-amber-400 hover:text-amber-300 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Nový</span>
              </button>
            </div>

            <select
              id="oled-ws-switcher"
              value={activeWorkspace.id}
              onChange={(e) => void onSwitchWorkspace(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-medium bg-[#0A0C10] border border-[#1C212B] rounded-lg text-slate-100"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name} ({ws.role})
                </option>
              ))}
            </select>

            {newWsOpen ? (
              <form onSubmit={handleCreateWs} className="pt-1 space-y-2">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  placeholder="Název workspace"
                  aria-label="Název nového workspace"
                  className="w-full px-2.5 py-1.5 text-xs bg-[#000000] border border-[#242B38] rounded-lg text-slate-100"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={creatingWs}
                    className="flex-1 py-1.5 px-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md cursor-pointer disabled:opacity-50"
                  >
                    Vytvořit
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewWsOpen(false)}
                    className="py-1.5 px-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Zrušit
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        </div>

        {/* Clean Chronological History */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
          <div className="px-2 py-1 text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Historie konverzací</span>
          </div>

          {historyItems.length === 0 ? (
            <div className="px-2.5 py-4 text-xs text-slate-500">
              Zatím žádné spuštěné úkoly. Napište cíl do chatu.
            </div>
          ) : (
            historyItems.map((item) => {
              const title = item.kind === 'mission' ? item.mission.title : item.brief.title;
              const isSelected = !isNewMode && activeItem?.id === item.id;
              const subMeta =
                item.kind === 'mission'
                  ? item.mission.status === 'awaiting_approval'
                    ? 'Čeká na schválení'
                    : item.mission.status === 'completed'
                      ? `Dokončeno · ${item.mission.spentCredits} kr.`
                      : item.mission.status === 'killed'
                        ? 'Zastaveno'
                        : 'Probíhá validace'
                  : `Odpověď · ${item.brief.creditCost} kr.`;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(item.id);
                    setIsNewMode(false);
                    setError(null);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#11151E] text-slate-100 border border-[#222836]'
                      : 'text-slate-300 hover:bg-[#0B0E14] border border-transparent'
                  }`}
                >
                  <div className="text-xs font-medium truncate">{title}</div>
                  <div
                    className={`mt-0.5 text-[11px] truncate ${
                      item.kind === 'mission' && item.mission.status === 'awaiting_approval'
                        ? 'text-amber-300'
                        : 'text-slate-500'
                    }`}
                  >
                    {subMeta}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Sidebar Footer: Credits, Advanced Settings & Logout */}
        <div className="p-3 border-t border-[#171B24] space-y-2.5">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenInspector('analytics');
            }}
            className="w-full flex items-center justify-between px-3 py-2 text-xs bg-[#0A0C10] hover:bg-[#12161F] border border-[#1C212B] rounded-lg text-slate-200 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Settings2 className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span>Pokročilé & Nastavení</span>
            </span>
            <span className="font-mono tabular-nums text-amber-300">
              {activeWorkspace.creditBalance} kr.
            </span>
          </button>

          <div className="px-1 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-200 truncate">{user.name}</div>
              <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={() => void onLogout()}
              aria-label="Odhlásit se"
              title="Odhlásit se"
              className="p-2 text-slate-400 hover:text-slate-100 rounded-md hover:bg-[#11151E] cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Conversational Column */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#000000]">
        {/* Top Bar Contract: Clean 3-zone header */}
        <header className="px-4 sm:px-6 py-3 border-b border-[#141820] flex items-center justify-between gap-3 shrink-0 bg-[#000000]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Otevřít navigaci"
              className="lg:hidden p-2 -ml-1 text-slate-300 hover:text-slate-100 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-slate-100 truncate">
              {activeWorkspace.name}
            </span>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-400 whitespace-nowrap shrink-0">
            <span className="hidden sm:inline font-mono tabular-nums text-slate-300">
              {activeWorkspace.creditBalance} kr.
            </span>
            {pendingApprovalsCount > 0 ? (
              <button
                type="button"
                onClick={() => {
                  const pending = missions.find((m) => m.status === 'awaiting_approval');
                  if (pending) {
                    setSelectedId(pending.id);
                    setIsNewMode(false);
                  }
                }}
                className="text-amber-300 hover:text-amber-200 underline underline-offset-4 cursor-pointer whitespace-nowrap"
              >
                {pendingApprovalsCount} ke schválení
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                onOpenInspector(
                  activeItem?.kind === 'mission' ? 'mission' : 'policy',
                  activeItem?.kind === 'mission' ? activeItem.mission.id : undefined,
                )
              }
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium bg-[#0A0C10] hover:bg-[#131720] border border-[#1C212B] text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span className="hidden sm:inline">Pokročilé</span>
            </button>
          </div>
        </header>

        {/* Scrollable Conversation Viewport */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-8">
          <div className="max-w-3xl mx-auto space-y-6">
            {activeWorkspace.policy.killSwitchActive ? (
              <div
                role="alert"
                className="bg-[#0A0C10] border border-rose-500/40 rounded-xl px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3"
              >
                <span>
                  Bezpečnostní Kill-Switch je pro tento workspace aktivní — nové úkoly jsou pozastaveny.
                </span>
                <button
                  type="button"
                  onClick={() => onOpenInspector('policy')}
                  className="text-rose-100 underline shrink-0 cursor-pointer"
                >
                  Otevřít nastavení
                </button>
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                className="bg-[#0A0C10] border border-rose-500/40 rounded-xl px-4 py-3 text-xs text-rose-200"
              >
                {error}
              </div>
            ) : null}

            {/* Empty / Welcome Prompt State */}
            {!activeItem ? (
              <div className="py-10 sm:py-16 space-y-8">
                <div className="space-y-3">
                  <h1 className="text-3xl sm:text-4xl font-bold text-slate-100">
                    Co mám dnes vyřešit?
                  </h1>
                  <p className="text-sm sm:text-base text-slate-400 max-w-xl leading-relaxed">
                    Zadejte úkol nebo otázku přirozeným jazykem. Na pozadí běží bezpečná
                    orchestrace s kontrolou kreditů, schvalováním rizikových kroků a zapečetěním výstupu.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {STARTER_PROMPTS.map((starter) => (
                    <button
                      key={starter.label}
                      type="button"
                      disabled={!canMutate || submitting}
                      onClick={() => {
                        setChatMode(starter.mode);
                        setPromptText(starter.prompt);
                      }}
                      className="text-left p-4 bg-[#0A0C10] hover:bg-[#11151E] border border-[#1C212B] rounded-xl transition-colors cursor-pointer disabled:opacity-50 space-y-2"
                    >
                      <div className="text-xs font-semibold text-slate-100">{starter.label}</div>
                      <div className="text-xs text-slate-400 line-clamp-3">{starter.prompt}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : activeItem.kind === 'mission' ? (
              /* Mission Conversation Thread */
              <div className="space-y-6">
                {/* User Prompt */}
                <div className="flex justify-end">
                  <div className="max-w-xl bg-[#10131B] border border-[#1E2432] rounded-2xl px-4 py-3 text-sm text-slate-100 leading-relaxed">
                    <div className="text-xs text-slate-400 mb-1">
                      Zadání úkolu · {formatShortTime(activeItem.mission.createdAt)}
                    </div>
                    <p>{activeItem.mission.objective}</p>
                  </div>
                </div>

                {/* Clean OLED Agent Status & Result Card */}
                <section
                  aria-label="Stav a výsledek úkolu"
                  className="bg-[#0A0C10] border border-[#1C212B] rounded-xl p-5 sm:p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <MissionStatusTag status={activeItem.mission.status} />
                        <span aria-hidden="true">·</span>
                        <span>
                          {getProviderShortLabel(
                            activeItem.mission.providerUsed ?? activeItem.mission.provider,
                          )}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {activeItem.mission.spentCredits} / {activeItem.mission.budgetCredits} kr.
                        </span>
                      </div>
                      <h2 className="text-lg font-semibold text-slate-100">
                        {activeItem.mission.title}
                      </h2>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenInspector('mission', activeItem.mission.id)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 bg-[#050608] hover:bg-[#131720] border border-[#1C212B] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Technický detail
                    </button>
                  </div>

                  {/* Quiet Progress Bar (Human-readable, no raw DAG clutter) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>
                        {activeItem.mission.status === 'completed'
                          ? 'Všechny ověřovací kroky dokončeny'
                          : activeItem.mission.status === 'awaiting_approval'
                            ? `Čeká na schválení: ${currentStep?.title ?? 'potvrzení operátora'}`
                            : activeItem.mission.status === 'killed'
                              ? 'Úkol byl zastaven'
                              : `Krok: ${currentStep?.title ?? 'Zpracovávám'}`}
                      </span>
                      <span className="font-mono tabular-nums">
                        {completedStepsCount}/{activeMissionTasks.length}
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-[#141821] rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          activeItem.mission.status === 'completed'
                            ? 'bg-emerald-400'
                            : activeItem.mission.status === 'awaiting_approval'
                              ? 'bg-amber-400'
                              : activeItem.mission.status === 'killed' ||
                                  activeItem.mission.status === 'failed'
                                ? 'bg-rose-400'
                                : 'bg-sky-400'
                        }`}
                        style={{
                          width: `${
                            activeMissionTasks.length > 0
                              ? Math.max(
                                  12,
                                  Math.round(
                                    (completedStepsCount / activeMissionTasks.length) * 100,
                                  ),
                                )
                              : 100
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Human-Readable Summary & Findings */}
                  {activeItem.mission.assistantSummary ? (
                    <div className="space-y-4 pt-1 border-t border-[#161A23]">
                      <p className="text-sm text-slate-200 leading-relaxed pt-3">
                        {activeItem.mission.assistantSummary}
                      </p>

                      {activeItem.mission.architectureNotes?.length ||
                      activeItem.mission.riskChecklist?.length ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-300">
                          {activeItem.mission.architectureNotes?.length ? (
                            <div className="space-y-1.5">
                              <div className="font-semibold text-slate-200">Klíčové body</div>
                              <ul className="space-y-1 text-slate-400 list-disc list-inside">
                                {activeItem.mission.architectureNotes.map((note) => (
                                  <li key={note}>{note}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}

                          {activeItem.mission.riskChecklist?.length ? (
                            <div className="space-y-1.5">
                              <div className="font-semibold text-slate-200">Bezpečnostní ověření</div>
                              <ul className="space-y-1 text-slate-400 list-disc list-inside">
                                {activeItem.mission.riskChecklist.map((item) => (
                                  <li key={item}>{item}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Inline Human-in-the-Loop Approval Gate */}
                  {activeItem.mission.status === 'awaiting_approval' && activeMissionApproval ? (
                    <div className="pt-4 border-t border-[#1C212B] space-y-3">
                      <div className="flex items-start gap-2.5 text-xs text-amber-200">
                        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <div className="font-semibold text-slate-100">
                            Vyžadováno lidské potvrzení ({activeMissionApproval.tier})
                          </div>
                          <div className="mt-0.5 text-slate-400">
                            {activeMissionApproval.rationale} · Cíl:{' '}
                            <span className="font-mono text-slate-300">
                              {activeMissionApproval.targetResource}
                            </span>
                          </div>
                        </div>
                      </div>

                      {canDecide ? (
                        <div className="flex flex-wrap items-center gap-2.5">
                          <input
                            type="text"
                            aria-label="Poznámka ke schválení"
                            value={approvalNotes[activeMissionApproval.id] ?? ''}
                            onChange={(e) =>
                              setApprovalNotes((prev) => ({
                                ...prev,
                                [activeMissionApproval.id]: e.target.value,
                              }))
                            }
                            placeholder="Volitelná poznámka ke schválení…"
                            className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-[#000000] border border-[#222834] rounded-lg text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={decidingId === activeMissionApproval.id}
                            onClick={() =>
                              void handleDecision(activeMissionApproval.id, 'approved')
                            }
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Schválit a pokračovat</span>
                          </button>
                          <button
                            type="button"
                            disabled={decidingId === activeMissionApproval.id}
                            onClick={() =>
                              void handleDecision(activeMissionApproval.id, 'rejected')
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#141821] hover:bg-[#1C2230] border border-[#262E3F] text-rose-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Zamítnout</span>
                          </button>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-400">
                          Rozhodnutí vyžaduje oprávnění role operator, admin nebo owner.
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Clean Artifact Export / Stop Actions */}
                  <div className="pt-3 border-t border-[#161A23] flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="text-slate-400 font-mono truncate">
                      {activeMissionArtifacts[0]
                        ? `Zapečetěno SHA-256: ${activeMissionArtifacts[0].sha256.slice(0, 16)}…`
                        : `Úkol ${activeItem.mission.id}`}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(activeItem.mission.status === 'running' ||
                        activeItem.mission.status === 'awaiting_approval') &&
                      canDecide ? (
                        <button
                          type="button"
                          disabled={killingId === activeItem.mission.id}
                          onClick={() => void handleKillMission(activeItem.mission.id)}
                          className="px-3 py-1.5 text-xs font-medium text-rose-200 bg-[#141821] hover:bg-[#1E2330] border border-[#282F3F] rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Zastavit úkol
                        </button>
                      ) : null}

                      {activeMissionArtifacts.length > 0 ? (
                        <>
                          <a
                            href={`/api/workspaces/${activeWorkspace.id}/missions/${activeItem.mission.id}/export?format=markdown`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#141821] hover:bg-[#1D2330] border border-[#252C3B] text-slate-200 rounded-lg transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Export .md</span>
                          </a>
                          <a
                            href={`/api/workspaces/${activeWorkspace.id}/missions/${activeItem.mission.id}/export?format=json`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#141821] hover:bg-[#1D2330] border border-[#252C3B] text-slate-200 rounded-lg transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>JSON</span>
                          </a>
                        </>
                      ) : null}
                    </div>
                  </div>
                </section>
              </div>
            ) : (
              /* Quick Assistant Conversation Turn */
              <div className="space-y-6">
                <div className="flex justify-end">
                  <div className="max-w-xl bg-[#10131B] border border-[#1E2432] rounded-2xl px-4 py-3 text-sm text-slate-100 leading-relaxed">
                    <div className="text-xs text-slate-400 mb-1">
                      Dotaz · {formatShortTime(activeItem.brief.createdAt)}
                    </div>
                    <p>{activeItem.brief.prompt}</p>
                  </div>
                </div>

                <section
                  aria-label="Odpověď AI asistenta"
                  className="bg-[#0A0C10] border border-[#1C212B] rounded-xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-emerald-300">Dokončeno</span>
                      <span aria-hidden="true">·</span>
                      <span>{getProviderShortLabel(activeItem.brief.providerUsed)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{activeItem.brief.modelName}</span>
                    </div>
                    <span className="font-mono tabular-nums">
                      -{activeItem.brief.creditCost} kr.
                    </span>
                  </div>

                  <h2 className="text-lg font-semibold text-slate-100">{activeItem.brief.title}</h2>
                  <p className="text-sm text-slate-200 leading-relaxed">{activeItem.brief.summary}</p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-[#161A23] text-xs">
                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-200">Doporučení</div>
                      <ul className="space-y-1 text-slate-400 list-disc list-inside">
                        {activeItem.brief.architectureNotes.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-200">Kontrolní body</div>
                      <ul className="space-y-1 text-slate-400 list-disc list-inside">
                        {activeItem.brief.riskChecklist.map((risk) => (
                          <li key={risk}>{risk}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>
              </div>
            )}
          </div>
        </main>

        {/* Bottom Gemini / Manus Style Chat Composer */}
        <footer className="px-3 sm:px-6 pb-3 pt-1.5 bg-[#000000] shrink-0">
          <div className="max-w-3xl mx-auto">
            <form
              onSubmit={handleFormSubmit}
              className="bg-[#0A0C10] border border-[#1E2430] rounded-2xl px-3 py-2 sm:p-3 space-y-2"
            >
              {optionsOpen ? (
                <div className="p-3 bg-[#050608] border border-[#171B24] rounded-xl grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label htmlFor="chat-scope" className="block text-slate-400 mb-1">
                      Síťový rozsah
                    </label>
                    <select
                      id="chat-scope"
                      value={networkScope}
                      onChange={(e) => setNetworkScope(e.target.value as NetworkScope)}
                      className="w-full px-2.5 py-1.5 bg-[#000000] border border-[#222834] rounded-lg text-slate-100"
                    >
                      <option value="offline">offline (bez sítě)</option>
                      <option value="allowlist">allowlist (povolené domény)</option>
                      <option value="open">open (SSRF filtr aktivní)</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="chat-budget" className="block text-slate-400 mb-1">
                      Max. rozpočet (kr.)
                    </label>
                    <input
                      id="chat-budget"
                      type="number"
                      min={15}
                      max={500}
                      value={budgetCredits}
                      onChange={(e) => setBudgetCredits(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 font-mono tabular-nums bg-[#000000] border border-[#222834] rounded-lg text-slate-100"
                    />
                  </div>

                  <div>
                    <label htmlFor="chat-target-url" className="block text-slate-400 mb-1">
                      Cílové API URL (volitelné)
                    </label>
                    <input
                      id="chat-target-url"
                      type="url"
                      disabled={networkScope === 'offline'}
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      placeholder="https://api.github.com/..."
                      className="w-full px-2.5 py-1.5 font-mono bg-[#000000] border border-[#222834] rounded-lg text-slate-100 disabled:opacity-40"
                    />
                  </div>

                  <div className="sm:col-span-3 flex flex-wrap items-center gap-4 pt-1">
                    <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={requireDeploymentStep}
                        onChange={(e) => setRequireDeploymentStep(e.target.checked)}
                        className="rounded border-slate-600 bg-[#000000] text-amber-500"
                      />
                      <span>Vyžadovat produkční potvrzení (T4)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={simulateFault}
                        onChange={(e) => setSimulateFault(e.target.checked)}
                        className="rounded border-slate-600 bg-[#000000] text-amber-500"
                      />
                      <span>Otestovat auto-opravu při výpadku</span>
                    </label>
                  </div>
                </div>
              ) : null}

              <textarea
                id="chat-prompt-input"
                aria-label="Zadání cíle nebo dotazu"
                rows={1}
                disabled={!canMutate || submitting}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                placeholder={
                  canMutate
                    ? 'Popište cíl, úkol nebo dotaz přirozeným jazykem…'
                    : 'Role Pozorovatel (viewer) umožňuje čtení a audit bez spouštění úkolů.'
                }
                className="w-full min-h-[36px] max-h-32 resize-none bg-transparent px-1.5 py-1 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-50"
              />

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#151922]">
                <div className="flex items-center gap-1.5 min-w-0">
                  {/* Clean Segmented Mode Switch */}
                  <div className="inline-flex items-center p-0.5 bg-[#050608] border border-[#191E28] rounded-lg shrink-0">
                    <button
                      type="button"
                      onClick={() => setChatMode('agent')}
                      className={`px-2 sm:px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        chatMode === 'agent'
                          ? 'bg-[#161B24] text-slate-100'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Agent
                    </button>
                    <button
                      type="button"
                      onClick={() => setChatMode('assistant')}
                      className={`px-2 sm:px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        chatMode === 'assistant'
                          ? 'bg-[#161B24] text-slate-100'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Chat
                    </button>
                  </div>

                  {/* Compact Model / Provider Selector */}
                  <div className="relative inline-flex items-center min-w-0 max-w-[130px] sm:max-w-none">
                    <select
                      aria-label="Vybrat AI bránu nebo model"
                      value={selectedProvider}
                      onChange={(e) => setSelectedProvider(e.target.value as AiProviderId)}
                      className="w-full appearance-none pl-2 pr-6 py-1 text-xs bg-[#050608] border border-[#191E28] rounded-lg text-slate-300 cursor-pointer truncate"
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {getProviderShortLabel(p.id)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="w-3.5 h-3.5 text-slate-500 pointer-events-none -ml-5 mr-1 shrink-0"
                      aria-hidden="true"
                    />
                  </div>

                  {chatMode === 'agent' ? (
                    <button
                      type="button"
                      onClick={() => setOptionsOpen((v) => !v)}
                      aria-expanded={optionsOpen}
                      aria-label="Pokročilé parametry úkolu"
                      className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        optionsOpen
                          ? 'bg-[#141821] border-[#293245] text-slate-100'
                          : 'bg-[#050608] border-[#191E28] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Parametry</span>
                    </button>
                  ) : null}
                </div>

                <button
                  type="submit"
                  disabled={!canMutate || submitting || promptText.trim().length < 4}
                  className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{submitting ? 'Zpracovávám…' : 'Odeslat'}</span>
                </button>
              </div>
            </form>
          </div>
        </footer>
      </div>
    </div>
  );
}
