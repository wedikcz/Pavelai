import { useCallback, useEffect, useState } from 'react';
import {
  api,
  setMemoryToken,
  type AuthMeResponse,
  type WorkspaceOverviewResponse,
} from './lib/api.ts';
import { AuthOnboarding } from './components/auth-onboarding.tsx';
import { ChatWorkspace } from './components/chat-workspace.tsx';
import { InspectorModal, type InspectorTab } from './components/inspector-modal.tsx';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<AuthMeResponse | null>(null);
  const [overview, setOverview] = useState<WorkspaceOverviewResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('analytics');
  const [inspectorMissionId, setInspectorMissionId] = useState<string | null>(null);

  const loadWorkspaceOverview = useCallback(async (workspaceId: string) => {
    const ov = await api.getOverview(workspaceId);
    setOverview(ov);
  }, []);

  const hydrateSession = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await api.session();
      if (!res.authenticated) {
        setSession(null);
        setOverview(null);
        return;
      }
      setSession(res);
      const targetWs = res.activeWorkspaceId || res.workspaces[0]?.id;
      if (targetWs) {
        await loadWorkspaceOverview(targetWs);
      }
    } catch {
      setSession(null);
      setOverview(null);
    }
  }, [loadWorkspaceOverview]);

  useEffect(() => {
    let active = true;
    async function init() {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') {
        try {
          const demo = await api.demoLogin('architekt@pavelai.cz');
          setMemoryToken(demo.token);
        } catch {
          // Fallback to regular session check
        }
      }
      await hydrateSession();
      if (active) setBooting(false);
    }
    init();
    return () => {
      active = false;
    };
  }, [hydrateSession]);

  async function handleRefresh() {
    if (!session || !overview) return;
    try {
      const me = await api.me();
      setSession(me);
      await loadWorkspaceOverview(overview.workspace.id);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Obnovení dat selhalo.');
    }
  }

  async function handleSwitchWorkspace(workspaceId: string) {
    setLoadError(null);
    try {
      await api.switchWorkspace(workspaceId);
      await hydrateSession();
      setInspectorOpen(false);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Přepnutí workspace selhalo.');
    }
  }

  async function handleCreateWorkspace(name: string) {
    setLoadError(null);
    try {
      const res = await api.createWorkspace(name, 'starter');
      await hydrateSession();
      await loadWorkspaceOverview(res.workspace.id);
      setInspectorOpen(false);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Vytvoření workspace selhalo.');
    }
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setMemoryToken(null);
    setSession(null);
    setOverview(null);
    setInspectorOpen(false);
  }

  function handleOpenInspector(tab: InspectorTab, missionId?: string) {
    setInspectorTab(tab);
    setInspectorMissionId(missionId ?? overview?.missions[0]?.id ?? null);
    setInspectorOpen(true);
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#000000] text-slate-300 flex items-center justify-center text-sm">
        Načítání PavelAI Studio…
      </div>
    );
  }

  if (!session || !overview) {
    return <AuthOnboarding onAuthenticated={hydrateSession} />;
  }

  const inspectedMission =
    overview.missions.find((m) => m.id === inspectorMissionId) ?? overview.missions[0] ?? null;

  return (
    <>
      {loadError ? (
        <div
          role="alert"
          className="fixed top-4 right-4 z-50 text-xs text-rose-200 bg-[#0A0C10] border border-rose-500/40 rounded-lg px-4 py-2.5"
        >
          {loadError}
        </div>
      ) : null}

      <ChatWorkspace
        user={session.user}
        workspaces={session.workspaces}
        activeWorkspace={overview.workspace}
        activeRole={overview.role}
        providers={overview.providers}
        missions={overview.missions}
        tasks={overview.tasks}
        approvals={overview.approvals}
        artifacts={overview.artifacts}
        briefs={overview.briefs}
        onSwitchWorkspace={handleSwitchWorkspace}
        onCreateWorkspace={handleCreateWorkspace}
        onRefresh={handleRefresh}
        onLogout={handleLogout}
        onOpenInspector={handleOpenInspector}
      />

      <InspectorModal
        open={inspectorOpen}
        activeTab={inspectorTab}
        onSelectTab={setInspectorTab}
        onClose={() => setInspectorOpen(false)}
        workspace={overview.workspace}
        role={overview.role}
        mission={inspectedMission}
        tasks={overview.tasks}
        events={overview.events}
        evidence={overview.evidence}
        artifacts={overview.artifacts}
        plans={overview.plans}
        creditPackages={overview.creditPackages}
        ledger={overview.ledger}
        members={overview.members}
        invites={overview.invites}
        stripeConfigured={overview.stripeConfigured}
        onRefresh={handleRefresh}
      />
    </>
  );
}
