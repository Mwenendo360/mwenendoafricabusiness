import { GoogleGenAI } from "@google/genai";
import { enforceFreeFirstModel } from "./cost-guard";

const USER_AGENT_HEADER = { "User-Agent": "aistudio-build" } as const;

export const GEMINI_MODELS = {
  text: "gemini-helium",
  hydrogen: "gemini-4-hydrogen",
  pro: "gemini-4-neon",
  lite: "gemini-3.5-flash-lite",
  image: "gemini-3.1-flash-lite-image",
  tts: "gemini-3.8-flash-lite-tts",
  ttsDialogue: "gemini-3.8-flash-tts",
  video: "gemini-omni-1.2-flash",
} as const;

let _ai: GoogleGenAI | null = null;
let _aiKey: string | null = null;
let _audioAi: GoogleGenAI | null = null;
let _audioAiKey: string | null = null;
let _mediaBetaAi: GoogleGenAI | null = null;
let _mediaBetaAiKey: string | null = null;

function requireGeminiApiKey(): string {
  const key = process.env["GEMINI_API_KEY"]?.trim();
  if (!key) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it in Settings > Secrets to use AI features.",
    );
  }
  return key;
}

export function hasGeminiApiKey(): boolean {
  return Boolean(process.env["GEMINI_API_KEY"]?.trim());
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!_ai || _aiKey !== apiKey) {
    _ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: USER_AGENT_HEADER,
        retryOptions: { attempts: 1 },
      },
    });
    _aiKey = apiKey;
  }
  return _ai;
}

export function getGeminiAudioClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!_audioAi || _audioAiKey !== apiKey) {
    _audioAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: { headers: USER_AGENT_HEADER },
    });
    _audioAiKey = apiKey;
  }
  return _audioAi;
}

export function getGeminiMediaBetaClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!_mediaBetaAi || _mediaBetaAiKey !== apiKey) {
    _mediaBetaAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: { timeout: 300_000, headers: USER_AGENT_HEADER },
    });
    _mediaBetaAiKey = apiKey;
  }
  return _mediaBetaAi;
}

const GEMINI_VOICE_MAP = {
  alloy: "Kore",
  ash: "Charon",
  ballad: "Puck",
  coral: "Zephyr",
  echo: "Fenrir",
  fable: "Puck",
  nova: "Kore",
  onyx: "Charon",
  sage: "Zephyr",
  shimmer: "Kore",
  verse: "Fenrir",
} as const;

export function mapToGeminiVoice(voice: string): "Kore" | "Puck" | "Charon" | "Fenrir" | "Zephyr" {
  const lower = voice.trim().toLowerCase() as keyof typeof GEMINI_VOICE_MAP;
  return GEMINI_VOICE_MAP[lower] ?? "Charon";
}

export class GeminiApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GeminiApiError";
    this.status = status;
  }
}

function isThinkingModel(model: string): boolean {
  const m = model.toLowerCase();
  return (
    m.startsWith("gemini-4-") ||
    m.includes("helium") ||
    m.includes("hydrogen") ||
    m.includes("neon") ||
    m.includes("carbon") ||
    m.includes("argon")
  );
}

export type GeminiThinkingLevel = "minimal" | "low" | "medium" | "high" | "xhigh";

function supportsMinimalThinking(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes("helium") || m.includes("3.5-flash-lite");
}

function normalizeThinkingLevel(
  model: string,
  level?: GeminiThinkingLevel,
): GeminiThinkingLevel | undefined {
  if (!level) return undefined;
  if (level === "minimal" && !supportsMinimalThinking(model)) return "low";
  if (level === "xhigh") {
    const m = model.toLowerCase();
    if (!m.includes("helium") && !m.includes("hydrogen") && !m.includes("neon")) return "high";
  }
  return level;
}

