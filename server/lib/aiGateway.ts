import { GoogleGenAI, Type } from '@google/genai';
import type { AiProviderId } from '../../src/shared/types.ts';

export interface GatewayBriefRequest {
  title: string;
  prompt: string;
  provider: AiProviderId;
  workspaceName: string;
  localFirstMode?: boolean;
  localModel?: string;
}

export interface GatewayBriefResponse {
  providerRequested: AiProviderId;
  providerUsed: AiProviderId;
  fallbackUsed: boolean;
  modelName: string;
  summary: string;
  architectureNotes: string[];
  riskChecklist: string[];
  promptTokens: number;
  completionTokens: number;
}

interface ParsedBriefJson {
  summary: string;
  architectureNotes: string[];
  riskChecklist: string[];
}

export function isServerLocalFirstMode(): boolean {
  const flag = process.env.LOCAL_FIRST_MODE?.trim().toLowerCase();
  if (flag === 'false' || flag === '0') return false;
  return true;
}

function estimateTokens(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(12, Math.round(words * 1.35));
}

function buildDeterministicBrief(req: GatewayBriefRequest, reason?: string): GatewayBriefResponse {
  const noteSuffix = reason ? ` (Lokální přepnutí: ${reason})` : '';
  const summary = `Architektonický brief pro "${req.title}" ve workspace ${req.workspaceName}.${noteSuffix} Zadání bylo rozloženo do deterministických kroků s izolací tenantů, interní kreditní knihou a zero-trust schvalováním rizikových mutací.`;
  const architectureNotes = [
    'Striktní izolace dat podle workspaceId napříč všemi dotazy, mutacemi i analytickými agregacemi.',
    `Deterministický DAG workflow pro cíl: ${req.prompt.slice(0, 120)}${req.prompt.length > 120 ? '…' : ''}`,
    'Idempotentní účtování kreditů s ochranou proti souběžnému dvojímu stržení.',
    'Zapečetění finálního manifestu pomocí SHA-256 kontrolního součtu a exportovatelného reportu.',
  ];
  const riskChecklist = [
    'Ověřit síťový scope (offline / allowlist) a aktivní SSRF filtr před externím voláním.',
    'Vyžadovat lidské schválení (T3/T4) před produkčními nebo schéma mutacemi.',
    'Při výpadku primární AI brány aktivovat self-healing fallback bez pádu mise.',
  ];

  return {
    providerRequested: req.provider,
    providerUsed: 'deterministic_fallback',
    fallbackUsed: req.provider !== 'deterministic_fallback',
    modelName: 'pavelai-deterministic-architect-v1',
    summary,
    architectureNotes,
    riskChecklist,
    promptTokens: estimateTokens(`${req.title} ${req.prompt}`),
    completionTokens: estimateTokens(`${summary} ${architectureNotes.join(' ')} ${riskChecklist.join(' ')}`),
  };
}

function parseJsonPayload(rawText: string): ParsedBriefJson | null {
  try {
    const cleaned = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
    const parsed = JSON.parse(cleaned) as Partial<ParsedBriefJson>;
    if (
      typeof parsed.summary === 'string' &&
      Array.isArray(parsed.architectureNotes) &&
      Array.isArray(parsed.riskChecklist)
    ) {
      return {
        summary: parsed.summary,
        architectureNotes: parsed.architectureNotes.map((item) => String(item)).slice(0, 6),
        riskChecklist: parsed.riskChecklist.map((item) => String(item)).slice(0, 6),
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function callGeminiGateway(req: GatewayBriefRequest): Promise<GatewayBriefResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY není nakonfigurován na serveru');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const modelName = 'gemini-4-hydrogen';
  const promptText = `Vytvoř stručný, věcný technicko-produktový architektonický brief v češtině pro projekt "${req.title}" ve workspace "${req.workspaceName}". Zadání: ${req.prompt}`;
  const response = await Promise.race([
    ai.models.generateContent({
      model: modelName,
      contents: promptText,
      config: {
        systemInstruction:
          'Jsi hlavní systémový architekt PavelAI Studio. Odpovídej česky, věcně, bez marketingové vaty, striktně podle zadaného JSON schématu.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Stručné shrnutí řešení a přínosu v češtině (2-3 věty).',
            },
            architectureNotes: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '3 až 5 konkrétních architektonických bodů.',
            },
            riskChecklist: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '3 až 4 bezpečnostní a provozní kontroly.',
            },
          },
          required: ['summary', 'architectureNotes', 'riskChecklist'],
        },
      },
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Vypršel časový limit Gemini brány')), 8000),
    ),
  ]);

  const text = (response.text ?? '').trim();
  const parsed = parseJsonPayload(text);
  if (!parsed) {
    throw new Error('Gemini API nevrátilo validní strukturovaný JSON');
  }

  const usage = response.usageMetadata;
  return {
    providerRequested: req.provider,
    providerUsed: 'gemini',
    fallbackUsed: false,
    modelName,
    summary: parsed.summary,
    architectureNotes: parsed.architectureNotes,
    riskChecklist: parsed.riskChecklist,
    promptTokens: usage?.promptTokenCount ?? estimateTokens(promptText),
    completionTokens: usage?.candidatesTokenCount ?? estimateTokens(text),
  };
}

