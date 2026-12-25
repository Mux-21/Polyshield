import { z } from "zod";

const AuditSchema = z.object({
  score: z.number().min(0).max(100),
  summary: z.string().min(5).max(320),
});

export interface RulesAuditResult {
  score: number;
  summary: string;
}

interface MarketRulesData {
  question: string;
  description: string;
  resolutionSource: string | null;
}

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMarketRules(
  conditionId: string,
  marketSlug?: string
): Promise<MarketRulesData | null> {
  try {
    const byCond = await fetchWithTimeout(
      `https://gamma-api.polymarket.com/markets?condition_ids=${encodeURIComponent(conditionId)}`,
      { cache: "no-store" },
      10_000
    );

    if (byCond.ok) {
      const raw: unknown = await byCond.json();
      const match = (Array.isArray(raw) ? raw[0] : undefined) as Record<string, unknown> | undefined;
      if (match && typeof match.description === "string" && match.description.trim()) {
        return {
          question: String(match.question ?? ""),
          description: match.description,
          resolutionSource: typeof match.resolutionSource === "string" ? match.resolutionSource : null,
        };
      }
    }
  } catch (err) {
    console.warn(`[fetchMarketRules] conditionId lookup failed for ${conditionId}:`, err);
  }

  if (marketSlug) {
    const bySlug = await fetchWithTimeout(
      `https://gamma-api.polymarket.com/events?slug=${encodeURIComponent(marketSlug)}`,
      { cache: "no-store" },
      10_000
    );
    if (bySlug.ok) {
      const raw: unknown = await bySlug.json();
      const firstEvent = (Array.isArray(raw) ? raw[0] : undefined) as
        | { markets?: Record<string, unknown>[] }
        | undefined;
      const markets = Array.isArray(firstEvent?.markets) ? firstEvent.markets : [];
      const match =
        markets.find((m) => String(m.conditionId ?? "") === conditionId) ?? markets[0];
      if (match && typeof match.description === "string" && match.description.trim()) {
        return {
          question: String(match.question ?? ""),
          description: match.description,
          resolutionSource:
            typeof match.resolutionSource === "string" ? match.resolutionSource : null,
        };
      }
    }
  }

  return null;
}

async function callGeminiWithRetry(
  model: string,
  apiKey: string,
  prompt: string
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  for (let attempt = 1; attempt <= 3; attempt++) {
    let res: Response;
    try {
      res = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
          }),
        },
        20_000
      );
    } catch (err) {
      if (attempt < 3) {
        await sleep(attempt * 1000);
        continue;
      }
      throw err instanceof Error ? err : new Error("AI audit timed out. Please retry.");
    }

    if (res.ok) {
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const text = parts.find((p) => !p.thought && typeof p.text === "string")?.text;
      if (!text) throw new Error("Empty AI response. Please try again.");
      return text;
    }

    if (RETRYABLE_STATUSES.has(res.status) && attempt < 3) {
      await sleep(attempt * 1200);
      continue;
    }

    if (res.status === 503 || res.status === 429) {
      throw new Error("AI service temporarily busy. Please retry in a few seconds.");
    }

    throw new Error(`AI audit unavailable (HTTP ${res.status}).`);
  }

  throw new Error("AI service temporarily busy. Please retry in a few seconds.");
}

export async function auditMarketRules(params: {
  marketTitle: string;
  conditionId: string;
  marketSlug?: string;
}): Promise<RulesAuditResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY on server.");

  const rules = await fetchMarketRules(params.conditionId, params.marketSlug);
  if (!rules) throw new Error("Polymarket rules not found for this market.");

  const model = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
  const todayIso = new Date().toISOString().slice(0, 10);

  const prompt = [
    "You are a senior auditor assessing Polymarket resolution risks and UMA oracle rules.",
    `Current date (UTC): ${todayIso}. Strictly use this date as your temporal reference.`,
    "Analyze the rules below and detect traps: unclear source, subjective interpretation, timezone/date ambiguity, cancellation/50-50 clause, or misleading definitions compared to the title.",
    'Respond ONLY in strict JSON: {"score": <integer 0 to 100>, "summary": "<concise diagnosis in English, max 220 characters>"}.',
    "Scale: 0-30 = clear/objective rules; 31-65 = grey areas or strict conditions to watch; 66-100 = high UMA dispute risk or trap.",
    "",
    `Title: ${rules.question || params.marketTitle}`,
    `Declared source: ${rules.resolutionSource ?? "Not specified"}`,
    `Official rules:\n${rules.description.slice(0, 4500)}`,
  ].join("\n");

  const rawText = await callGeminiWithRetry(model, apiKey, prompt);
  const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const parsed = AuditSchema.parse(JSON.parse(cleaned));
  return { score: Math.round(parsed.score), summary: parsed.summary.trim() };
}