function buildGenerationConfig(
  model: string,
  maxTokens?: number,
  thinkingLevel?: GeminiThinkingLevel,
): { max_output_tokens?: number; thinking_level?: GeminiThinkingLevel } | undefined {
  const out: { max_output_tokens?: number; thinking_level?: GeminiThinkingLevel } = {};
  if (maxTokens && maxTokens > 0) {
    // On thinking models, max_output_tokens includes reasoning tokens; sending
    // tight caps causes status="incomplete" with empty output_text.
    if (!isThinkingModel(model) || maxTokens >= 8_192) {
      out.max_output_tokens = maxTokens;
    }
  }
  const normalizedThinking = normalizeThinkingLevel(model, thinkingLevel);
  if (normalizedThinking && isThinkingModel(model)) {
    out.thinking_level = normalizedThinking;
  }
  return Object.keys(out).length ? out : undefined;
}

function extractInteractionText(interaction: {
  output_text?: string;
  steps?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
}): string {
  const direct = interaction.output_text?.trim();
  if (direct) return direct;
  const parts: string[] = [];
  for (const step of interaction.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const block of step.content ?? []) {
      if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
        parts.push(block.text);
      }
    }
  }
  return parts.join("").trim();
}

const rateLimitedModels = new Map<string, number>();

export function isModelRateLimited(model: string): boolean {
  const until = rateLimitedModels.get(model);
  if (!until) return false;
  if (until <= Date.now()) {
    rateLimitedModels.delete(model);
    return false;
  }
  return true;
}

export function isCapacityOrQuotaError(status: number, message = ""): boolean {
  return (
    status === 429 ||
    status === 503 ||
    status === 502 ||
    status === 504 ||
    /RESOURCE_EXHAUSTED|high demand|spikes in demand|overloaded|service unavailable|temporarily unavailable|capacity/i.test(
      message,
    )
  );
}

export function noteModelRateLimited(model: string, message = ""): void {
  if (!model || model === GEMINI_MODELS.lite) return;
  const isDailyOrZeroQuota = /per day|requests per day|limit:\s*0|check your billing/i.test(
    message,
  );
  const isTemporaryHighDemand =
    /high demand|spikes in demand|503|service unavailable|overloaded/i.test(message);
  const ttlMs = isDailyOrZeroQuota ? 60 * 60_000 : isTemporaryHighDemand ? 3 * 60_000 : 10 * 60_000;
  rateLimitedModels.set(model, Date.now() + ttlMs);
}

export function resolveFallbackModel(requested: string): string {
  if (!requested || requested === GEMINI_MODELS.lite) return requested || GEMINI_MODELS.lite;
  if (!isModelRateLimited(requested)) return requested;
  if (requested !== GEMINI_MODELS.text && !isModelRateLimited(GEMINI_MODELS.text)) {
    return GEMINI_MODELS.text;
  }
  return GEMINI_MODELS.lite;
}

export function clearModelRateLimits(): void {
  rateLimitedModels.clear();
}

export function clearModelRateLimitsForTest(): void {
  rateLimitedModels.clear();
}

let googleSearchCooldownUntil = 0;

export function isGoogleSearchCooldownActive(): boolean {
  if (googleSearchCooldownUntil <= Date.now()) {
    googleSearchCooldownUntil = 0;
    return false;
  }
  return true;
}

export function noteGoogleSearchFailure(status: number): void {
  if (status === 402 || status === 403 || status === 401) {
    // Credit depletion or invalid key won't resolve on quick retries; pause for 15 minutes.
    googleSearchCooldownUntil = Date.now() + 15 * 60_000;
  } else if (status === 429) {
    googleSearchCooldownUntil = Date.now() + 3 * 60_000;
  } else if (status >= 500) {
    googleSearchCooldownUntil = Date.now() + 60_000;
  }
}

export function clearGoogleSearchCooldownForTest(): void {
  googleSearchCooldownUntil = 0;
}