async function callOpenAiCompatible(
  url: string,
  apiKey: string | undefined,
  modelName: string,
  req: GatewayBriefRequest,
  providerUsed: AiProviderId,
  extraHeaders?: Record<string, string>,
  timeoutMs = 10000,
): Promise<GatewayBriefResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const userContent = `Název: ${req.title}\nWorkspace: ${req.workspaceName}\nZadání: ${req.prompt}`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: modelName,
        messages: [
          {
            role: 'system',
            content:
              'Jsi hlavní architekt PavelAI Studio. Odpověz výhradně jako validní JSON objekt s klíči summary (string), architectureNotes (string[]) a riskChecklist (string[]) v češtině.',
          },
          {
            role: 'user',
            content: userContent,
          },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} od brány ${providerUsed}`);
    }

    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = payload.choices?.[0]?.message?.content ?? '';
    const parsed = parseJsonPayload(content);
    if (!parsed) {
      throw new Error(`Brána ${providerUsed} nevrátila očekávaný JSON formát`);
    }

    return {
      providerRequested: req.provider,
      providerUsed,
      fallbackUsed: false,
      modelName,
      summary: parsed.summary,
      architectureNotes: parsed.architectureNotes,
      riskChecklist: parsed.riskChecklist,
      promptTokens: payload.usage?.prompt_tokens ?? estimateTokens(userContent),
      completionTokens: payload.usage?.completion_tokens ?? estimateTokens(content),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropicGateway(req: GatewayBriefRequest): Promise<GatewayBriefResponse> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY není nakonfigurován na serveru');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  const modelName = 'claude-3-7-sonnet-latest';
  const promptText = `Vytvoř český architektonický brief pro "${req.title}" (${req.prompt}) jako čistý JSON s klíči summary, architectureNotes[], riskChecklist[].`;

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: modelName,
        max_tokens: 900,
        messages: [{ role: 'user', content: promptText }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Anthropic HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
      content?: Array<{ text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = payload.content?.[0]?.text ?? '';
    const parsed = parseJsonPayload(text);
    if (!parsed) {
      throw new Error('Anthropic odpověď nešla parsovat jako JSON');
    }

    return {
      providerRequested: req.provider,
      providerUsed: 'anthropic',
      fallbackUsed: false,
      modelName,
      summary: parsed.summary,
      architectureNotes: parsed.architectureNotes,
      riskChecklist: parsed.riskChecklist,
      promptTokens: payload.usage?.input_tokens ?? estimateTokens(promptText),
      completionTokens: payload.usage?.output_tokens ?? estimateTokens(text),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function tryLocalRuntime(req: GatewayBriefRequest): Promise<GatewayBriefResponse | null> {
  const baseUrl = process.env.LOCAL_LLM_BASE_URL?.trim();
  if (!baseUrl) {
    return null;
  }
  const normalized = baseUrl.replace(/\/+$/, '');
  const endpoint = normalized.endsWith('/chat/completions')
    ? normalized
    : normalized.endsWith('/v1')
      ? `${normalized}/chat/completions`
      : `${normalized}/v1/chat/completions`;
  try {
    return await callOpenAiCompatible(
      endpoint,
      undefined,
      req.localModel || 'llama3.2',
      req,
      'local_ollama',
      undefined,
      2500,
    );
  } catch {
    return null;
  }
}

export async function generateBriefWithGateway(
  req: GatewayBriefRequest,
): Promise<GatewayBriefResponse> {
  if (req.provider === 'deterministic_fallback') {
    return buildDeterministicBrief(req);
  }

  // Zero-Key Local-First priority when enabled on workspace and external provider isn't configured
  const localFirst = req.localFirstMode ?? isServerLocalFirstMode();

  if (req.provider === 'local_ollama') {
    const localRes = await tryLocalRuntime(req);
    if (localRes) return localRes;
    return buildDeterministicBrief(req, 'lokální LLM runtime nedostupný — použit deterministický engine');
  }

  try {
    if (req.provider === 'gemini') {
      return await callGeminiGateway(req);
    }

    if (req.provider === 'openrouter') {
      const apiKey = process.env.OPENROUTER_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('OPENROUTER_API_KEY není nastaven');
      }
      return await callOpenAiCompatible(
        'https://openrouter.ai/api/v1/chat/completions',
        apiKey,
        'google/gemini-2.5-flash',
        req,
        'openrouter',
        { 'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000' },
      );
    }

    if (req.provider === 'openai') {
      const apiKey = process.env.OPENAI_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('OPENAI_API_KEY není nastaven');
      }
      return await callOpenAiCompatible(
        'https://api.openai.com/v1/chat/completions',
        apiKey,
        'gpt-4.1-mini',
        req,
        'openai',
      );
    }

    if (req.provider === 'anthropic') {
      return await callAnthropicGateway(req);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Externí brána nedostupná';

    // In Local-First mode, prefer local Ollama runtime before deterministic fallback
    if (localFirst) {
      const localRes = await tryLocalRuntime(req);
      if (localRes) {
        return {
          ...localRes,
          providerRequested: req.provider,
          fallbackUsed: true,
        };
      }
    }

    if (!localFirst && req.provider !== 'gemini') {
      try {
        const geminiRes = await callGeminiGateway(req);
        return {
          ...geminiRes,
          providerRequested: req.provider,
          fallbackUsed: true,
        };
      } catch {
        return buildDeterministicBrief(req, message);
      }
    }
    return buildDeterministicBrief(req, message);
  }

  return buildDeterministicBrief(req);
}

function formatSafeLocalEndpointNote(rawUrl: string | undefined): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return 'Volitelný LOCAL_LLM_BASE_URL (např. http://localhost:11434/v1)';
  }
  try {
    const parsed = new URL(trimmed);
    return `Aktivní lokální endpoint ${parsed.protocol}//${parsed.host}`;
  } catch {
    return 'Aktivní lokální OpenAI-kompatibilní endpoint';
  }
}

