import type { ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  EvidenceStatus,
  MissionStatus,
  PolicyTier,
  TaskStatus,
  WorkspaceRole,
} from '../shared/types.ts';

export function SurfacePanel({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`bg-[#0A0C10] border border-[#1C212B] rounded-xl ${className}`}
    >
      {children}
    </section>
  );
}

export function MetricCell({
  label,
  value,
  subtext,
}: {
  label: string;
  value: string | number;
  subtext?: string;
}) {
  return (
    <div className="bg-[#0A0C10] border border-[#1C212B] rounded-xl px-4 py-3.5">
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
        {value}
      </div>
      {subtext ? <div className="mt-1 text-xs text-slate-400">{subtext}</div> : null}
    </div>
  );
}

export function MissionStatusTag({
  status,
}: {
  status: MissionStatus | TaskStatus;
}) {
  const map: Record<
    MissionStatus | TaskStatus,
    { label: string; cls: string; icon: ReactNode }
  > = {
    draft: {
      label: 'Koncept',
      cls: 'text-slate-300',
      icon: <Clock className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    pending: {
      label: 'Čeká ve frontě',
      cls: 'text-slate-400',
      icon: <Clock className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    running: {
      label: 'Probíhá validace',
      cls: 'text-sky-300',
      icon: <Clock className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    awaiting_approval: {
      label: 'Čeká na schválení',
      cls: 'text-amber-300',
      icon: <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    completed: {
      label: 'Dokončeno',
      cls: 'text-emerald-300',
      icon: <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    healed: {
      label: 'Auto-opraveno',
      cls: 'text-emerald-300',
      icon: <Wrench className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    failed: {
      label: 'Selhalo',
      cls: 'text-rose-300',
      icon: <XCircle className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    blocked: {
      label: 'Blokováno politikou',
      cls: 'text-rose-300',
      icon: <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    killed: {
      label: 'Zastaveno',
      cls: 'text-rose-300',
      icon: <XCircle className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  };

  const entry = map[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium ${entry.cls} whitespace-nowrap shrink-0`}
    >
      {entry.icon}
      <span>{entry.label}</span>
    </span>
  );
}

export function EvidenceStatusTag({ status }: { status: EvidenceStatus }) {
  if (status === 'supported') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        Podloženo
      </span>
    );
  }
  if (status === 'contradicted') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-300">
        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
        V rozporu
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-300">
      <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
      Neověřeno
    </span>
  );
}

export function TierLabel({ tier }: { tier: PolicyTier }) {
  const colors: Record<PolicyTier, string> = {
    T0: 'text-slate-300',
    T1: 'text-sky-300',
    T2: 'text-amber-300',
    T3: 'text-orange-300',
    T4: 'text-rose-300',
  };
  return (
    <span className={`inline-block font-mono text-xs font-semibold ${colors[tier]} whitespace-nowrap shrink-0`}>
      {tier}
    </span>
  );
}

export function RoleLabel({ role }: { role: WorkspaceRole }) {
  const labels: Record<WorkspaceRole, string> = {
    owner: 'Vlastník (owner)',
    admin: 'Správce (admin)',
    operator: 'Operátor (operator)',
    viewer: 'Pozorovatel (viewer)',
  };
  return <span className="text-xs font-medium text-slate-300">{labels[role]}</span>;
}

export function EmptyStateBox({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="border border-dashed border-[#1F2532] rounded-xl px-6 py-10 text-center bg-[#050608]">
      <h3 className="text-base font-semibold text-slate-100">{title}</h3>
      <p className="mt-2 text-sm text-slate-400 max-w-md mx-auto">{description}</p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}