export function classifyGeminiError(err: unknown): GeminiApiError {
  if (err instanceof GeminiApiError) return err;
  const record =
    err && typeof err === "object"
      ? (err as { status?: unknown; statusCode?: unknown; name?: unknown; code?: unknown })
      : null;
  const msg = err instanceof Error ? err.message : String(err);
  const name = typeof record?.name === "string" ? record.name : "";
  const code = typeof record?.code === "string" ? record.code : "";
  if (name === "AbortError" || code === "ABORT_ERR" || /timed?\s*out/i.test(msg)) {
    return new GeminiApiError(504, "Gemini request timed out. Please try again.");
  }
  const numericStatus =
    typeof record?.status === "number" && record.status >= 400 && record.status < 600
      ? record.status
      : typeof record?.statusCode === "number" &&
          record.statusCode >= 400 &&
          record.statusCode < 600
        ? record.statusCode
        : null;
  const statusMatch = msg.match(/\b(400|401|402|403|404|429|500|502|503|504)\b/);
  const status = numericStatus ?? (statusMatch ? Number(statusMatch[1]) : 500);
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    return new GeminiApiError(
      429,
      "Gemini rate limit or quota reached. Please try again in a moment or check your billing tier.",
    );
  }
  if (status === 402 || /prepayment credits/i.test(msg)) {
    return new GeminiApiError(
      402,
      "Your Gemini API key's prepayment credits are depleted. Because billing is linked to this key, Google rejects even free-tier models — switch to an unbilled free-tier key in Settings > Secrets or top up credits in Google AI Studio.",
    );
  }
  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
    return new GeminiApiError(
      403,
      "Please check your Gemini API key or billing tier in Settings > Secrets.",
    );
  }
  if (
    status === 503 ||
    /high demand|spikes in demand|temporarily unavailable|service unavailable|overloaded/i.test(msg)
  ) {
    return new GeminiApiError(
      503,
      msg.includes("high demand")
        ? msg
        : "Gemini is currently experiencing high demand. Please try again in a moment.",
    );
  }
  return new GeminiApiError(status, msg);
}

export type InlineImageInput = { data: string; mimeType?: string } | string;

function parseImageBlock(img: InlineImageInput): {
  type: "image";
  data: string;
  mime_type: string;
} {
  if (typeof img === "string") {
    const m = /^data:([^;]+);base64,(.+)$/s.exec(img.trim());
    if (m) {
      return { type: "image", data: m[2]!, mime_type: m[1]! };
    }
    return {
      type: "image",
      data: img.replace(/^data:[^;]+;base64,/, ""),
      mime_type: "image/png",
    };
  }
  return {
    type: "image",
    data: img.data.replace(/^data:[^;]+;base64,/, ""),
    mime_type: img.mimeType || "image/png",
  };
}

function buildTextOrMultimodalInput(user: string, image?: InlineImageInput) {
  if (!image) return user;
  return [parseImageBlock(image), { type: "text" as const, text: user }];
}

export async function geminiText(opts: {
  system: string;
  user: string;
  image?: InlineImageInput;
  model?: string;
  taskName?: string;
  routine?: boolean;
  allowPaid?: boolean;
  maxTokens?: number;
  thinkingLevel?: GeminiThinkingLevel;
  timeoutMs?: number;
}): Promise<string> {
  const guarded = enforceFreeFirstModel({
    requestedModel: opts.model ?? GEMINI_MODELS.lite,
    taskName: opts.taskName,
    routine: opts.routine,
    allowPaidOverride: opts.allowPaid,
  });
  let model = resolveFallbackModel(guarded.model);
  const attemptText = async (targetModel: string): Promise<string> => {
    const ai = getGeminiClient();
    const generationConfig = buildGenerationConfig(targetModel, opts.maxTokens, opts.thinkingLevel);
    const reqOpts =
      opts.timeoutMs || targetModel !== GEMINI_MODELS.lite
        ? {
            ...(opts.timeoutMs ? { timeout: opts.timeoutMs } : {}),
            ...(targetModel !== GEMINI_MODELS.lite ? { maxRetries: 0 } : {}),
          }
        : undefined;
    let interaction = await ai.interactions.create(
      {
        model: targetModel,
        input: buildTextOrMultimodalInput(opts.user, opts.image),
        system_instruction: opts.system,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        store: false,
      },
      reqOpts,
    );
    let text = extractInteractionText(interaction as never);
    if (!text && interaction.status === "incomplete" && generationConfig) {
      interaction = await ai.interactions.create(
        {
          model: targetModel,
          input: buildTextOrMultimodalInput(opts.user, opts.image),
          system_instruction: opts.system,
          store: false,
        },
        reqOpts,
      );
      text = extractInteractionText(interaction as never);
    }
    if (!text) {
      throw new Error(
        `Gemini returned an empty response (status: ${interaction.status ?? "unknown"}).`,
      );
    }
    return text;
  };
  try {
    return await attemptText(model);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const classified = classifyGeminiError(err);
    if (isCapacityOrQuotaError(classified.status, rawMsg) && model !== GEMINI_MODELS.lite) {
      noteModelRateLimited(model, rawMsg);
      model = resolveFallbackModel(model);
      try {
        return await attemptText(model);
      } catch (fallbackErr) {
        throw classifyGeminiError(fallbackErr);
      }
    }
    throw classified;
  }
}

