import crypto from 'node:crypto';
import type {
  CreditLedgerEntry,
  LedgerEntryType,
  PlanDefinition,
  PlanTier,
  Workspace,
} from '../../src/shared/types.ts';

export const PLAN_CATALOG: Record<PlanTier, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free Sandbox',
    audience: 'Pro individuální testování a lokální prototypování',
    monthlyPriceUsd: 0,
    includedCredits: 100,
    maxMembers: 2,
    maxConcurrentMissions: 2,
    allowedScopes: ['offline', 'allowlist'],
    slaLabel: 'Komunitní podpora',
  },
  starter: {
    id: 'starter',
    name: 'Starter Studio',
    audience: 'Pro malé týmy spouštějící první produkční workflow',
    monthlyPriceUsd: 29,
    includedCredits: 600,
    maxMembers: 5,
    maxConcurrentMissions: 5,
    allowedScopes: ['offline', 'allowlist'],
    slaLabel: '99.5 % dostupnost',
  },
  pro: {
    id: 'pro',
    name: 'Pro Control',
    audience: 'Pro rostoucí týmy s řízeným schvalováním a multi-provider AI',
    monthlyPriceUsd: 99,
    includedCredits: 2500,
    maxMembers: 15,
    maxConcurrentMissions: 15,
    allowedScopes: ['offline', 'allowlist', 'open'],
    slaLabel: '99.9 % SLA · Prioritní fronta',
  },
  team: {
    id: 'team',
    name: 'Team Operations',
    audience: 'Pro provozní organizace s auditem, RBAC a sdíleným rozpočtem',
    monthlyPriceUsd: 249,
    includedCredits: 8000,
    maxMembers: 50,
    maxConcurrentMissions: 40,
    allowedScopes: ['offline', 'allowlist', 'open'],
    slaLabel: '99.95 % SLA · Auditní exporty',
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise Sovereign',
    audience: 'Pro regulované podniky s dedikovanou izolací a vlastním LLM',
    monthlyPriceUsd: 890,
    includedCredits: 35000,
    maxMembers: 500,
    maxConcurrentMissions: 200,
    allowedScopes: ['offline', 'allowlist', 'open'],
    slaLabel: '99.99 % SLA · Vyhrazený okruh',
  },
};

export interface CreditPackage {
  id: 'pack_100' | 'pack_500' | 'pack_2000';
  label: string;
  credits: number;
  priceUsd: number;
}

export const CREDIT_PACKAGES: Record<CreditPackage['id'], CreditPackage> = {
  pack_100: { id: 'pack_100', label: 'Startovní balíček 100 kreditů', credits: 100, priceUsd: 12 },
  pack_500: { id: 'pack_500', label: 'Provozní balíček 500 kreditů', credits: 500, priceUsd: 49 },
  pack_2000: { id: 'pack_2000', label: 'Produkční balíček 2 000 kreditů', credits: 2000, priceUsd: 169 },
};

export interface ApplyCreditMutationParams {
  workspace: Workspace;
  ledger: CreditLedgerEntry[];
  idempotencyKey: string;
  type: LedgerEntryType;
  delta: number;
  description: string;
  referenceId: string;
  actorUserId: string;
}

export interface ApplyCreditMutationResult {
  ok: boolean;
  duplicate: boolean;
  error?: string;
  entry?: CreditLedgerEntry;
  newBalance: number;
}

export function applyCreditMutation(params: ApplyCreditMutationParams): ApplyCreditMutationResult {
  const existing = params.ledger.find(
    (item) =>
      item.workspaceId === params.workspace.id && item.idempotencyKey === params.idempotencyKey,
  );
  if (existing) {
    return {
      ok: true,
      duplicate: true,
      entry: existing,
      newBalance: params.workspace.creditBalance,
    };
  }

  if (!Number.isInteger(params.delta) || params.delta === 0) {
    return {
      ok: false,
      duplicate: false,
      error: 'Změna kreditů musí být nenulové celé číslo.',
      newBalance: params.workspace.creditBalance,
    };
  }

  const nextBalance = params.workspace.creditBalance + params.delta;
  if (nextBalance < 0) {
    return {
      ok: false,
      duplicate: false,
      error: `Nedostatečný zůstatek kreditů (požadováno ${Math.abs(params.delta)}, dostupných ${params.workspace.creditBalance}).`,
      newBalance: params.workspace.creditBalance,
    };
  }

  params.workspace.creditBalance = nextBalance;

  const entry: CreditLedgerEntry = {
    id: `led_${crypto.randomUUID().slice(0, 12)}`,
    workspaceId: params.workspace.id,
    idempotencyKey: params.idempotencyKey,
    type: params.type,
    amount: params.delta,
    balanceAfter: nextBalance,
    description: params.description,
    referenceId: params.referenceId,
    actorUserId: params.actorUserId,
    createdAt: new Date().toISOString(),
  };

  params.ledger.unshift(entry);

  return {
    ok: true,
    duplicate: false,
    entry,
    newBalance: nextBalance,
  };
}

export function computeWebhookSignature(payloadString: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadString, 'utf8').digest('hex');
}

export function verifyWebhookSignature(
  payloadString: string,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) {
    return false;
  }
  const normalized = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice('sha256='.length)
    : signatureHeader;
  const expected = computeWebhookSignature(payloadString, secret);
  if (normalized.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(normalized, 'utf8'), Buffer.from(expected, 'utf8'));
}
