import { useState, type FormEvent } from 'react';
import { CreditCard, Webhook } from 'lucide-react';
import type {
  CreditLedgerEntry,
  PlanDefinition,
  PlanTier,
  Workspace,
  WorkspaceRole,
} from '../shared/types.ts';
import { api } from '../lib/api.ts';
import { MetricCell, SurfacePanel } from './studio-ui.tsx';

interface BillingViewProps {
  workspace: Workspace;
  role: WorkspaceRole;
  plans: PlanDefinition[];
  creditPackages: Array<{
    id: 'pack_100' | 'pack_500' | 'pack_2000';
    label: string;
    credits: number;
    priceUsd: number;
  }>;
  ledger: CreditLedgerEntry[];
  stripeConfigured: boolean;
  onRefresh: () => Promise<void>;
}

export function BillingView({
  workspace,
  role,
  plans,
  creditPackages,
  ledger,
  stripeConfigured,
  onRefresh,
}: BillingViewProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [internalCredits, setInternalCredits] = useState(200);
  const [internalReason, setInternalReason] = useState('Lokální testovací alokace');
  const [webhookEventId, setWebhookEventId] = useState(`evt_stripe_${Date.now()}`);
  const [webhookCredits, setWebhookCredits] = useState(250);

  const canManageBilling = role === 'owner' || role === 'admin';

  async function handleInternalGrant(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy('internal');
    try {
      const key = `internal_grant_${workspace.id}_${Date.now()}`;
      const res = await api.grantInternalCredits(
        workspace.id,
        Number(internalCredits),
        internalReason,
        key,
      );
      await onRefresh();
      setNotice(`Interní kredity připsány. Nový zůstatek: ${res.newBalance} kr.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Interní připsání kreditů selhalo.');
    } finally {
      setBusy(null);
    }
  }

  async function handleTopUp(packageId: 'pack_100' | 'pack_500' | 'pack_2000') {
    setError(null);
    setNotice(null);
    setBusy(packageId);
    try {
      const idempotencyKey = `ui_topup_${workspace.id}_${packageId}_${Date.now()}`;
      const res = await api.topUpCredits(workspace.id, packageId, idempotencyKey);
      await onRefresh();
      setNotice(`Kredity připsány. Aktuální zůstatek: ${res.newBalance} kr.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dobití kreditů selhalo.');
    } finally {
      setBusy(null);
    }
  }

  async function handlePlanSwitch(plan: PlanTier) {
    setError(null);
    setNotice(null);
    setBusy(plan);
    try {
      await api.switchPlan(workspace.id, plan);
      await onRefresh();
      setNotice(`Tarif workspace byl přepnut na ${plan}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Změna tarifu selhala.');
    } finally {
      setBusy(null);
    }
  }

  async function handleWebhookTest(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy('webhook');
    try {
      const res = await api.triggerTestWebhook(
        workspace.id,
        webhookEventId,
        Number(webhookCredits),
      );
      await onRefresh();
      setNotice(
        res.duplicate
          ? `Webhook "${webhookEventId}" již byl dříve zpracován (idempotence zabránila dvojímu připsání).`
          : `Platební webhook zpracován. Nový zůstatek: ${res.newBalance} kr.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Webhook volání selhalo.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">Kredity, Tarify & Účetní kniha</h1>
        <p className="mt-1 text-sm text-slate-400">
          Transakční evidence kreditů s idempotency klíči, tarify pro týmy a ověření platebních webhooků.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCell
          label="Aktuální zůstatek"
          value={`${workspace.creditBalance} kr.`}
          subtext={`Tarif ${workspace.plan}`}
        />
        <MetricCell
          label="Měsíční kreditní kvóta"
          value={`${workspace.monthlyCreditQuota} kr.`}
          subtext="Obnovuje se měsíčně"
        />
        <MetricCell
          label="Záznamů v účetní knize"
          value={ledger.length}
          subtext="Neměnný auditní ledger"
        />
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

      {!canManageBilling ? (
        <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-md px-4 py-3">
          Správa fakturace a změna tarifu je povolena pouze rolím admin a owner.
        </div>
      ) : null}

      {/* Credit Top-up Packages */}
      <SurfacePanel className="p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-100">Okamžité dobití kreditů</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {creditPackages.map((pkg) => (
            <div
              key={pkg.id}
              className="bg-[#0B0E14] border border-[#232B3B] rounded-md p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="text-sm font-semibold text-slate-100">{pkg.label}</div>
                <div className="mt-1 text-xl font-mono tabular-nums font-bold text-amber-400">
                  ${pkg.priceUsd}
                </div>
                <div className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
                  +{pkg.credits} kreditů do workspace
                </div>
              </div>
              <button
                type="button"
                disabled={!canManageBilling || busy === pkg.id}
                onClick={() => handleTopUp(pkg.id)}
                className={`inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded transition-colors cursor-pointer disabled:opacity-40 ${
                  pkg.id === 'pack_500'
                    ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                    : 'bg-[#181F2E] hover:bg-[#222B3F] text-slate-100 border border-[#2C364C]'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{busy === pkg.id ? 'Připisuji…' : 'Dobít balíček'}</span>
              </button>
            </div>
          ))}
        </div>
      </SurfacePanel>

      {/* Plan Comparison Matrix */}
      <SurfacePanel className="p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-100">Komerční tarify PavelAI Studio</h2>
        <div className="overflow-x-auto border border-[#1E2534] rounded-md">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0B0E14] text-slate-400 border-b border-[#1E2534]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Tarif</th>
                <th className="py-2.5 px-3 font-medium text-right">Cena / měsíc</th>
                <th className="py-2.5 px-3 font-medium text-right">Kredity</th>
                <th className="py-2.5 px-3 font-medium text-right">Členové</th>
                <th className="py-2.5 px-3 font-medium">Síťové režimy</th>
                <th className="py-2.5 px-3 font-medium text-right">Akce</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A202E]">
              {plans.map((plan) => {
                const isCurrent = workspace.plan === plan.id;
                return (
                  <tr key={plan.id} className="hover:bg-[#141925]">
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-100">{plan.name}</div>
                      <div className="text-slate-400">{plan.audience}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200">
                      ${plan.monthlyPriceUsd}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200">
                      {plan.includedCredits}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200">
                      {plan.maxMembers}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-300">
                      {plan.allowedScopes.join(', ')}
                    </td>
                    <td className="py-3 px-3 text-right">
                      {isCurrent ? (
                        <span className="text-emerald-300 font-medium">Aktivní tarif</span>
                      ) : (
                        <button
                          type="button"
                          disabled={!canManageBilling || busy === plan.id}
                          onClick={() => handlePlanSwitch(plan.id)}
                          className="px-3 py-1.5 text-xs font-medium bg-[#181F2E] hover:bg-[#222B3F] text-slate-200 border border-[#2C364C] rounded cursor-pointer disabled:opacity-40"
                        >
                          Přepnout
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SurfacePanel>

      {/* Internal Local-First Credit Grant (Zero-Stripe Mode) */}
      {canManageBilling ? (
        <SurfacePanel className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-100">
              Interní lokální dobíjení kreditů (bez Stripe klíčů)
            </h2>
            <span className="text-xs font-mono text-emerald-300">
              {stripeConfigured ? 'Stripe webhook aktivní' : 'Lokální interní účetní kniha'}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            V lokálním nebo offline režimu může správce kdykoli bezpečně alokovat kredity do účetní knihy workspace bez externí platební brány.
          </p>
          <form onSubmit={handleInternalGrant} className="flex flex-wrap items-end gap-3">
            <div className="w-36">
              <label htmlFor="int-credits" className="block text-xs text-slate-300 mb-1">
                Počet kreditů
              </label>
              <input
                id="int-credits"
                type="number"
                min={10}
                max={10000}
                required
                value={internalCredits}
                onChange={(e) => setInternalCredits(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#090B10] border border-[#283145] rounded-md text-slate-100"
              />
            </div>
            <div className="flex-1 min-w-[220px]">
              <label htmlFor="int-reason" className="block text-xs text-slate-300 mb-1">
                Důvod alokace
              </label>
              <input
                id="int-reason"
                type="text"
                minLength={3}
                required
                value={internalReason}
                onChange={(e) => setInternalReason(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#283145] rounded-md text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={busy === 'internal'}
              className="px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md cursor-pointer disabled:opacity-50"
            >
              {busy === 'internal' ? 'Připisuji…' : 'Připsat interní kredity'}
            </button>
          </form>
        </SurfacePanel>
      ) : null}

      {/* Billing Webhook Test */}
      <SurfacePanel className="p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Webhook className="w-4 h-4 text-amber-400" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-100">
            Test idempotence platebního webhooku (/api/webhooks/billing)
          </h2>
        </div>
        <p className="text-xs text-slate-400">
          Volitelný webhook endpoint pro Stripe nebo externí fakturaci. Odešlete opakovaně stejné eventId pro ověření ochrany proti dvojímu připsání.
        </p>
        <form onSubmit={handleWebhookTest} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <label htmlFor="wh-event-id" className="block text-xs text-slate-300 mb-1">
              ID události (eventId)
            </label>
            <input
              id="wh-event-id"
              type="text"
              required
              value={webhookEventId}
              onChange={(e) => setWebhookEventId(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-[#090B10] border border-[#283145] rounded-md text-slate-100"
            />
          </div>
          <div className="w-36">
            <label htmlFor="wh-credits" className="block text-xs text-slate-300 mb-1">
              Kredity
            </label>
            <input
              id="wh-credits"
              type="number"
              min={1}
              max={10000}
              required
              value={webhookCredits}
              onChange={(e) => setWebhookCredits(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#090B10] border border-[#283145] rounded-md text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={busy === 'webhook'}
            className="px-4 py-2 text-xs font-semibold bg-[#181F2E] hover:bg-[#222B3F] text-slate-100 border border-[#2C364C] rounded-md cursor-pointer disabled:opacity-50"
          >
            Odeslat webhook
          </button>
        </form>
      </SurfacePanel>

      {/* Credit Ledger Table */}
      <SurfacePanel className="p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-100">Účetní kniha kreditů (Credit Ledger)</h2>
        <div className="overflow-x-auto border border-[#1E2534] rounded-md">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0B0E14] text-slate-400 border-b border-[#1E2534]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Typ</th>
                <th className="py-2.5 px-3 font-medium">Popis</th>
                <th className="py-2.5 px-3 font-medium">Idempotency klíč</th>
                <th className="py-2.5 px-3 font-medium text-right">Změna</th>
                <th className="py-2.5 px-3 font-medium text-right">Zůstatek po</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A202E]">
              {ledger.map((row) => (
                <tr key={row.id} className="hover:bg-[#141925]">
                  <td className="py-2.5 px-3 font-mono text-slate-300">{row.type}</td>
                  <td className="py-2.5 px-3 text-slate-200">{row.description}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-500">{row.idempotencyKey}</td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                      row.amount >= 0 ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {row.amount >= 0 ? `+${row.amount}` : row.amount}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">
                    {row.balanceAfter}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SurfacePanel>
    </div>
  );
}