export type GoogleSearchCitation = {
  url: string;
  title: string;
  snippet: string;
};

export type GoogleSearchResult = {
  summary: string;
  citations: GoogleSearchCitation[];
  model: string;
};

export function extractGoogleSearchCitations(
  interaction: {
    steps?: Array<{
      type?: string;
      content?: Array<{
        type?: string;
        text?: string;
        annotations?: Array<{
          type?: string;
          url?: string;
          title?: string;
          start_index?: number;
          end_index?: number;
        }>;
      }>;
    }>;
  },
  maxSources = 12,
): GoogleSearchCitation[] {
  const byUrl = new Map<string, GoogleSearchCitation>();
  for (const step of interaction.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const block of step.content ?? []) {
      if (block.type !== "text") continue;
      const text = typeof block.text === "string" ? block.text : "";
      for (const ann of block.annotations ?? []) {
        if (ann.type !== "url_citation" || !ann.url) continue;
        const rawUrl = ann.url.trim();
        if (!/^https?:\/\//i.test(rawUrl)) continue;
        try {
          new URL(rawUrl);
        } catch {
          continue;
        }
        if (byUrl.has(rawUrl)) continue;
        let snippet = "";
        if (text) {
          const start =
            typeof ann.start_index === "number" && ann.start_index >= 0
              ? Math.max(0, ann.start_index - 120)
              : 0;
          const end =
            typeof ann.end_index === "number" && ann.end_index > start
              ? Math.min(text.length, ann.end_index + 160)
              : Math.min(text.length, start + 280);
          snippet = text
            .slice(start, end)
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 320);
        }
        byUrl.set(rawUrl, {
          url: rawUrl,
          title: (ann.title ?? "").trim(),
          snippet,
        });
        if (byUrl.size >= maxSources) return Array.from(byUrl.values());
      }
    }
  }
  return Array.from(byUrl.values());
}

/**
 * Live Google Search grounding via the Gemini Interactions API.
 * Uses `{ type: "google_search" }` and extracts clickable `url_citation`
 * entries from `model_output` steps. Applies a cooldown breaker on 401/402/403/429
 * so callers fall back immediately to RSS/Jina/Bing without stalling.
 */
export async function geminiGoogleSearch(opts: {
  query: string;
  system?: string;
  model?: string;
  maxSources?: number;
  timeoutMs?: number;
}): Promise<GoogleSearchResult> {
  if (isGoogleSearchCooldownActive()) {
    throw new GeminiApiError(
      429,
      "Google Search grounding is temporarily paused after an earlier quota or billing error.",
    );
  }
  const guarded = enforceFreeFirstModel({
    requestedModel: opts.model ?? GEMINI_MODELS.lite,
    taskName: "google_search",
    routine: true,
  });
  let model = resolveFallbackModel(guarded.model);
  const runOnce = async (targetModel: string): Promise<GoogleSearchResult> => {
    const ai = getGeminiClient();
    const reqOpts = {
      ...(opts.timeoutMs ? { timeout: opts.timeoutMs } : { timeout: 12_000 }),
      ...(targetModel !== GEMINI_MODELS.lite ? { maxRetries: 0 } : {}),
    };
    const interaction = await ai.interactions.create(
      {
        model: targetModel,
        input: opts.query,
        ...(opts.system ? { system_instruction: opts.system } : {}),
        tools: [{ type: "google_search" }],
        store: false,
      },
      reqOpts,
    );
    const summary = extractInteractionText(interaction as never);
    const citations = extractGoogleSearchCitations(interaction as never, opts.maxSources ?? 12);
    return { summary, citations, model: targetModel };
  };
  try {
    return await runOnce(model);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const classified = classifyGeminiError(err);
    if (
      classified.status === 401 ||
      classified.status === 402 ||
      classified.status === 403
    ) {
      noteGoogleSearchFailure(classified.status);
      throw classified;
    }
    if (isCapacityOrQuotaError(classified.status, rawMsg) && model !== GEMINI_MODELS.lite) {
      noteModelRateLimited(model, rawMsg);
      model = resolveFallbackModel(model);
      try {
        return await runOnce(model);
      } catch (fallbackErr) {
        const fbClassified = classifyGeminiError(fallbackErr);
        noteGoogleSearchFailure(fbClassified.status);
        throw fbClassified;
      }
    }
    noteGoogleSearchFailure(classified.status);
    throw classified;
  }
}

