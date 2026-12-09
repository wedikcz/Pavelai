import type {
  NetworkScope,
  PolicyTier,
  WorkspacePolicyConfig,
  WorkspaceRole,
} from '../../src/shared/types.ts';

export type RbacPermission =
  | 'workspace:read'
  | 'workspace:update'
  | 'workspace:delete'
  | 'mission:read'
  | 'mission:create'
  | 'mission:run'
  | 'mission:kill'
  | 'approval:decide'
  | 'brief:generate'
  | 'billing:read'
  | 'billing:manage'
  | 'team:read'
  | 'team:invite'
  | 'team:manage_roles'
  | 'policy:update'
  | 'report:export';

const ROLE_PERMISSIONS: Record<WorkspaceRole, ReadonlySet<RbacPermission>> = {
  viewer: new Set<RbacPermission>([
    'workspace:read',
    'mission:read',
    'billing:read',
    'team:read',
    'report:export',
  ]),
  operator: new Set<RbacPermission>([
    'workspace:read',
    'mission:read',
    'mission:create',
    'mission:run',
    'mission:kill',
    'approval:decide',
    'brief:generate',
    'billing:read',
    'team:read',
    'report:export',
  ]),
  admin: new Set<RbacPermission>([
    'workspace:read',
    'workspace:update',
    'mission:read',
    'mission:create',
    'mission:run',
    'mission:kill',
    'approval:decide',
    'brief:generate',
    'billing:read',
    'billing:manage',
    'team:read',
    'team:invite',
    'team:manage_roles',
    'policy:update',
    'report:export',
  ]),
  owner: new Set<RbacPermission>([
    'workspace:read',
    'workspace:update',
    'workspace:delete',
    'mission:read',
    'mission:create',
    'mission:run',
    'mission:kill',
    'approval:decide',
    'brief:generate',
    'billing:read',
    'billing:manage',
    'team:read',
    'team:invite',
    'team:manage_roles',
    'policy:update',
    'report:export',
  ]),
};

export function hasPermission(role: WorkspaceRole, permission: RbacPermission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export interface ToolSpec {
  name: string;
  tier: PolicyTier;
  requiresNetwork: boolean;
  defaultCredits: number;
  description: string;
}

export const TOOL_CATALOG: Record<string, ToolSpec> = {
  workspace_context_scan: {
    name: 'workspace_context_scan',
    tier: 'T0',
    requiresNetwork: false,
    defaultCredits: 2,
    description: 'Čtení struktury a konfigurace aktivního workspace',
  },
  evidence_cross_check: {
    name: 'evidence_cross_check',
    tier: 'T1',
    requiresNetwork: false,
    defaultCredits: 3,
    description: 'Verifikace důkazních tvrzení proti interním logům',
  },
  artifact_sha256_seal: {
    name: 'artifact_sha256_seal',
    tier: 'T1',
    requiresNetwork: false,
    defaultCredits: 2,
    description: 'Výpočet SHA-256 kontrolního podpisu výstupního manifestu',
  },
  external_gateway_fetch: {
    name: 'external_gateway_fetch',
    tier: 'T2',
    requiresNetwork: true,
    defaultCredits: 6,
    description: 'Dotaz na externí API nebo AI gateway podle síťového scope',
  },
  schema_migration_apply: {
    name: 'schema_migration_apply',
    tier: 'T3',
    requiresNetwork: false,
    defaultCredits: 8,
    description: 'Zápisová mutace datového modelu či politik workspace',
  },
  production_deploy_release: {
    name: 'production_deploy_release',
    tier: 'T4',
    requiresNetwork: true,
    defaultCredits: 12,
    description: 'Kritické produkční nasazení nebo změna fakturační infrastruktury',
  },
};

function isPrivateIpv4Octets(octets: number[]): boolean {
  if (octets.length !== 4 || octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateOrLoopbackIp(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    return isPrivateIpv4Octets(ipv4Match.slice(1).map((part) => Number(part)));
  }

  // IPv4-mapped IPv6 (both dotted ::ffff:127.0.0.1 and normalized hex ::ffff:7f00:1)
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice('::ffff:'.length);
    const dotted = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(mapped);
    if (dotted) {
      return isPrivateIpv4Octets(dotted.slice(1).map((part) => Number(part)));
    }
    const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexPair) {
      const hi = Number.parseInt(hexPair[1], 16);
      const lo = Number.parseInt(hexPair[2], 16);
      return isPrivateIpv4Octets([
        (hi >> 8) & 0xff,
        hi & 0xff,
        (lo >> 8) & 0xff,
        lo & 0xff,
      ]);
    }
    return true;
  }

  // IPv6 unique local / link-local
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
    return true;
  }

  return false;
}

export interface SsrfValidationResult {
  allowed: boolean;
  reason?: string;
  hostname?: string;
}

