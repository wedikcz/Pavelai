import type { Mission, MissionTask } from '../../src/shared/types.ts';

/**
 * Derives a clean, concise mission title from a free-form natural language prompt.
 */
export function deriveMissionTitle(prompt: string): string {
  const cleaned = prompt
    .replace(/\s+/g, ' ')
    .replace(/^[-*•\d.)\s]+/, '')
    .trim();

  if (!cleaned) {
    return 'Nový autonomní úkol';
  }

  const firstSentence = cleaned.split(/[.!?\n]/)[0]?.trim() || cleaned;
  if (firstSentence.length <= 68) {
    return firstSentence;
  }

  const words = firstSentence.slice(0, 68).split(' ');
  if (words.length > 1) {
    words.pop();
  }
  const truncated = words.join(' ').trim();
  return `${truncated || firstSentence.slice(0, 65)}…`;
}

/**
 * Detects whether a natural-language objective implies a production release / deployment (T4 gate).
 * Uses Unicode-safe stem matching for Czech diacritics.
 */
export function classifyPromptNeedsDeployment(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return /(deploy|nasazen|nasadit|produkč|produkce|produkci|release|vydání|publish)/i.test(lower);
}

/**
 * Extracts the first explicit HTTPS URL mentioned in a prompt, if any.
 */
export function detectSuggestedTargetUrl(prompt: string): string | undefined {
  const match = prompt.match(/https:\/\/[^\s"'<>]+/i);
  if (!match) return undefined;
  return match[0].replace(/[.,;!?)]+$/, '');
}

/**
 * Maps internal mission statuses to calm, human-readable Czech labels.
 */
export function getHumanMissionStatusLabel(status: Mission['status']): string {
  switch (status) {
    case 'draft':
      return 'Připravuje se';
    case 'running':
      return 'Probíhá validace';
    case 'awaiting_approval':
      return 'Čeká na schválení';
    case 'completed':
      return 'Dokončeno';
    case 'killed':
      return 'Zastaveno';
    case 'failed':
      return 'Selhalo';
  }
}

/**
 * Summarizes the active stage of a mission without exposing raw DAG mechanics.
 */
export function getCurrentStageHint(mission: Mission, tasks: MissionTask[]): string {
  if (mission.status === 'completed') {
    const healed = tasks.some((t) => t.status === 'healed');
    return healed
      ? 'Úkol dokončen s automatickým záložním přepnutím a zapečetěn pomocí SHA-256.'
      : 'Všechny kroky úspěšně ověřeny a výsledek zapečetěn pomocí SHA-256.';
  }
  if (mission.status === 'awaiting_approval') {
    const blocked = tasks.find((t) => t.status === 'awaiting_approval');
    return blocked
      ? `Čeká na vaše potvrzení pro krok „${blocked.title}“ (${blocked.targetResource}).`
      : 'Čeká na potvrzení lidským operátorem před pokračováním.';
  }
  if (mission.status === 'killed') {
    return 'Provádění bylo zastaveno operátorem nebo bezpečnostním kill-switchem.';
  }
  if (mission.status === 'failed') {
    const failed = tasks.find((t) => t.status === 'failed' || t.status === 'blocked');
    return failed?.errorReason || 'Úkol narazil na bezpečnostní nebo rozpočtovou překážku.';
  }
  const active = tasks.find((t) => t.status === 'running' || t.status === 'pending');
  return active ? `Aktuální krok: ${active.title}` : 'Probíhá orchestrace úkolu.';
}
