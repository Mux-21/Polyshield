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

async function fetchMarketRules(
  conditionId: string,
  marketSlug?: string
): Promise<MarketRulesData | null> {
  const byCond = await fetch(
    `https://gamma-api.polymarket.com/markets?condition_ids=${encodeURIComponent(conditionId)}`,
    { cache: "no-store" }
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
  if (marketSlug) {
    const bySlug = await fetch(
      `https://gamma-api.polymarket.com/events?slug=${encodeURIComponent(marketSlug)}`,
      { cache: "no-store" }
    );
    if (bySlug.ok) {
      const raw: unknown = await bySlug.json();
      const firstEvent = (Array.isArray(raw) ? raw[0] : undefined) as { markets?: Record<string, unknown>[] } | undefined;
      const markets = Array.isArray(firstEvent?.markets) ? firstEvent.markets : [];
      const match = markets.find((m) => String(m.conditionId ?? "") === conditionId) ?? markets[0];
      if (match && typeof match.description === "string" && match.description.trim()) {
        return {
          question: String(match.question ?? ""),
          description: match.description,
          resolutionSource: typeof match.resolutionSource === "string" ? match.resolutionSource : null,
        };
      }
    }
  }
  return null;
}

async function callGeminiWithRetry(model: string, apiKey: string, prompt: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const text = parts.find((p) => !p.thought && typeof p.text === "string")?.text;
      if (!text) throw new Error("Réponse vide de l'IA. Réessaie dans un instant.");
      return text;
    }
    if (RETRYABLE_STATUSES.has(res.status) && attempt < 3) {
      await sleep(attempt * 1200);
      continue;
    }
    if (res.status === 503 || res.status === 429) {
      throw new Error("Service IA momentanément saturé, réessaie dans quelques secondes.");
    }
    throw new Error(`Audit IA indisponible (code ${res.status}).`);
  }
  throw new Error("Service IA momentanément saturé, réessaie dans quelques secondes.");
}

export async function auditMarketRules(params: {
  marketTitle: string;
  conditionId: string;
  marketSlug?: string;
}): Promise<RulesAuditResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY manquante côté serveur.");

  const rules = await fetchMarketRules(params.conditionId, params.marketSlug);
  if (!rules) throw new Error("Règles Polymarket introuvables pour ce marché.");

  const model = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
  const todayIso = new Date().toISOString().slice(0, 10);
  const prompt = [
    "Tu es un auditeur senior des risques de résolution Polymarket / oracle UMA.",
    `Date actuelle (UTC) : ${todayIso}. Utilise impérativement cette date comme référence temporelle.`,
    "Analyse les règles ci-dessous et détecte les pièges : source floue, interprétation subjective, ambiguïté de fuseau horaire/date, clause d'annulation/50-50, ou définition trompeuse vs le titre.",
    'Réponds UNIQUEMENT en JSON strict : {"score": <entier 0 à 100>, "summary": "<diagnostic en français, max 220 caractères>"}.',
    "Barème : 0-30 = règles objectives/claires ; 31-65 = zones grises ou conditions strictes à surveiller ; 66-100 = risque élevé de litige UMA ou piège.",
    "",
    `Titre : ${rules.question || params.marketTitle}`,
    `Source déclarée : ${rules.resolutionSource ?? "Non précisée"}`,
    `Règles officielles :\n${rules.description.slice(0, 4500)}`,
  ].join("\n");

  const rawText = await callGeminiWithRetry(model, apiKey, prompt);
  const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const parsed = AuditSchema.parse(JSON.parse(cleaned));
  return { score: Math.round(parsed.score), summary: parsed.summary.trim() };
}
