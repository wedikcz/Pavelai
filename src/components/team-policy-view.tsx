import { useState, type FormEvent } from 'react';
import { ShieldAlert, UserPlus } from 'lucide-react';
import type {
  AiProviderId,
  NetworkScope,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
} from '../shared/types.ts';
import { api } from '../lib/api.ts';
import { RoleLabel, SurfacePanel } from './studio-ui.tsx';

interface TeamViewProps {
  workspace: Workspace;
  role: WorkspaceRole;
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
  onRefresh: () => Promise<void>;
}

export function TeamView({
  workspace,
  role,
  members,
  invites,
  onRefresh,
}: TeamViewProps) {
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'operator' | 'viewer'>('operator');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canManageTeam = role === 'owner' || role === 'admin';

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await api.inviteMember(workspace.id, inviteEmail, inviteRole);
      setInviteEmail('');
      await onRefresh();
      setNotice(
        res.member
          ? `Uživatel ${res.member.email} byl okamžitě přidán do workspace.`
          : `Pozvánka pro ${inviteEmail} byla vytvořena.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Odeslání pozvánky selhalo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRoleChange(memberId: string, nextRole: WorkspaceRole) {
    setError(null);
    setNotice(null);
    try {
      await api.updateMemberRole(workspace.id, memberId, nextRole);
      await onRefresh();
      setNotice('Role člena byla aktualizována.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Změna role selhala.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">Tým & Řízení přístupu (RBAC)</h1>
        <p className="mt-1 text-sm text-slate-400">
          Správa členů a oprávnění (owner, admin, operator, viewer) pro workspace {workspace.name}.
        </p>
      </div>

      {notice ? (
        <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-md px-4 py-2.5">
          {notice}
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-md px-4 py-2.5">
          {error}
        </div>
      ) : null}

      {canManageTeam ? (
        <SurfacePanel className="p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-100">Pozvat člena do workspace</h2>
          <form onSubmit={handleInvite} className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label htmlFor="invite-email" className="block text-xs text-slate-300 mb-1">
                E-mail kolegy
              </label>
              <input
                id="invite-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="kolega@firma.cz"
                className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#283145] rounded-md text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="w-44">
              <label htmlFor="invite-role" className="block text-xs text-slate-300 mb-1">
                Role
              </label>
              <select
                id="invite-role"
                value={inviteRole}
                onChange={(e) =>
                  setInviteRole(e.target.value as 'admin' | 'operator' | 'viewer')
                }
                className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#283145] rounded-md text-slate-100"
              >
                <option value="operator">operator</option>
                <option value="admin">admin</option>
                <option value="viewer">viewer</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md cursor-pointer disabled:opacity-50"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pozvat člena</span>
            </button>
          </form>
        </SurfacePanel>
      ) : null}

      <SurfacePanel className="p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-100">Členové workspace ({members.length})</h2>
        <div className="overflow-x-auto border border-[#1E2534] rounded-md">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0B0E14] text-slate-400 border-b border-[#1E2534]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Jméno</th>
                <th className="py-2.5 px-3 font-medium">E-mail</th>
                <th className="py-2.5 px-3 font-medium">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A202E]">
              {members.map((m) => (
                <tr key={m.id} className="hover:bg-[#141925]">
                  <td className="py-2.5 px-3 font-medium text-slate-100">{m.name}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-400">{m.email}</td>
                  <td className="py-2.5 px-3">
                    {canManageTeam ? (
                      <select
                        aria-label={`Role pro ${m.name}`}
                        value={m.role}
                        onChange={(e) =>
                          handleRoleChange(m.id, e.target.value as WorkspaceRole)
                        }
                        className="px-2 py-1 text-xs bg-[#090B10] border border-[#283145] rounded text-slate-200"
                      >
                        <option value="owner">owner</option>
                        <option value="admin">admin</option>
                        <option value="operator">operator</option>
                        <option value="viewer">viewer</option>
                      </select>
                    ) : (
                      <RoleLabel role={m.role} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SurfacePanel>

      {invites.length > 0 ? (
        <SurfacePanel className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-200">Pozvánky ({invites.length})</h2>
          <div className="divide-y divide-[#1E2534]">
            {invites.map((inv) => (
              <div key={inv.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-mono text-slate-200">{inv.email}</span>
                  <span className="mx-2 text-slate-500">·</span>
                  <span className="text-slate-400">role {inv.role}</span>
                </div>
                <span className="font-mono text-amber-300">{inv.status}</span>
              </div>
            ))}
          </div>
        </SurfacePanel>
      ) : null}
    </div>
  );
}

interface PolicyViewProps {
  workspace: Workspace;
  role: WorkspaceRole;
  onRefresh: () => Promise<void>;
}

export function PolicyView({ workspace, role, onRefresh }: PolicyViewProps) {
  const [strictT2Approval, setStrictT2Approval] = useState(workspace.policy.strictT2Approval);
  const [defaultNetworkScope, setDefaultNetworkScope] = useState<NetworkScope>(
    workspace.policy.defaultNetworkScope,
  );
  const [allowlistText, setAllowlistText] = useState(
    workspace.policy.allowlistedHosts.join(', '),
  );
  const [killSwitchActive, setKillSwitchActive] = useState(workspace.policy.killSwitchActive);
  const [localFirstMode, setLocalFirstMode] = useState(workspace.policy.localFirstMode);
  const [localLlmModel, setLocalLlmModel] = useState(workspace.policy.localLlmModel);
  const [preferredProvider, setPreferredProvider] = useState<AiProviderId>(
    workspace.policy.preferredProvider,
  );
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canEdit = role === 'owner' || role === 'admin';

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const hosts = allowlistText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await api.updatePolicy(workspace.id, {
        strictT2Approval,
        defaultNetworkScope,
        allowlistedHosts: hosts,
        killSwitchActive,
        localFirstMode,
        localLlmModel,
        preferredProvider,
      });
      await onRefresh();
      setNotice('Bezpečnostní politika a Local-First nastavení workspace byly uloženy.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení politiky selhalo.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">Zero-Trust Policy Engine & Kill-Switch</h1>
        <p className="mt-1 text-sm text-slate-400">
          Pravidla vyhodnocování nástrojů T0–T4, síťové hranice, SSRF ochrana a nouzové zastavení misí.
        </p>
      </div>

      {notice ? (
        <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-md px-4 py-2.5">
          {notice}
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-md px-4 py-2.5">
          {error}
        </div>
      ) : null}

      <SurfacePanel className="p-5">
        <form onSubmit={handleSave} className="space-y-5">
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#1E2534]">
            <div>
              <div className="text-sm font-semibold text-slate-100">
                Nouzový Kill-Switch workspace
              </div>
              <div className="mt-1 text-xs text-slate-400">
                Okamžitě zablokuje spouštění nových kroků i AI briefů v tomto workspace.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-rose-300 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={killSwitchActive}
                onChange={(e) => setKillSwitchActive(e.target.checked)}
                className="rounded border-rose-500 bg-[#090B10] text-rose-500"
              />
              <ShieldAlert className="w-4 h-4" aria-hidden="true" />
              <span>{killSwitchActive ? 'AKTIVNÍ' : 'Neaktivní'}</span>
            </label>
          </div>

          <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#1E2534]">
            <div>
              <div className="text-sm font-semibold text-slate-100">
                Přísné schvalování T2 nástrojů
              </div>
              <div className="mt-1 text-xs text-slate-400">
                Vyžadovat lidské schválení i pro externí síťové čtení (T2), nejen pro mutace T3/T4.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={strictT2Approval}
                onChange={(e) => setStrictT2Approval(e.target.checked)}
                className="rounded border-slate-600 bg-[#090B10] text-amber-500"
              />
              <span>Vyžadovat schválení T2</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pol-scope" className="block text-xs font-medium text-slate-300 mb-1.5">
                Výchozí síťový scope
              </label>
              <select
                id="pol-scope"
                disabled={!canEdit}
                value={defaultNetworkScope}
                onChange={(e) => setDefaultNetworkScope(e.target.value as NetworkScope)}
                className="w-full px-3 py-2 text-sm bg-[#090B10] border border-[#283145] rounded-md text-slate-100 disabled:opacity-60"
              >
                <option value="offline">offline</option>
                <option value="allowlist">allowlist</option>
                <option value="open">open (SSRF ochrana vždy aktivní)</option>
              </select>
            </div>

            <div>
              <label htmlFor="pol-hosts" className="block text-xs font-medium text-slate-300 mb-1.5">
                Povolené domény v allowlistu (oddělené čárkou)
              </label>
              <input
                id="pol-hosts"
                type="text"
                disabled={!canEdit}
                value={allowlistText}
                onChange={(e) => setAllowlistText(e.target.value)}
                placeholder="api.github.com, generativelanguage.googleapis.com"
                className="w-full px-3 py-2 text-sm font-mono bg-[#090B10] border border-[#283145] rounded-md text-slate-100 disabled:opacity-60"
              />
            </div>

            <div>
              <label htmlFor="pol-provider" className="block text-xs font-medium text-slate-300 mb-1.5">
                Výchozí AI brána
              </label>
              <select
                id="pol-provider"
                disabled={!canEdit}
                value={preferredProvider}
                onChange={(e) => setPreferredProvider(e.target.value as AiProviderId)}
                className="w-full px-3 py-2 text-sm bg-[#090B10] border border-[#283145] rounded-md text-slate-100 disabled:opacity-60"
              >
                <option value="deterministic_fallback">Lokální deterministický engine (bez klíče)</option>
                <option value="local_ollama">Lokální Ollama / llama.cpp</option>
                <option value="gemini">Google Gemini (serverový klíč)</option>
                <option value="openrouter">OpenRouter (serverový klíč)</option>
                <option value="openai">OpenAI (serverový klíč)</option>
                <option value="anthropic">Anthropic (serverový klíč)</option>
              </select>
            </div>

            <div>
              <label htmlFor="pol-local-model" className="block text-xs font-medium text-slate-300 mb-1.5">
                Výchozí model lokálního runtime (Ollama / llama.cpp)
              </label>
              <input
                id="pol-local-model"
                type="text"
                disabled={!canEdit}
                value={localLlmModel}
                onChange={(e) => setLocalLlmModel(e.target.value)}
                placeholder="llama3.2"
                className="w-full px-3 py-2 text-sm font-mono bg-[#090B10] border border-[#283145] rounded-md text-slate-100 disabled:opacity-60"
              />
            </div>
          </div>

          <div className="flex items-start justify-between gap-4 pt-3 border-t border-[#1E2534]">
            <div>
              <div className="text-sm font-semibold text-slate-100">
                Zero-API-Key Local-First režim
              </div>
              <div className="mt-1 text-xs text-slate-400">
                Upřednostní lokální LLM nebo deterministický engine bez nutnosti placených klíčů. Případné serverové klíče poskytovatelů se nastavují výhradně v prostředí serveru.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-emerald-300 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={localFirstMode}
                onChange={(e) => setLocalFirstMode(e.target.checked)}
                className="rounded border-emerald-500 bg-[#090B10] text-emerald-500"
              />
              <span>Local-First aktivní</span>
            </label>
          </div>

          {canEdit ? (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Ukládám…' : 'Uložit politiku workspace'}
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-400">
              Úpravu bezpečnostních politik mohou provádět pouze role admin a owner.
            </div>
          )}
        </form>
      </SurfacePanel>
    </div>
  );
}