export function validateSafeExternalUrl(
  rawUrl: string,
  networkScope: NetworkScope,
  allowlistedHosts: string[],
): SsrfValidationResult {
  if (networkScope === 'offline') {
    return {
      allowed: false,
      reason: 'Síťový režim offline blokuje jakékoli odchozí síťové požadavky.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      allowed: false,
      reason: 'Neplatný formát cílové URL adresy.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      allowed: false,
      reason: `Nepovolený protokol ${parsed.protocol}; povoleny jsou pouze http/https.`,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackIp(hostname)) {
    return {
      allowed: false,
      reason: `SSRF ochrana zablokovala interní nebo loopback adresu (${hostname}).`,
    };
  }

  if (networkScope === 'allowlist') {
    const normalizedAllowlist = allowlistedHosts
      .map((h) => h.trim().toLowerCase())
      .filter((h) => h.length > 0 && h !== '*' && !isPrivateOrLoopbackIp(h));
    const isListed = normalizedAllowlist.some(
      (allowedHost) => hostname === allowedHost || hostname.endsWith(`.${allowedHost}`),
    );
    if (!isListed) {
      return {
        allowed: false,
        reason: `Hostitel ${hostname} není v povoleném allowlistu workspace.`,
      };
    }
  }

  return { allowed: true, hostname };
}

export type PolicyDecisionVerdict = 'allow' | 'require_approval' | 'deny';

export interface PolicyEvaluationInput {
  toolName: string;
  networkScope: NetworkScope;
  policyConfig: WorkspacePolicyConfig;
  targetUrl?: string;
  targetResource?: string;
  remainingMissionBudget: number;
  workspaceCreditBalance: number;
  alreadyApprovedForTarget?: boolean;
}

export interface PolicyEvaluationResult {
  verdict: PolicyDecisionVerdict;
  tier: PolicyTier | 'UNKNOWN';
  creditCost: number;
  reason: string;
  targetResource: string;
}

export function evaluateToolPolicy(input: PolicyEvaluationInput): PolicyEvaluationResult {
  if (input.policyConfig.killSwitchActive) {
    return {
      verdict: 'deny',
      tier: 'UNKNOWN',
      creditCost: 0,
      reason: 'Bezpečnostní kill-switch workspace je aktivní — všechna spuštění jsou pozastavena.',
      targetResource: input.targetResource ?? input.toolName,
    };
  }

  const spec = TOOL_CATALOG[input.toolName];
  if (!spec) {
    return {
      verdict: 'deny',
      tier: 'UNKNOWN',
      creditCost: 0,
      reason: `Neznámý nástroj "${input.toolName}" byl odmítnut politikou zero-trust.`,
      targetResource: input.targetResource ?? input.toolName,
    };
  }

  if (input.workspaceCreditBalance < spec.defaultCredits) {
    return {
      verdict: 'deny',
      tier: spec.tier,
      creditCost: spec.defaultCredits,
      reason: `Nedostatečný zůstatek kreditů workspace (${input.workspaceCreditBalance} < ${spec.defaultCredits}).`,
      targetResource: input.targetResource ?? spec.name,
    };
  }

  if (input.remainingMissionBudget < spec.defaultCredits) {
    return {
      verdict: 'deny',
      tier: spec.tier,
      creditCost: spec.defaultCredits,
      reason: `Krok by překročil zbývající rozpočet mise (${input.remainingMissionBudget} < ${spec.defaultCredits}).`,
      targetResource: input.targetResource ?? spec.name,
    };
  }

  if (spec.requiresNetwork) {
    if (input.networkScope === 'offline') {
      return {
        verdict: 'deny',
        tier: spec.tier,
        creditCost: spec.defaultCredits,
        reason: `Nástroj ${spec.name} vyžaduje síťové spojení, ale mise běží v režimu offline.`,
        targetResource: input.targetUrl ?? input.targetResource ?? spec.name,
      };
    }

    if (input.targetUrl) {
      const ssrfCheck = validateSafeExternalUrl(
        input.targetUrl,
        input.networkScope,
        input.policyConfig.allowlistedHosts,
      );
      if (!ssrfCheck.allowed) {
        return {
          verdict: 'deny',
          tier: spec.tier,
          creditCost: spec.defaultCredits,
          reason: ssrfCheck.reason ?? 'Síťový přístup byl odmítnut.',
          targetResource: input.targetUrl,
        };
      }
    }
  }

  const resolvedTarget = input.targetResource ?? input.targetUrl ?? spec.name;

  if (spec.tier === 'T3' || spec.tier === 'T4') {
    if (input.alreadyApprovedForTarget) {
      return {
        verdict: 'allow',
        tier: spec.tier,
        creditCost: spec.defaultCredits,
        reason: `Akce ${spec.tier} schválena operátorem pro cíl ${resolvedTarget}.`,
        targetResource: resolvedTarget,
      };
    }
    return {
      verdict: 'require_approval',
      tier: spec.tier,
      creditCost: spec.defaultCredits,
      reason: `Kritický tier ${spec.tier} vždy vyžaduje explicitní lidské schválení pro cíl ${resolvedTarget}.`,
      targetResource: resolvedTarget,
    };
  }

  if (spec.tier === 'T2' && input.policyConfig.strictT2Approval && !input.alreadyApprovedForTarget) {
    return {
      verdict: 'require_approval',
      tier: spec.tier,
      creditCost: spec.defaultCredits,
      reason: `Přísný režim workspace vyžaduje schválení nástroje T2 (${spec.name}).`,
      targetResource: resolvedTarget,
    };
  }

  return {
    verdict: 'allow',
    tier: spec.tier,
    creditCost: spec.defaultCredits,
    reason: `Politika povolila spuštění nástroje ${spec.name} (${spec.tier}).`,
    targetResource: resolvedTarget,
  };
}