export function extractFirstJson<T>(text: string): T | undefined {
  const cleaned = text
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/i, "")
    .trim();
  const start = cleaned.search(/[{[]/);
  if (start < 0) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(cleaned.slice(start, i + 1)) as T;
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

export async function geminiJsonWithUsage<T>(opts: {
  system: string;
  user: string;
  image?: InlineImageInput;
  schema?: Record<string, unknown>;
  model?: string;
  taskName?: string;
  routine?: boolean;
  allowPaid?: boolean;
  maxTokens?: number;
  thinkingLevel?: GeminiThinkingLevel;
  timeoutMs?: number;
}): Promise<{ data: T; promptTokens: number; completionTokens: number; model: string }> {
  const guarded = enforceFreeFirstModel({
    requestedModel: opts.model ?? GEMINI_MODELS.lite,
    taskName: opts.taskName,
    routine: opts.routine,
    allowPaidOverride: opts.allowPaid,
  });
  let model = resolveFallbackModel(guarded.model);
  const runOnce = async (targetModel: string) => {
    const ai = getGeminiClient();
    const generationConfig = buildGenerationConfig(targetModel, opts.maxTokens, opts.thinkingLevel);
    const reqOpts =
      opts.timeoutMs || targetModel !== GEMINI_MODELS.lite
        ? {
            ...(opts.timeoutMs ? { timeout: opts.timeoutMs } : {}),
            ...(targetModel !== GEMINI_MODELS.lite ? { maxRetries: 0 } : {}),
          }
        : undefined;
    const responseFormat = opts.schema
      ? { type: "text" as const, mime_type: "application/json" as const, schema: opts.schema }
      : { type: "text" as const, mime_type: "application/json" as const };
    let interaction = await ai.interactions.create(
      {
        model: targetModel,
        input: buildTextOrMultimodalInput(opts.user, opts.image),
        system_instruction: opts.system,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        response_format: responseFormat,
        store: false,
      },
      reqOpts,
    );
    let raw = extractInteractionText(interaction as never);
    let parsed = extractFirstJson<T>(raw);
    if (parsed === undefined && interaction.status === "incomplete" && generationConfig) {
      interaction = await ai.interactions.create(
        {
          model: targetModel,
          input: buildTextOrMultimodalInput(opts.user, opts.image),
          system_instruction: opts.system,
          response_format: responseFormat,
          store: false,
        },
        reqOpts,
      );
      raw = extractInteractionText(interaction as never);
      parsed = extractFirstJson<T>(raw);
    }
    if (parsed === undefined) {
      throw new Error(
        `Gemini returned unreadable structured JSON (status: ${interaction.status ?? "unknown"}).`,
      );
    }
    const promptTokens = Number(
      interaction.usage?.total_input_tokens ??
        Math.ceil((opts.system.length + opts.user.length) / 4),
    );
    const completionTokens = Number(
      interaction.usage?.total_output_tokens ?? Math.ceil(raw.length / 4),
    );
    return { data: parsed, promptTokens, completionTokens, model: targetModel };
  };
  try {
    return await runOnce(model);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const classified = classifyGeminiError(err);
    if (isCapacityOrQuotaError(classified.status, rawMsg) && model !== GEMINI_MODELS.lite) {
      noteModelRateLimited(model, rawMsg);
      model = resolveFallbackModel(model);
      try {
        return await runOnce(model);
      } catch (fallbackErr) {
        throw classifyGeminiError(fallbackErr);
      }
    }
    throw classified;
  }
}

export type MultimodalInputPart =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mime_type: string }
  | { type: "audio"; data: string; mime_type: string }
  | { type: "document"; data: string; mime_type: string };

export async function geminiJson<T>(opts: {
  system: string;
  user: string;
  image?: InlineImageInput;
  schema?: Record<string, unknown>;
  model?: string;
  taskName?: string;
  routine?: boolean;
  allowPaid?: boolean;
  maxTokens?: number;
  thinkingLevel?: GeminiThinkingLevel;
  timeoutMs?: number;
}): Promise<T> {
  const res = await geminiJsonWithUsage<T>(opts);
  return res.data;
}

export async function geminiMultimodalJson<T>(opts: {
  system: string;
  parts: MultimodalInputPart[];
  schema?: Record<string, unknown>;
  model?: string;
  taskName?: string;
  routine?: boolean;
  allowPaid?: boolean;
  maxTokens?: number;
  thinkingLevel?: GeminiThinkingLevel;
  timeoutMs?: number;
}): Promise<T> {
  const guarded = enforceFreeFirstModel({
    requestedModel: opts.model ?? GEMINI_MODELS.lite,
    taskName: opts.taskName,
    routine: opts.routine,
    allowPaidOverride: opts.allowPaid,
  });
  let model = resolveFallbackModel(guarded.model);
  const runOnce = async (targetModel: string): Promise<T> => {
    const ai = getGeminiClient();
    const generationConfig = buildGenerationConfig(targetModel, opts.maxTokens, opts.thinkingLevel);
    const reqOpts =
      opts.timeoutMs || targetModel !== GEMINI_MODELS.lite
        ? {
            ...(opts.timeoutMs ? { timeout: opts.timeoutMs } : {}),
            ...(targetModel !== GEMINI_MODELS.lite ? { maxRetries: 0 } : {}),
          }
        : undefined;
    const responseFormat = opts.schema
      ? { type: "text" as const, mime_type: "application/json" as const, schema: opts.schema }
      : { type: "text" as const, mime_type: "application/json" as const };
    let interaction = await ai.interactions.create(
      {
        model: targetModel,
        input: opts.parts as never,
        system_instruction: opts.system,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        response_format: responseFormat,
        store: false,
      },
      reqOpts,
    );
    let raw = extractInteractionText(interaction as never);
    let parsed = extractFirstJson<T>(raw);
    if (parsed === undefined && interaction.status === "incomplete" && generationConfig) {
      interaction = await ai.interactions.create(
        {
          model: targetModel,
          input: opts.parts as never,
          system_instruction: opts.system,
          response_format: responseFormat,
          store: false,
        },
        reqOpts,
      );
      raw = extractInteractionText(interaction as never);
      parsed = extractFirstJson<T>(raw);
    }
    if (parsed === undefined) {
      throw new Error(
        `Gemini returned unreadable structured JSON (status: ${interaction.status ?? "unknown"}).`,
      );
    }
    return parsed;
  };
  try {
    return await runOnce(model);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const classified = classifyGeminiError(err);
    if (isCapacityOrQuotaError(classified.status, rawMsg) && model !== GEMINI_MODELS.lite) {
      noteModelRateLimited(model, rawMsg);
      model = resolveFallbackModel(model);
      try {
        return await runOnce(model);
      } catch (fallbackErr) {
        throw classifyGeminiError(fallbackErr);
      }
    }
    throw classified;
  }
}

export async function geminiSpeak(opts: {
  text: string;
  style?: string;
  voice?: string;
  dialogue?: boolean;
}): Promise<{ base64: string; mimeType: string }> {
  try {
    const audioAi = getGeminiAudioClient();
    const mappedVoice = mapToGeminiVoice(opts.voice ?? "onyx");
    const interaction = await audioAi.interactions.create({
      model: opts.dialogue ? GEMINI_MODELS.ttsDialogue : GEMINI_MODELS.tts,
      input: [
        {
          type: "text",
          text: opts.text,
          ...(opts.style
            ? {
                annotations: [
                  {
                    type: "speech_metadata" as const,
                    style: opts.style,
                  },
                ],
              }
            : {}),
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [{ language: "en-US", voice: mappedVoice }],
      },
      store: false,
    });
    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error("Gemini TTS returned no audio output.");
    }
    return {
      base64: audio.data,
      mimeType: audio.mime_type || "audio/wav",
    };
  } catch (err) {
    throw classifyGeminiError(err);
  }
}

export async function geminiGenerateImage(opts: {
  prompt: string;
  aspectRatio?: "1:1" | "16:9" | "9:16" | "3:2" | "2:3" | "4:3" | "3:4" | "4:5" | "5:4";
  referenceImages?: Array<{ base64: string; mimeType: string }>;
  model?: string;
}): Promise<{ base64: string; mimeType: string } | null> {
  const targetModel = opts.model ?? GEMINI_MODELS.image;
  if (isModelRateLimited(targetModel)) {
    throw new GeminiApiError(
      429,
      "Gemini rate limit or quota reached. Please try again in a moment or check your billing tier.",
    );
  }
  try {
    const ai = getGeminiClient();
    const input =
      opts.referenceImages && opts.referenceImages.length > 0
        ? [
            ...opts.referenceImages.map((img) => ({
              type: "image" as const,
              data: img.base64.replace(/^data:[^;]+;base64,/, ""),
              mime_type: img.mimeType || "image/png",
            })),
            { type: "text" as const, text: opts.prompt },
          ]
        : opts.prompt;

    const interaction = await ai.interactions.create(
      {
        model: targetModel,
        input,
        response_format: {
          type: "image",
          aspect_ratio: opts.aspectRatio ?? "16:9",
        },
        store: false,
      },
      { maxRetries: 0 },
    );

    const img = interaction.output_image;
    if (img?.data) {
      return { base64: img.data, mimeType: img.mime_type || "image/png" };
    }
    for (const step of interaction.steps ?? []) {
      if (step.type === "model_output") {
        for (const block of step.content ?? []) {
          if (block.type === "image" && block.data) {
            return { base64: block.data, mimeType: block.mime_type || "image/png" };
          }
        }
      }
    }
    return null;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const classified = classifyGeminiError(err);
    if (classified.status === 429) {
      noteModelRateLimited(targetModel, rawMsg);
    }
    throw classified;
  }
}

export async function geminiGenerateVideo(opts: {
  prompt: string;
  image?: InlineImageInput;
  aspectRatio?: "16:9" | "9:16";
  durationSeconds?: number;
  resolution?: "360p" | "720p" | "1080p";
}): Promise<Buffer> {
  try {
    const mediaBetaAi = getGeminiMediaBetaClient();
    const seconds = Math.min(15, Math.max(3, Math.round(opts.durationSeconds ?? 5)));
    const input = opts.image
      ? [parseImageBlock(opts.image), { type: "text" as const, text: opts.prompt }]
      : opts.prompt;

    const interaction = await mediaBetaAi.interactions.create(
      {
        model: GEMINI_MODELS.video,
        input,
        background: false,
        store: false,
        stream: false,
        response_format: {
          type: "video",
          aspect_ratio: opts.aspectRatio ?? "16:9",
          duration: `${seconds}s`,
          resolution: opts.resolution ?? "720p",
        },
      },
      { timeout: 300_000 },
    );

    const videoPart = interaction.output_video;
    if (videoPart?.data) {
      return Buffer.from(videoPart.data, "base64");
    }
    if (videoPart?.uri) {
      const parsedUri = new URL(videoPart.uri);
      if (
        parsedUri.protocol !== "https:" ||
        parsedUri.hostname !== "generativelanguage.googleapis.com"
      ) {
        throw new Error(`Unexpected video output host: ${parsedUri.origin}`);
      }
      const upstream = await fetch(parsedUri, {
        headers: { "x-goog-api-key": requireGeminiApiKey() },
      });
      if (!upstream.ok) {
        throw new Error(`Video download failed: HTTP ${upstream.status}`);
      }
      return Buffer.from(await upstream.arrayBuffer());
    }
    throw new Error(`No video output returned (status: ${interaction.status ?? "unknown"})`);
  } catch (err) {
    throw classifyGeminiError(err);
  }
}
