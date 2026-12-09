import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  PublicUser,
  StudioDatabase,
  UserRecord,
  Workspace,
} from '../../src/shared/types.ts';
import { advanceMissionDag, createMissionWithDag } from './orchestrator.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const getDbPath = () =>
  process.env.PAVELAI_DB_PATH
    ? path.resolve(process.cwd(), process.env.PAVELAI_DB_PATH)
    : path.join(DATA_DIR, 'pavelai-db.json');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.createdAt,
  };
}

function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

export function createSeedDatabase(): StudioDatabase {
  const now = new Date().toISOString();
  const sixDaysAgo = isoHoursAgo(24 * 6);
  const twoDaysAgo = isoHoursAgo(24 * 2);
  const sixHoursAgo = isoHoursAgo(6);

  const demoUserId = 'usr_demo_owner';
  const operatorUserId = 'usr_demo_operator';
  const viewerUserId = 'usr_demo_viewer';

  const workspaceAId = 'ws_pavelai_core';
  const workspaceBId = 'ws_sandbox_edge';

  const workspaceA: Workspace = {
    id: workspaceAId,
    name: 'PavelAI Core Lab',
    slug: 'pavelai-core-lab',
    plan: 'pro',
    creditBalance: 2450,
    monthlyCreditQuota: 2500,
    policy: {
      strictT2Approval: false,
      defaultNetworkScope: 'allowlist',
      allowlistedHosts: ['api.github.com', 'generativelanguage.googleapis.com', 'openrouter.ai'],
      killSwitchActive: false,
      preferredProvider: 'deterministic_fallback',
      localFirstMode: true,
      localLlmModel: 'llama3.2',
    },
    createdByUserId: demoUserId,
    createdAt: sixDaysAgo,
  };

  const workspaceB: Workspace = {
    id: workspaceBId,
    name: 'Edge Telemetry Sandbox',
    slug: 'edge-telemetry-sandbox',
    plan: 'starter',
    creditBalance: 540,
    monthlyCreditQuota: 600,
    policy: {
      strictT2Approval: true,
      defaultNetworkScope: 'offline',
      allowlistedHosts: [],
      killSwitchActive: false,
      preferredProvider: 'deterministic_fallback',
      localFirstMode: true,
      localLlmModel: 'llama3.2',
    },
    createdByUserId: demoUserId,
    createdAt: twoDaysAgo,
  };

  const db: StudioDatabase = {
    users: [
      {
        id: demoUserId,
        email: 'architekt@pavelai.cz',
        name: 'Pavel Novák',
        passwordHash: hashPassword('PavelAI-Studio-Demo-2026!'),
        createdAt: sixDaysAgo,
      },
      {
        id: operatorUserId,
        email: 'operator@pavelai.cz',
        name: 'Klára Dvořáková',
        passwordHash: hashPassword('Operator-Pass-2026!'),
        createdAt: sixDaysAgo,
      },
      {
        id: viewerUserId,
        email: 'auditor@pavelai.cz',
        name: 'Tomáš Svoboda',
        passwordHash: hashPassword('Auditor-Pass-2026!'),
        createdAt: sixDaysAgo,
      },
    ],
    sessions: [],
    workspaces: [workspaceA, workspaceB],
    members: [
      {
        id: 'mem_1',
        workspaceId: workspaceAId,
        userId: demoUserId,
        email: 'architekt@pavelai.cz',
        name: 'Pavel Novák',
        role: 'owner',
        joinedAt: sixDaysAgo,
      },
      {
        id: 'mem_2',
        workspaceId: workspaceAId,
        userId: operatorUserId,
        email: 'operator@pavelai.cz',
        name: 'Klára Dvořáková',
        role: 'operator',
        joinedAt: sixDaysAgo,
      },
      {
        id: 'mem_3',
        workspaceId: workspaceAId,
        userId: viewerUserId,
        email: 'auditor@pavelai.cz',
        name: 'Tomáš Svoboda',
        role: 'viewer',
        joinedAt: sixDaysAgo,
      },
      {
        id: 'mem_4',
        workspaceId: workspaceBId,
        userId: demoUserId,
        email: 'architekt@pavelai.cz',
        name: 'Pavel Novák',
        role: 'owner',
        joinedAt: twoDaysAgo,
      },
    ],
    invites: [
      {
        id: 'inv_seed_1',
        workspaceId: workspaceAId,
        email: 'secops@pavelai.cz',
        role: 'admin',
        token: 'inv_tok_seed_secops',
        status: 'pending',
        invitedByUserId: demoUserId,
        createdAt: twoDaysAgo,
      },
    ],
    ledger: [
      {
        id: 'led_seed_1',
        workspaceId: workspaceAId,
        idempotencyKey: 'seed_grant_core_lab',
        type: 'grant',
        amount: 2500,
        balanceAfter: 2500,
        description: 'Měsíční alokace tarifu Pro Control',
        referenceId: workspaceAId,
        actorUserId: demoUserId,
        createdAt: sixDaysAgo,
      },
      {
        id: 'led_seed_2',
        workspaceId: workspaceBId,
        idempotencyKey: 'seed_grant_edge_sandbox',
        type: 'grant',
        amount: 540,
        balanceAfter: 540,
        description: 'Měsíční alokace tarifu Starter Studio',
        referenceId: workspaceBId,
        actorUserId: demoUserId,
        createdAt: twoDaysAgo,
      },
    ],
    missions: [],
    tasks: [],
    events: [],
    evidence: [],
    approvals: [],
    artifacts: [],
    briefs: [
      {
        id: 'brf_seed_1',
        workspaceId: workspaceAId,
        title: 'Zero-Trust brána pro multi-tenantní orchestraci',
        prompt: 'Navrhni izolaci dat, transakční účtování kreditů a lidské schvalování rizikových kroků.',
        providerRequested: 'deterministic_fallback',
        providerUsed: 'deterministic_fallback',
        fallbackUsed: false,
        modelName: 'pavelai-deterministic-architect-v1',
        summary:
          'Architektura spojuje deterministický Task DAG se striktním ověřováním workspaceId na každém endpointu a dvoufázovým lidským schvalováním pro akce úrovně T3/T4.',
        architectureNotes: [
          'Oddělení datových kolekcí pomocí povinného workspaceId a RBAC oprávnění (owner, admin, operator, viewer).',
          'Idempotentní účetní kniha kreditů s kontrolou zůstatku před rezervací mise.',
          'Monotónní seq event stream pro auditovatelnou rekonstrukci stavu každé mise.',
        ],
        riskChecklist: [
          'SSRF ochrana blokuje privátní a loopback rozsahy na všech externích URL.',
          'Neznámé nástroje jsou okamžitě zamítnuty v Policy Engine.',
          'Kritické nasazovací kroky T4 vyžadují potvrzení konkrétního cílového zdroje.',
        ],
        creditCost: 4,
        promptTokens: 310,
        completionTokens: 540,
        createdByUserId: demoUserId,
        createdAt: twoDaysAgo,
      },
    ],
  };

  // Seed Mission 1 (6 days ago): Completed offline self-healed audit
  const { mission: mHist } = createMissionWithDag({
    db,
    workspace: workspaceA,
    userId: demoUserId,
    userEmail: 'architekt@pavelai.cz',
    title: 'Baseline bezpečnostní audit tenantů',
    objective: 'Ověřit multi-tenantní izolaci a zapečetit výchozí manifest bez externí sítě.',
    networkScope: 'offline',
    provider: 'deterministic_fallback',
    budgetCredits: 40,
    requireDeploymentStep: false,
    simulateFault: false,
    createdAtOverride: sixDaysAgo,
  });
  advanceMissionDag(db, workspaceA, mHist, 'architekt@pavelai.cz');
  const mHistApproval = db.approvals.find((a) => a.missionId === mHist.id && a.status === 'pending');
  if (mHistApproval) {
    mHistApproval.status = 'approved';
    mHistApproval.decidedByUserId = demoUserId;
    mHistApproval.decisionNote = 'Baseline audit schválen.';
    mHistApproval.decidedAt = sixDaysAgo;
    advanceMissionDag(db, workspaceA, mHist, 'architekt@pavelai.cz');
  }

  mHist.assistantSummary =
    'Baseline audit potvrdil plnou izolaci dat podle workspaceId a bezchybné zapečetění manifestu bez přístupu k externí síti.';
  mHist.architectureNotes = [
    'Ověřena RBAC oprávnění napříč rolemi owner, operator a viewer.',
    'Auditní události uloženy v monotónní posloupnosti bez výpadků.',
  ];
  mHist.riskChecklist = [
    'Síťový režim offline ověřen — žádné odchozí požadavky.',
    'Finální výstup zapečetěn kontrolním součtem SHA-256.',
  ];
  mHist.providerUsed = 'deterministic_fallback';
  mHist.modelName = 'pavelai-deterministic-architect-v1';

  // Seed Mission 2 (6 hours ago): Self-healed & completed mission within 24h window
  const { mission: m2 } = createMissionWithDag({
    db,
    workspace: workspaceA,
    userId: demoUserId,
    userEmail: 'architekt@pavelai.cz',
    title: 'Offline forenzní audit souběhů',
    objective: 'Prověřit deterministický DAG, self-healing smyčku a zapečetit důkazní manifest.',
    networkScope: 'offline',
    provider: 'deterministic_fallback',
    budgetCredits: 40,
    requireDeploymentStep: false,
    simulateFault: true,
    createdAtOverride: sixHoursAgo,
  });
  advanceMissionDag(db, workspaceA, m2, 'architekt@pavelai.cz');
  const m2Approval = db.approvals.find((a) => a.missionId === m2.id && a.status === 'pending');
  if (m2Approval) {
    m2Approval.status = 'approved';
    m2Approval.decidedByUserId = demoUserId;
    m2Approval.decisionNote = 'Schváleno při úvodní inicializaci auditního okruhu.';
    m2Approval.decidedAt = sixHoursAgo;
    advanceMissionDag(db, workspaceA, m2, 'architekt@pavelai.cz');
  }
  m2.assistantSummary =
    'Forenzní kontrola zachytila simulovaný výpadek primární brány, automaticky přepnula na záložní lokální cestu a po schválení bezpečně dokončila úkol.';
  m2.architectureNotes = [
    'Self-healing automaticky obnovil běh bez ztráty kreditů nebo duplicity v ledgeru.',
    'Idempotency klíče zabránily dvojímu stržení kreditů při opakovaném kroku.',
  ];
  m2.riskChecklist = [
    'Lidské potvrzení T3 proběhlo pro cíl policy-config:pavelai-core-lab.',
    'Důkazní manifest podepsán a připraven ke stažení.',
  ];
  m2.providerUsed = 'deterministic_fallback';
  m2.modelName = 'pavelai-deterministic-architect-v1';

  // Seed Mission 3 (now): Awaiting T4 approval in Core Lab
  const { mission: m1 } = createMissionWithDag({
    db,
    workspace: workspaceA,
    userId: demoUserId,
    userEmail: 'architekt@pavelai.cz',
    title: 'Produkční nasazení platební brány v2',
    objective: 'Ověřit bezpečnostní politiky, auditní evidenci a připravit řízené nasazení.',
    networkScope: 'allowlist',
    provider: 'deterministic_fallback',
    budgetCredits: 60,
    targetUrl: 'https://api.github.com/repos/pavelai/studio',
    requireDeploymentStep: true,
    simulateFault: false,
    createdAtOverride: now,
  });
  advanceMissionDag(db, workspaceA, m1, 'architekt@pavelai.cz');
  m1.assistantSummary =
    'Kontext workspace, síťový allowlist a křížová kontrola evidence proběhly v pořádku. Úkol je nyní pozastaven před finálním krokem produkčního nasazení a čeká na vaše schválení.';
  m1.architectureNotes = [
    'Externí volání ověřeno proti povolenému hostiteli api.github.com se zapnutou SSRF ochranou.',
    'Kreditní rozpočet (60 kr.) je v pořádku; zbývající kroky vyžadují potvrzení operátora.',
  ];
  m1.riskChecklist = [
    'Krok T4 (production_deploy_release) vyžaduje explicitní lidské schválení.',
    'Po schválení se automaticky vygeneruje a zapečetí SHA-256 auditní export.',
  ];
  m1.providerUsed = 'deterministic_fallback';
  m1.modelName = 'pavelai-deterministic-architect-v1';

  return db;
}

class StoreManager {
  private db: StudioDatabase | null = null;

  private ensureLoaded(): StudioDatabase {
    if (this.db) {
      return this.db;
    }

    const dbPath = getDbPath();
    try {
      if (fs.existsSync(dbPath)) {
        const raw = fs.readFileSync(dbPath, 'utf8');
        this.db = JSON.parse(raw) as StudioDatabase;
        return this.db;
      }
    } catch {
      // Recover cleanly with seed database if file was corrupted
    }

    this.db = createSeedDatabase();
    this.persist();
    return this.db;
  }

  private persist(): void {
    if (!this.db) return;
    const dbPath = getDbPath();
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${dbPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.db, null, 2), 'utf8');
    fs.renameSync(tmpPath, dbPath);
  }

  public read<T>(fn: (db: StudioDatabase) => T): T {
    const db = this.ensureLoaded();
    return fn(db);
  }

  public transact<T>(fn: (db: StudioDatabase) => T): T {
    const db = this.ensureLoaded();
    const result = fn(db);
    this.persist();
    return result;
  }

  public resetForTests(customDb?: StudioDatabase): void {
    this.db = customDb ?? createSeedDatabase();
    this.persist();
  }
}

export const store = new StoreManager();
