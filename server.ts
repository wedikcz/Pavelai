import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  AnalyticsQuerySchema,
  CreateMissionSchema,
  CreateWorkspaceSchema,
  DecideApprovalSchema,
  GenerateBriefSchema,
  InternalCreditGrantSchema,
  InviteMemberSchema,
  SwitchPlanSchema,
  TestWebhookSchema,
  TopUpCreditsSchema,
  UpdateMemberRoleSchema,
  UpdatePolicySchema,
  type PublicUser,
  type Workspace,
  type WorkspaceMember,
  type WorkspaceRole,
} from './src/shared/types.ts';
import {
  generateBriefWithGateway,
  getProviderAvailability,
  isServerLocalFirstMode,
} from './server/lib/aiGateway.ts';
import { computeWorkspaceAnalytics, resolveAnalyticsRange } from './server/lib/analytics.ts';
import {
  applyCreditMutation,
  CREDIT_PACKAGES,
  PLAN_CATALOG,
  verifyWebhookSignature,
} from './server/lib/billing.ts';
import {
  advanceMissionDag,
  appendMissionEvent,
  buildMissionAuditMarkdown,
  createMissionWithDag,
} from './server/lib/orchestrator.ts';
import {
  classifyPromptNeedsDeployment,
  deriveMissionTitle,
  detectSuggestedTargetUrl,
} from './server/lib/intent.ts';
import { hasPermission, type RbacPermission } from './server/lib/policy.ts';
import {
  hashPassword,
  hashSessionToken,
  store,
  toPublicUser,
  verifyPassword,
} from './server/lib/store.ts';

dotenv.config();

const SESSION_COOKIE_NAME = 'pavelai_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

interface AuthenticatedContext {
  user: PublicUser;
  sessionTokenHash: string;
  activeWorkspaceId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedContext;
      workspace?: Workspace;
      membership?: WorkspaceMember;
    }
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    if (key) result[key] = val;
  }
  return result;
}

function isRequestHttps(req: Request): boolean {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const secure = isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractSessionToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return { token, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function verifyMutationCsrf(req: Request, viaCookie: boolean): boolean {
  if (!viaCookie || req.method === 'GET' || req.method === 'HEAD') {
    return true;
  }
  if (req.headers['x-requested-with'] === 'PavelAI-Studio') {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'Vyžadováno přihlášení do PavelAI Studio.' });
    return;
  }

  if (!verifyMutationCsrf(req, viaCookie)) {
    res.status(403).json({ error: 'Bezpečnostní kontrola původu požadavku selhala.' });
    return;
  }

  const tokenHash = hashSessionToken(token);
  const authResult = store.read((db) => {
    const nowMs = Date.now();
    const session = db.sessions.find(
      (s) => s.tokenHash === tokenHash && Date.parse(s.expiresAt) > nowMs,
    );
    if (!session) return null;
    const user = db.users.find((u) => u.id === session.userId);
    if (!user) return null;
    return {
      user: toPublicUser(user),
      sessionTokenHash: tokenHash,
      activeWorkspaceId: session.activeWorkspaceId,
    };
  });

  if (!authResult) {
    res.status(401).json({ error: 'Relace vypršela nebo je neplatná. Přihlaste se znovu.' });
    return;
  }

  req.auth = authResult;
  next();
}

function requireWorkspacePermission(permission: RbacPermission) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Nepřihlášený uživatel.' });
      return;
    }

    const headerWorkspaceId = req.headers['x-workspace-id'];
    const paramWorkspaceId = req.params.workspaceId;
    const targetWorkspaceId =
      (typeof paramWorkspaceId === 'string' && paramWorkspaceId) ||
      (typeof headerWorkspaceId === 'string' && headerWorkspaceId) ||
      req.auth.activeWorkspaceId;

    const membershipCheck = store.read((db) => {
      const workspace = db.workspaces.find((w) => w.id === targetWorkspaceId);
      if (!workspace) return { status: 404 as const, error: 'Workspace nebyl nalezen.' };
      const membership = db.members.find(
        (m) => m.workspaceId === targetWorkspaceId && m.userId === req.auth!.user.id,
      );
      if (!membership) {
        return {
          status: 403 as const,
          error: 'Přístup odepřen: nejste členem tohoto workspace.',
        };
      }
      if (!hasPermission(membership.role, permission)) {
        return {
          status: 403 as const,
          error: `Role "${membership.role}" nemá oprávnění "${permission}".`,
        };
      }
      return { status: 200 as const, workspace, membership };
    });

    if (membershipCheck.status !== 200) {
      res.status(membershipCheck.status).json({ error: membershipCheck.error });
      return;
    }

    req.workspace = membershipCheck.workspace;
    req.membership = membershipCheck.membership;
    next();
  };
}

const AuthRegisterSchema = z.object({
  email: z.string().trim().email('Zadejte platný e-mail'),
  name: z.string().trim().min(2, 'Jméno musí mít alespoň 2 znaky').max(80),
  password: z.string().min(8, 'Heslo musí mít alespoň 8 znaků').max(128),
  workspaceName: z.string().trim().min(2).max(80).optional(),
  inviteToken: z.string().trim().min(6).max(120).optional(),
});