export function getProviderAvailability(): Array<{
  id: AiProviderId;
  label: string;
  configured: boolean;
  note: string;
}> {
  const hasGemini = Boolean(
    process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY.trim() !== 'MY_GEMINI_API_KEY',
  );
  const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());
  const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const hasLocal = Boolean(process.env.LOCAL_LLM_BASE_URL?.trim());

  return [
    {
      id: 'deterministic_fallback',
      label: 'Lokální deterministický engine',
      configured: true,
      note: 'Zero-API-Key provozní režim — vždy připraven bez klíčů',
    },
    {
      id: 'local_ollama',
      label: 'Lokální Ollama / llama.cpp',
      configured: hasLocal,
      note: formatSafeLocalEndpointNote(process.env.LOCAL_LLM_BASE_URL),
    },
    {
      id: 'gemini',
      label: 'Google Gemini (gemini-4-hydrogen)',
      configured: hasGemini,
      note: hasGemini
        ? 'Aktivní serverový klíč GEMINI_API_KEY'
        : 'Volitelný serverový klíč — automatický lokální fallback',
    },
    {
      id: 'openrouter',
      label: 'OpenRouter Multi-Model',
      configured: hasOpenRouter,
      note: hasOpenRouter ? 'Aktivní OPENROUTER_API_KEY' : 'Volitelný externí klíč',
    },
    {
      id: 'openai',
      label: 'OpenAI API',
      configured: hasOpenAi,
      note: hasOpenAi ? 'Aktivní OPENAI_API_KEY' : 'Volitelný externí klíč',
    },
    {
      id: 'anthropic',
      label: 'Anthropic Claude',
      configured: hasAnthropic,
      note: hasAnthropic ? 'Aktivní ANTHROPIC_API_KEY' : 'Volitelný externí klíč',
    },
  ];
}