const AuthLoginSchema = z.object({
  email: z.string().trim().email('Zadejte platný e-mail'),
  password: z.string().min(1, 'Zadejte heslo'),
});

function createSessionForUser(userId: string, activeWorkspaceId: string): {
  rawToken: string;
  expiresAt: string;
} {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  store.transact((db) => {
    const nowMs = Date.now();
    db.sessions = db.sessions.filter((s) => Date.parse(s.expiresAt) > nowMs);
    db.sessions.push({
      tokenHash,
      userId,
      activeWorkspaceId,
      createdAt: now.toISOString(),
      expiresAt,
    });
  });

  return { rawToken, expiresAt };
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Raw body capture for webhook signature verification
  app.use(
    '/api/webhooks/billing',
    express.raw({ type: 'application/json', limit: '256kb' }),
  );
  app.use(express.json({ limit: '1mb' }));

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    const stats = store.read((db) => ({
      workspaces: db.workspaces.length,
      missions: db.missions.length,
    }));
    const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY?.trim());
    res.json({
      status: 'ok',
      service: 'pavelai-studio-api',
      localFirstMode: isServerLocalFirstMode(),
      billingMode: stripeConfigured ? 'stripe_webhook' : 'local_internal_ledger',
      stripeConfigured,
      timestamp: new Date().toISOString(),
      ...stats,
    });
  });

  // --- Auth Endpoints ---
  const DEMO_USER_IDS = new Set(['usr_demo_owner', 'usr_demo_operator', 'usr_demo_viewer']);

  app.post('/api/auth/demo', (req, res) => {
    const requestedEmail =
      typeof req.body?.email === 'string' && req.body.email.trim()
        ? req.body.email.trim().toLowerCase()
        : 'architekt@pavelai.cz';

    const found = store.read((db) => {
      const demoUsers = db.users.filter((u) => DEMO_USER_IDS.has(u.id));
      const user = demoUsers.find((u) => u.email.toLowerCase() === requestedEmail);
      if (!user) return null;
      const membership = db.members.find((m) => m.userId === user.id);
      return { user, workspaceId: membership?.workspaceId ?? 'ws_pavelai_core' };
    });

    if (!found) {
      res.status(403).json({ error: 'Ukázkové přihlášení je povoleno pouze pro předpřipravené demo účty.' });
      return;
    }

    const { rawToken } = createSessionForUser(found.user.id, found.workspaceId);
    setSessionCookie(req, res, rawToken);
    res.json({
      token: rawToken,
      user: toPublicUser(found.user),
      activeWorkspaceId: found.workspaceId,
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const parsed = AuthRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatná data registrace.' });
      return;
    }

    const emailNormalized = parsed.data.email.toLowerCase();
    const result = store.transact((db) => {
      const exists = db.users.some((u) => u.email.toLowerCase() === emailNormalized);
      if (exists) {
        return { error: 'Účet s tímto e-mailem již existuje.', status: 409 as const };
      }

      const now = new Date().toISOString();
      const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
      const workspaceId = `ws_${crypto.randomUUID().slice(0, 10)}`;
      const wsName = parsed.data.workspaceName || `${parsed.data.name} Workspace`;
      const slug = `${wsName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'workspace'}-${workspaceId.slice(-4)}`;

      const user = {
        id: userId,
        email: emailNormalized,
        name: parsed.data.name,
        passwordHash: hashPassword(parsed.data.password),
        createdAt: now,
      };
      db.users.push(user);

      const workspace: Workspace = {
        id: workspaceId,
        name: wsName,
        slug,
        plan: 'free',
        creditBalance: PLAN_CATALOG.free.includedCredits,
        monthlyCreditQuota: PLAN_CATALOG.free.includedCredits,
        policy: {
          strictT2Approval: false,
          defaultNetworkScope: 'allowlist',
          allowlistedHosts: ['api.github.com', 'generativelanguage.googleapis.com'],
          killSwitchActive: false,
          preferredProvider: 'deterministic_fallback',
          localFirstMode: isServerLocalFirstMode(),
          localLlmModel: 'llama3.2',
        },
        createdByUserId: userId,
        createdAt: now,
      };
      db.workspaces.push(workspace);

      db.members.push({
        id: `mem_${crypto.randomUUID().slice(0, 10)}`,
        workspaceId,
        userId,
        email: user.email,
        name: user.name,
        role: 'owner',
        joinedAt: now,
      });

      applyCreditMutation({
        workspace,
        ledger: db.ledger,
        idempotencyKey: `initial_grant_${workspaceId}`,
        type: 'grant',
        delta: PLAN_CATALOG.free.includedCredits,
        description: 'Uvítací kredity tarifu Free Sandbox',
        referenceId: workspaceId,
        actorUserId: userId,
      });

      // Accept pending invite only when caller supplies matching secret inviteToken
      if (parsed.data.inviteToken) {
        for (const invite of db.invites) {
          if (
            invite.email.toLowerCase() === emailNormalized &&
            invite.token === parsed.data.inviteToken &&
            invite.status === 'pending'
          ) {
            invite.status = 'accepted';
            db.members.push({
              id: `mem_${crypto.randomUUID().slice(0, 10)}`,
              workspaceId: invite.workspaceId,
              userId,
              email: user.email,
              name: user.name,
              role: invite.role,
              joinedAt: now,
            });
          }
        }
      }

      return { status: 201 as const, user, workspaceId };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    const { rawToken } = createSessionForUser(result.user.id, result.workspaceId);
    setSessionCookie(req, res, rawToken);
    res.status(201).json({
      token: rawToken,
      user: toPublicUser(result.user),
      activeWorkspaceId: result.workspaceId,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const parsed = AuthLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatné přihlašovací údaje.' });
      return;
    }

    const emailNormalized = parsed.data.email.toLowerCase();
    const found = store.read((db) => {
      const user = db.users.find((u) => u.email.toLowerCase() === emailNormalized);
      if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
        return null;
      }
      const membership = db.members.find((m) => m.userId === user.id);
      return { user, workspaceId: membership?.workspaceId ?? '' };
    });

    if (!found) {
      res.status(401).json({ error: 'Nesprávný e-mail nebo heslo.' });
      return;
    }

    const { rawToken } = createSessionForUser(found.user.id, found.workspaceId);
    setSessionCookie(req, res, rawToken);
    res.json({
      token: rawToken,
      user: toPublicUser(found.user),
      activeWorkspaceId: found.workspaceId,
    });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    store.transact((db) => {
      db.sessions = db.sessions.filter((s) => s.tokenHash !== req.auth!.sessionTokenHash);
    });
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/session', (req, res) => {
    const { token } = extractSessionToken(req);
    if (!token) {
      res.json({ authenticated: false });
      return;
    }
    const tokenHash = hashSessionToken(token);
    const payload = store.read((db) => {
      const nowMs = Date.now();
      const session = db.sessions.find(
        (s) => s.tokenHash === tokenHash && Date.parse(s.expiresAt) > nowMs,
      );
      if (!session) return null;
      const user = db.users.find((u) => u.id === session.userId);
      if (!user) return null;
      const memberships = db.members.filter((m) => m.userId === user.id);
      const workspaces = memberships
        .map((m) => {
          const ws = db.workspaces.find((w) => w.id === m.workspaceId);
          return ws ? { ...ws, role: m.role } : null;
        })
        .filter((item): item is Workspace & { role: WorkspaceRole } => item !== null);
      return {
        authenticated: true,
        user: toPublicUser(user),
        activeWorkspaceId: session.activeWorkspaceId,
        workspaces,
        providers: getProviderAvailability(),
      };
    });

    if (!payload) {
      res.json({ authenticated: false });
      return;
    }
    res.json(payload);
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const payload = store.read((db) => {
      const memberships = db.members.filter((m) => m.userId === req.auth!.user.id);
      const workspaces = memberships
        .map((m) => {
          const ws = db.workspaces.find((w) => w.id === m.workspaceId);
          return ws ? { ...ws, role: m.role } : null;
        })
        .filter((item): item is Workspace & { role: WorkspaceRole } => item !== null);

      return {
        user: req.auth!.user,
        activeWorkspaceId: req.auth!.activeWorkspaceId,
        workspaces,
        providers: getProviderAvailability(),
      };
    });
    res.json(payload);
  });

  // --- Workspace Management ---
  app.post('/api/workspaces', requireAuth, (req, res) => {
    const parsed = CreateWorkspaceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatný název workspace.' });
      return;
    }

    const plan = parsed.data.plan ?? 'starter';
    const planSpec = PLAN_CATALOG[plan];

    const created = store.transact((db) => {
      const now = new Date().toISOString();
      const workspaceId = `ws_${crypto.randomUUID().slice(0, 10)}`;
      const slug = `${parsed.data.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'workspace'}-${workspaceId.slice(-4)}`;

      const workspace: Workspace = {
        id: workspaceId,
        name: parsed.data.name,
        slug,
        plan,
        creditBalance: 0,
        monthlyCreditQuota: planSpec.includedCredits,
        policy: {
          strictT2Approval: false,
          defaultNetworkScope: 'allowlist',
          allowlistedHosts: ['api.github.com', 'generativelanguage.googleapis.com'],
          killSwitchActive: false,
          preferredProvider: 'deterministic_fallback',
          localFirstMode: isServerLocalFirstMode(),
          localLlmModel: 'llama3.2',
        },
        createdByUserId: req.auth!.user.id,
        createdAt: now,
      };
      db.workspaces.push(workspace);

      db.members.push({
        id: `mem_${crypto.randomUUID().slice(0, 10)}`,
        workspaceId,
        userId: req.auth!.user.id,
        email: req.auth!.user.email,
        name: req.auth!.user.name,
        role: 'owner',
        joinedAt: now,
      });

      applyCreditMutation({
        workspace,
        ledger: db.ledger,
        idempotencyKey: `ws_create_grant_${workspaceId}`,
        type: 'grant',
        delta: planSpec.includedCredits,
        description: `Počáteční alokace tarifu ${planSpec.name}`,
        referenceId: workspaceId,
        actorUserId: req.auth!.user.id,
      });

      const session = db.sessions.find((s) => s.tokenHash === req.auth!.sessionTokenHash);
      if (session) {
        session.activeWorkspaceId = workspaceId;
      }

      return workspace;
    });

    res.status(201).json({ workspace: created });
  });

  app.post('/api/workspaces/:workspaceId/switch', requireAuth, (req, res) => {
    const workspaceId = String(req.params.workspaceId);
    const switched = store.transact((db) => {
      const member = db.members.find(
        (m) => m.workspaceId === workspaceId && m.userId === req.auth!.user.id,
      );
      if (!member) {
        return null;
      }
      const session = db.sessions.find((s) => s.tokenHash === req.auth!.sessionTokenHash);
      if (session) {
        session.activeWorkspaceId = workspaceId;
      }
      return member;
    });

    if (!switched) {
      res.status(403).json({ error: 'Nemáte oprávnění přepnout do tohoto workspace.' });
      return;
    }

    res.json({ activeWorkspaceId: workspaceId, role: switched.role });
  });

  // --- Workspace State Snapshot (strictly scoped by workspaceId) ---
  app.get(
    '/api/workspaces/:workspaceId/overview',
    requireAuth,
    requireWorkspacePermission('workspace:read'),
    (req, res) => {
      const wsId = req.workspace!.id;
      const data = store.read((db) => ({
        workspace: req.workspace,
        role: req.membership!.role,
        missions: db.missions.filter((m) => m.workspaceId === wsId),
        tasks: db.tasks.filter((t) => t.workspaceId === wsId),
        events: db.events.filter((e) => e.workspaceId === wsId),
        evidence: db.evidence.filter((ev) => ev.workspaceId === wsId),
        approvals: db.approvals.filter((a) => a.workspaceId === wsId),
        artifacts: db.artifacts.filter((ar) => ar.workspaceId === wsId),
        briefs: db.briefs.filter((b) => b.workspaceId === wsId),
        ledger: db.ledger.filter((l) => l.workspaceId === wsId),
        members: db.members.filter((m) => m.workspaceId === wsId),
        invites: db.invites.filter((i) => i.workspaceId === wsId),
        plans: Object.values(PLAN_CATALOG),
        creditPackages: Object.values(CREDIT_PACKAGES),
        providers: getProviderAvailability(),
        localFirstMode: isServerLocalFirstMode(),
        stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
      }));
      res.json(data);
    },
  );

  app.get(
    '/api/workspaces/:workspaceId/analytics',
    requireAuth,
    requireWorkspacePermission('workspace:read'),
    (req, res) => {
      const parsed = AnalyticsQuerySchema.safeParse({
        range: typeof req.query.range === 'string' ? req.query.range : '30d',
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
      });
      if (!parsed.success) {
        res.status(400).json({ error: 'Neplatné parametry analytického dotazu.' });
        return;
      }

      const resolved = resolveAnalyticsRange(
        parsed.data.range,
        parsed.data.from,
        parsed.data.to,
      );
      if (!resolved.ok) {
        res.status(400).json({ error: resolved.error });
        return;
      }

      const report = store.read((db) =>
        computeWorkspaceAnalytics(db, req.workspace!.id, resolved.bounds),
      );
      res.json(report);
    },
  );

  app.patch(
    '/api/workspaces/:workspaceId/policy',
    requireAuth,
    requireWorkspacePermission('policy:update'),
    (req, res) => {
      const parsed = UpdatePolicySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatná politika.' });
        return;
      }

      const updated = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        if (parsed.data.strictT2Approval !== undefined) {
          ws.policy.strictT2Approval = parsed.data.strictT2Approval;
        }
        if (parsed.data.defaultNetworkScope !== undefined) {
          ws.policy.defaultNetworkScope = parsed.data.defaultNetworkScope;
        }
        if (parsed.data.allowlistedHosts !== undefined) {
          ws.policy.allowlistedHosts = parsed.data.allowlistedHosts;
        }
        if (parsed.data.killSwitchActive !== undefined) {
          ws.policy.killSwitchActive = parsed.data.killSwitchActive;
        }
        if (parsed.data.preferredProvider !== undefined) {
          ws.policy.preferredProvider = parsed.data.preferredProvider;
        }
        if (parsed.data.localFirstMode !== undefined) {
          ws.policy.localFirstMode = parsed.data.localFirstMode;
        }
        if (parsed.data.localLlmModel !== undefined) {
          ws.policy.localLlmModel = parsed.data.localLlmModel;
        }
        return ws;
      });

      res.json({ workspace: updated });
    },
  );

  // --- Missions & Orchestrator ---
  app.post(
    '/api/workspaces/:workspaceId/missions',
    requireAuth,
    requireWorkspacePermission('mission:create'),
    async (req, res) => {
      const parsed = CreateMissionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatné parametry mise.' });
        return;
      }

      const planSpec = PLAN_CATALOG[req.workspace!.plan];
      const resolvedScope =
        parsed.data.networkScope ??
        (planSpec.allowedScopes.includes(req.workspace!.policy.defaultNetworkScope)
          ? req.workspace!.policy.defaultNetworkScope
          : planSpec.allowedScopes[0]);
      const resolvedProvider = parsed.data.provider ?? req.workspace!.policy.preferredProvider;
      const resolvedBudget = parsed.data.budgetCredits ?? 35;
      const resolvedTitle = parsed.data.title ?? deriveMissionTitle(parsed.data.objective);
      const resolvedDeploy =
        parsed.data.requireDeploymentStep ?? classifyPromptNeedsDeployment(parsed.data.objective);
      const resolvedTargetUrl =
        resolvedScope === 'offline'
          ? undefined
          : parsed.data.targetUrl || detectSuggestedTargetUrl(parsed.data.objective);

      if (!planSpec.allowedScopes.includes(resolvedScope)) {
        res.status(403).json({
          error: `Tarif "${planSpec.name}" nepovoluje síťový scope "${resolvedScope}". Přejděte na vyšší tarif.`,
        });
        return;
      }

      if (req.workspace!.creditBalance < resolvedBudget) {
        res.status(402).json({
          error: `Nedostatečný zůstatek kreditů (${req.workspace!.creditBalance} kr. < požadovaný rozpočet ${resolvedBudget} kr.).`,
        });
        return;
      }

      const outcome = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        const { mission } = createMissionWithDag({
          db,
          workspace: ws,
          userId: req.auth!.user.id,
          userEmail: req.auth!.user.email,
          title: resolvedTitle,
          objective: parsed.data.objective,
          networkScope: resolvedScope,
          provider: resolvedProvider,
          budgetCredits: resolvedBudget,
          targetUrl: resolvedTargetUrl,
          requireDeploymentStep: resolvedDeploy,
          simulateFault: parsed.data.simulateFault,
        });

        return {
          ...advanceMissionDag(db, ws, mission, req.auth!.user.email),
          workspaceName: ws.name,
          localFirstMode: ws.policy.localFirstMode,
          localLlmModel: ws.policy.localLlmModel,
        };
      });

      const gatewaySummary = await generateBriefWithGateway({
        title: outcome.mission.title,
        prompt: outcome.mission.objective,
        provider: resolvedProvider,
        workspaceName: outcome.workspaceName,
        localFirstMode: outcome.localFirstMode,
        localModel: outcome.localLlmModel,
      });

      const finalized = store.transact((db) => {
        const targetMission = db.missions.find(
          (m) => m.id === outcome.mission.id && m.workspaceId === req.workspace!.id,
        );
        if (targetMission) {
          targetMission.assistantSummary = gatewaySummary.summary;
          targetMission.architectureNotes = gatewaySummary.architectureNotes;
          targetMission.riskChecklist = gatewaySummary.riskChecklist;
          targetMission.providerUsed = gatewaySummary.providerUsed;
          targetMission.modelName = gatewaySummary.modelName;
          targetMission.fallbackUsed = gatewaySummary.fallbackUsed;
          targetMission.promptTokens += gatewaySummary.promptTokens;
          targetMission.completionTokens += gatewaySummary.completionTokens;
        }
        return {
          mission: targetMission ?? outcome.mission,
          tasks: outcome.tasks,
        };
      });

      res.status(201).json(finalized);
    },
  );

  app.post(
    '/api/workspaces/:workspaceId/missions/:missionId/kill',
    requireAuth,
    requireWorkspacePermission('mission:kill'),
    (req, res) => {
      const missionId = String(req.params.missionId);
      const outcome = store.transact((db) => {
        const mission = db.missions.find(
          (m) => m.id === missionId && m.workspaceId === req.workspace!.id,
        );
        if (!mission) return null;
        mission.status = 'killed';
        appendMissionEvent(
          db,
          mission,
          'mission_killed',
          `Mise byla manuálně ukončena operátorem ${req.auth!.user.email}.`,
          req.auth!.user.email,
        );
        return mission;
      });

      if (!outcome) {
        res.status(404).json({ error: 'Mise nebyla v tomto workspace nalezena.' });
        return;
      }
      res.json({ mission: outcome });
    },
  );

  // --- Human-in-the-Loop Approvals ---
  app.post(
    '/api/workspaces/:workspaceId/approvals/:approvalId/decide',
    requireAuth,
    requireWorkspacePermission('approval:decide'),
    (req, res) => {
      const parsed = DecideApprovalSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatné rozhodnutí.' });
        return;
      }

      const approvalId = String(req.params.approvalId);
      const result = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        const approval = db.approvals.find(
          (a) => a.id === approvalId && a.workspaceId === ws.id,
        );
        if (!approval) {
          return { status: 404 as const, error: 'Požadavek ke schválení nebyl nalezen.' };
        }
        if (approval.status !== 'pending') {
          return { status: 409 as const, error: 'Tento požadavek již byl rozhodnut.' };
        }

        approval.status = parsed.data.decision;
        approval.decidedByUserId = req.auth!.user.id;
        approval.decisionNote = parsed.data.note;
        approval.decidedAt = new Date().toISOString();

        const mission = db.missions.find(
          (m) => m.id === approval.missionId && m.workspaceId === ws.id,
        );
        if (!mission) {
          return { status: 404 as const, error: 'Související mise nebyla nalezena.' };
        }

        appendMissionEvent(
          db,
          mission,
          'approval_decided',
          `Operátor ${req.auth!.user.email} rozhodl: ${parsed.data.decision === 'approved' ? 'SCHVÁLENO' : 'ZAMÍTNUTO'} pro ${approval.targetResource}.`,
          req.auth!.user.email,
          { decision: parsed.data.decision, tier: approval.tier },
        );

        const progressed = advanceMissionDag(db, ws, mission, req.auth!.user.email);
        return { status: 200 as const, approval, ...progressed };
      });

      if (result.status !== 200) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    },
  );

  // --- Provider-Agnostic AI Brief Generation ---
  app.post(
    '/api/workspaces/:workspaceId/briefs',
    requireAuth,
    requireWorkspacePermission('brief:generate'),
    async (req, res) => {
      const parsed = GenerateBriefSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatné zadání briefu.' });
        return;
      }

      const briefCost = 4;
      const briefId = `brf_${crypto.randomUUID().slice(0, 12)}`;
      const chargeKey = `brief_${briefId}`;
      const resolvedTitle = parsed.data.title ?? deriveMissionTitle(parsed.data.prompt);
      const resolvedProvider = parsed.data.provider ?? req.workspace!.policy.preferredProvider;

      const preflight = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        if (ws.policy.killSwitchActive) {
          return {
            ok: false as const,
            status: 403 as const,
            error: 'Kill-switch workspace je aktivní.',
          };
        }
        const charge = applyCreditMutation({
          workspace: ws,
          ledger: db.ledger,
          idempotencyKey: chargeKey,
          type: 'brief_spend',
          delta: -briefCost,
          description: `Generování AI Briefu "${resolvedTitle}"`,
          referenceId: briefId,
          actorUserId: req.auth!.user.id,
        });
        if (!charge.ok) {
          return {
            ok: false as const,
            status: 402 as const,
            error: charge.error ?? 'Nedostatečný zůstatek kreditů.',
          };
        }
        return {
          ok: true as const,
          workspaceName: ws.name,
          localFirstMode: ws.policy.localFirstMode,
          localLlmModel: ws.policy.localLlmModel,
        };
      });

      if (!preflight.ok) {
        res.status(preflight.status).json({ error: preflight.error });
        return;
      }

      const gatewayResult = await generateBriefWithGateway({
        title: resolvedTitle,
        prompt: parsed.data.prompt,
        provider: resolvedProvider,
        workspaceName: preflight.workspaceName,
        localFirstMode: preflight.localFirstMode,
        localModel: parsed.data.localModel || preflight.localLlmModel,
      });

      const saved = store.transact((db) => {
        const brief = {
          id: briefId,
          workspaceId: req.workspace!.id,
          title: resolvedTitle,
          prompt: parsed.data.prompt,
          ...gatewayResult,
          creditCost: briefCost,
          createdByUserId: req.auth!.user.id,
          createdAt: new Date().toISOString(),
        };
        db.briefs.unshift(brief);
        return brief;
      });

      res.status(201).json({ brief: saved });
    },
  );

  // --- Billing, Plans & Credits ---
  app.post(
    '/api/workspaces/:workspaceId/billing/topup',
    requireAuth,
    requireWorkspacePermission('billing:manage'),
    (req, res) => {
      const parsed = TopUpCreditsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Neplatný požadavek na dobití kreditů.' });
        return;
      }

      const pkg = CREDIT_PACKAGES[parsed.data.packageId];
      const result = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        return applyCreditMutation({
          workspace: ws,
          ledger: db.ledger,
          idempotencyKey: parsed.data.idempotencyKey,
          type: 'topup',
          delta: pkg.credits,
          description: `${pkg.label} ($${pkg.priceUsd})`,
          referenceId: pkg.id,
          actorUserId: req.auth!.user.id,
        });
      });

      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json(result);
    },
  );

  app.post(
    '/api/workspaces/:workspaceId/billing/internal-grant',
    requireAuth,
    requireWorkspacePermission('billing:manage'),
    (req, res) => {
      const parsed = InternalCreditGrantSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Neplatný požadavek interního připsání.',
        });
        return;
      }

      const result = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        return applyCreditMutation({
          workspace: ws,
          ledger: db.ledger,
          idempotencyKey: parsed.data.idempotencyKey,
          type: 'grant',
          delta: parsed.data.credits,
          description: `Interní alokace (${parsed.data.reason})`,
          referenceId: `internal_${req.auth!.user.id}`,
          actorUserId: req.auth!.user.id,
        });
      });

      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json(result);
    },
  );

  app.post(
    '/api/workspaces/:workspaceId/billing/plan',
    requireAuth,
    requireWorkspacePermission('billing:manage'),
    (req, res) => {
      const parsed = SwitchPlanSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Neplatný tarif.' });
        return;
      }

      const nextPlan = PLAN_CATALOG[parsed.data.plan];
      const updated = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        const previousQuota = ws.monthlyCreditQuota;
        ws.plan = nextPlan.id;
        ws.monthlyCreditQuota = nextPlan.includedCredits;
        if (nextPlan.includedCredits > previousQuota) {
          applyCreditMutation({
            workspace: ws,
            ledger: db.ledger,
            idempotencyKey: `plan_upgrade_${ws.id}_${nextPlan.id}_${Date.now()}`,
            type: 'grant',
            delta: nextPlan.includedCredits - previousQuota,
            description: `Navýšení tarifu na ${nextPlan.name}`,
            referenceId: nextPlan.id,
            actorUserId: req.auth!.user.id,
          });
        }
        return ws;
      });

      res.json({ workspace: updated });
    },
  );

  // --- Authenticated Workspace Webhook Idempotency Test (Local-First) ---
  app.post(
    '/api/workspaces/:workspaceId/billing/test-webhook',
    requireAuth,
    requireWorkspacePermission('billing:manage'),
    (req, res) => {
      const parsed = TestWebhookSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatný testovací webhook.' });
        return;
      }

      const ledgerRes = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        return applyCreditMutation({
          workspace: ws,
          ledger: db.ledger,
          idempotencyKey: `webhook_${parsed.data.eventId}`,
          type: 'topup',
          delta: parsed.data.credits,
          description: `Testovací platební webhook (${parsed.data.eventId})`,
          referenceId: parsed.data.eventId,
          actorUserId: req.auth!.user.id,
        });
      });

      if (!ledgerRes.ok) {
        res.status(400).json({ error: ledgerRes.error });
        return;
      }
      res.json(ledgerRes);
    },
  );

  // --- Billing Webhook Endpoint (Mandatory HMAC-SHA256 verification & idempotency) ---
  app.post('/api/webhooks/billing', (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body);
    const webhookSecret = process.env.BILLING_WEBHOOK_SECRET?.trim();
    const signature = req.headers['x-pavelai-signature'] as string | undefined;

    if (!webhookSecret) {
      res.status(503).json({
        error: 'Externí billing webhook vyžaduje nastavený serverový klíč BILLING_WEBHOOK_SECRET.',
      });
      return;
    }

    if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) {
      res.status(401).json({ error: 'Neplatný podpis billing webhooku.' });
      return;
    }

    let payload: { eventId?: string; workspaceId?: string; credits?: number; description?: string };
    try {
      payload = JSON.parse(rawBody);
    } catch {
      res.status(400).json({ error: 'Neplatný JSON payload.' });
      return;
    }

    if (
      !payload.eventId ||
      !payload.workspaceId ||
      typeof payload.credits !== 'number' ||
      payload.credits <= 0
    ) {
      res.status(400).json({ error: 'Chybí povinná pole eventId, workspaceId nebo credits.' });
      return;
    }

    const result = store.transact((db) => {
      const ws = db.workspaces.find((w) => w.id === payload.workspaceId);
      if (!ws) return { notFound: true as const };
      const ledgerRes = applyCreditMutation({
        workspace: ws,
        ledger: db.ledger,
        idempotencyKey: `webhook_${payload.eventId}`,
        type: 'topup',
        delta: Math.floor(payload.credits!),
        description: payload.description || `Platební webhook (${payload.eventId})`,
        referenceId: payload.eventId!,
        actorUserId: 'billing-webhook',
      });
      return { notFound: false as const, ledgerRes };
    });

    if (result.notFound) {
      res.status(404).json({ error: 'Cílový workspace nebyl nalezen.' });
      return;
    }

    res.json(result.ledgerRes);
  });

  // --- Team & RBAC Management ---
  app.post(
    '/api/workspaces/:workspaceId/invites',
    requireAuth,
    requireWorkspacePermission('team:invite'),
    (req, res) => {
      const parsed = InviteMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Neplatná pozvánka.' });
        return;
      }

      const emailNorm = parsed.data.email.toLowerCase();
      const outcome = store.transact((db) => {
        const ws = db.workspaces.find((w) => w.id === req.workspace!.id)!;
        const currentMembers = db.members.filter((m) => m.workspaceId === ws.id);
        const planSpec = PLAN_CATALOG[ws.plan];

        if (currentMembers.length >= planSpec.maxMembers) {
          return {
            status: 403 as const,
            error: `Tarif ${planSpec.name} umožňuje maximálně ${planSpec.maxMembers} členů.`,
          };
        }

        if (currentMembers.some((m) => m.email.toLowerCase() === emailNorm)) {
          return { status: 409 as const, error: 'Uživatel již je členem tohoto workspace.' };
        }

        const existingUser = db.users.find((u) => u.email.toLowerCase() === emailNorm);
        const now = new Date().toISOString();

        if (existingUser) {
          const member: WorkspaceMember = {
            id: `mem_${crypto.randomUUID().slice(0, 10)}`,
            workspaceId: ws.id,
            userId: existingUser.id,
            email: existingUser.email,
            name: existingUser.name,
            role: parsed.data.role,
            joinedAt: now,
          };
          db.members.push(member);
          return { status: 201 as const, member };
        }

        const invite = {
          id: `inv_${crypto.randomUUID().slice(0, 10)}`,
          workspaceId: ws.id,
          email: emailNorm,
          role: parsed.data.role,
          token: `inv_tok_${crypto.randomBytes(8).toString('hex')}`,
          status: 'pending' as const,
          invitedByUserId: req.auth!.user.id,
          createdAt: now,
        };
        db.invites.unshift(invite);
        return { status: 201 as const, invite };
      });

      if (outcome.status !== 201) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      res.status(201).json(outcome);
    },
  );

  app.patch(
    '/api/workspaces/:workspaceId/members/:memberId/role',
    requireAuth,
    requireWorkspacePermission('team:manage_roles'),
    (req, res) => {
      const parsed = UpdateMemberRoleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Neplatná role.' });
        return;
      }

      const memberId = String(req.params.memberId);
      const outcome = store.transact((db) => {
        const wsMembers = db.members.filter((m) => m.workspaceId === req.workspace!.id);
        const target = wsMembers.find((m) => m.id === memberId);
        if (!target) {
          return { status: 404 as const, error: 'Člen nebyl nalezen.' };
        }
        if (
          (parsed.data.role === 'owner' || target.role === 'owner') &&
          req.membership!.role !== 'owner'
        ) {
          return {
            status: 403 as const,
            error: 'Pouze vlastník (owner) může udělovat nebo měnit roli vlastníka.',
          };
        }
        if (target.role === 'owner' && parsed.data.role !== 'owner') {
          const ownerCount = wsMembers.filter((m) => m.role === 'owner').length;
          if (ownerCount <= 1) {
            return {
              status: 409 as const,
              error: 'Nelze odebrat roli poslednímu vlastníkovi (owner) workspace.',
            };
          }
        }
        target.role = parsed.data.role;
        return { status: 200 as const, member: target };
      });

      if (outcome.status !== 200) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      res.json(outcome);
    },
  );

  // --- Audit & Evidence Export ---
  app.get(
    '/api/workspaces/:workspaceId/missions/:missionId/export',
    requireAuth,
    requireWorkspacePermission('report:export'),
    (req, res) => {
      const missionId = String(req.params.missionId);
      const format = req.query.format === 'json' ? 'json' : 'markdown';

      const payload = store.read((db) => {
        const mission = db.missions.find(
          (m) => m.id === missionId && m.workspaceId === req.workspace!.id,
        );
        if (!mission) return null;
        const tasks = db.tasks.filter(
          (t) => t.missionId === missionId && t.workspaceId === req.workspace!.id,
        );
        const events = db.events.filter(
          (e) => e.missionId === missionId && e.workspaceId === req.workspace!.id,
        );
        const evidence = db.evidence.filter(
          (ev) => ev.missionId === missionId && ev.workspaceId === req.workspace!.id,
        );
        const artifacts = db.artifacts.filter(
          (ar) => ar.missionId === missionId && ar.workspaceId === req.workspace!.id,
        );
        return { mission, tasks, events, evidence, artifacts };
      });

      if (!payload) {
        res.status(404).json({ error: 'Mise nebyla v tomto workspace nalezena.' });
        return;
      }

      if (format === 'json') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="pavelai-audit-${missionId}.json"`,
        );
        res.json({
          exportedAt: new Date().toISOString(),
          workspace: {
            id: req.workspace!.id,
            name: req.workspace!.name,
            plan: req.workspace!.plan,
          },
          ...payload,
        });
        return;
      }

      const md = buildMissionAuditMarkdown(
        req.workspace!,
        payload.mission,
        payload.tasks,
        payload.events,
        payload.evidence,
      );
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="pavelai-audit-${missionId}.md"`,
      );
      res.send(md);
    },
  );

  return app;
}

async function startServer() {
  const app = createApp();
  const port = Number(process.env.PORT) || 3000;
  const isProduction = process.env.NODE_ENV === 'production';

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint nenalezen.' });
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`PavelAI Studio server běží na http://0.0.0.0:${port}`);
  });
}

// Only start listening when executed directly (allows importing createApp in tests)
const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve('server.ts');
if (isEntrypoint) {
  startServer().catch((err) => {
    console.error('Chyba při startu serveru:', err);
    process.exit(1);
  });
}
