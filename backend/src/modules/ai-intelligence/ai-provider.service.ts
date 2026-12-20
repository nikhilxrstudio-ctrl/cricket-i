import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';

export interface AiUsageMetrics {
  requestsTotal: number;
  requestsSucceeded: number;
  cacheHits: number;
  fallbacksToDeterministic: number;
  rateLimited429: number;
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorCategory: string | null;
}

export interface AiProviderStatus {
  mode: 'deterministic' | 'ollama' | 'gemini';
  geminiConfigured: boolean;
  geminiModel: string;
  ollamaConfigured: boolean;
  ollamaUrl: string;
  ollamaModel: string;
  ollamaReachable: boolean;
  cost: string;
  note: string;
  usage: AiUsageMetrics;
  cacheEntries: number;
  predictionAuthority: string;
}

export interface NarrationResult {
  text: string;
  providerUsed: string;
  fallbackUsed: boolean;
  cacheHit?: boolean;
  errorCategory?: string | null;
}

interface CacheRecord {
  text: string;
  providerUsed: string;
  expiresAt: number;
}

@Injectable()
export class AiProviderService {
  private readonly logger = new Logger(AiProviderService.name);
  private readonly mode: 'deterministic' | 'ollama' | 'gemini';
  private readonly geminiApiKey: string;
  private readonly geminiModel: string;
  private readonly geminiTimeoutMs: number;
  private readonly ollamaUrl: string;
  private readonly ollamaModel: string;

  private readonly cache = new Map<string, CacheRecord>();
  private readonly maxCacheEntries = 200;
  private readonly cacheTtlMs = 15 * 60 * 1000;
  private lastGeminiRequestMs = 0;
  private readonly minIntervalMs = 250;

  private readonly usage: AiUsageMetrics = {
    requestsTotal: 0,
    requestsSucceeded: 0,
    cacheHits: 0,
    fallbacksToDeterministic: 0,
    rateLimited429: 0,
    promptTokens: 0,
    candidateTokens: 0,
    totalTokens: 0,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastErrorCategory: null,
  };

  constructor(private readonly configService: ConfigService) {
    const rawKey = (this.configService.get<string>('GEMINI_API_KEY') || '').trim();
    this.geminiApiKey = rawKey.replace(/^["']|["']$/g, '').trim();
    const rawModel = (this.configService.get<string>('GEMINI_MODEL') || 'gemini-3.8-flash').trim();
    this.geminiModel = rawModel.replace(/^["']|["']$/g, '').trim() || 'gemini-3.8-flash';
    this.geminiTimeoutMs = Math.max(
      2000,
      Math.min(60000, Number(this.configService.get<string>('GEMINI_TIMEOUT_MS') || 20000)),
    );

    const configured = (this.configService.get<string>('AI_PROVIDER') || '').trim().toLowerCase();
    if (configured === 'deterministic') {
      this.mode = 'deterministic';
    } else if (configured === 'ollama') {
      this.mode = 'ollama';
    } else if (configured === 'gemini' || this.geminiApiKey.length > 0) {
      this.mode = this.geminiApiKey.length > 0 ? 'gemini' : 'deterministic';
    } else {
      this.mode = 'deterministic';
    }

    this.ollamaUrl = this.configService.get<string>('OLLAMA_BASE_URL') || 'http://localhost:11434';
    this.ollamaModel = this.configService.get<string>('OLLAMA_MODEL') || 'llama3.2';

    this.logger.log(
      `AiProviderService initialized: mode=${this.mode}, geminiConfigured=${this.geminiApiKey.length > 0}, model=${this.geminiModel}`,
    );
  }

  private classifyHttpError(status: number): string {
    if (status === 400) return 'HTTP_400_BAD_REQUEST';
    if (status === 401) return 'HTTP_401_UNAUTHORIZED';
    if (status === 403) return 'HTTP_403_FORBIDDEN';
    if (status === 404) return 'HTTP_404_MODEL_NOT_FOUND';
    if (status === 429) return 'HTTP_429_RATE_LIMIT_OR_QUOTA';
    if (status >= 500) return `HTTP_${status}_SERVER_ERROR`;
    return `HTTP_${status}_ERROR`;
  }

  private makeCacheKey(prompt: string): string {
    return createHash('sha256').update(`${this.geminiModel}::${prompt}`).digest('hex');
  }

  private readCache(key: string): CacheRecord | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry;
  }

  private writeCache(key: string, text: string, providerUsed: string): void {
    if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      text,
      providerUsed,
      expiresAt: Date.now() + this.cacheTtlMs,
    });
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async getStatus(): Promise<AiProviderStatus> {
    let ollamaReachable = false;
    if (this.mode === 'ollama') {
      try {
        const res = await fetch(`${this.ollamaUrl}/api/tags`, {
          signal: AbortSignal.timeout(1500),
        });
        ollamaReachable = res.ok;
      } catch {
        ollamaReachable = false;
      }
    }

    const geminiConfigured = this.geminiApiKey.length > 0;
    let cost = 'FREE ($0)';
    let note =
      'Running 100% locally with deterministic analytics (zero external API cost). Add GEMINI_API_KEY in backend/.env to enable Gemini AI synthesis.';

    if (this.mode === 'gemini' && geminiConfigured) {
      cost = 'Gemini API (Free tier / key-based quota)';
      note = `Gemini (${this.geminiModel}) connected via x-goog-api-key header for grounded cricket analysis; all statistics and ML probabilities remain computed by PostgreSQL / v18 / live-t20-chase-v1.`;
    } else if (this.mode === 'ollama' && ollamaReachable) {
      note = `Local Ollama (${this.ollamaModel}) connected for prose narration; all numbers remain 100% PostgreSQL-computed.`;
    }

    return {
      mode: this.mode,
      geminiConfigured,
      geminiModel: this.geminiModel,
      ollamaConfigured: this.mode === 'ollama',
      ollamaUrl: this.ollamaUrl,
      ollamaModel: this.ollamaModel,
      ollamaReachable,
      cost,
      note,
      usage: { ...this.usage },
      cacheEntries: this.cache.size,
      predictionAuthority: 'ml-models-only (v18.0-elo-player-ml & live-t20-chase-v1)',
    };
  }

  /**
   * Narrate / synthesize verified PostgreSQL facts using Gemini or Ollama when configured.
   * Never computes or alters ML probabilities; falls back explicitly to deterministic text.
   * Never logs or exposes API keys.
   */
  async narrate(
    deterministicText: string,
    verifiedFacts: Record<string, unknown>,
    userQuestion?: string,
  ): Promise<NarrationResult> {
    if (this.mode === 'gemini' && this.geminiApiKey) {
      const prompt = [
        'You are a Senior Cricket Data Analyst.',
        userQuestion ? `User question: ${userQuestion}` : '',
        'STRICT GROUNDING RULES:',
        '1. Use ONLY the exact numbers, player names, team records, weather stats, and dates from the Verified PostgreSQL JSON below.',
        '2. NEVER invent scores, players, injuries, pitch conditions, weather conditions, or probabilities not supported by the JSON.',
        '3. Separate verified facts from any uncertainty or missing data (such as unannounced Playing XI or 0 direct head-to-head matches).',
        '4. Be concise, structured, and insightful (3-6 sentences).',
        `Verified PostgreSQL JSON: ${JSON.stringify(verifiedFacts)}`,
        `Baseline summary: ${deterministicText}`,
      ]
        .filter(Boolean)
        .join('\n');

      const cacheKey = this.makeCacheKey(prompt);
      const cached = this.readCache(cacheKey);
      if (cached) {
        this.usage.cacheHits += 1;
        return {
          text: cached.text,
          providerUsed: cached.providerUsed,
          fallbackUsed: false,
          cacheHit: true,
          errorCategory: null,
        };
      }

      // Simple per-instance rate-limit spacing
      const now = Date.now();
      const elapsed = now - this.lastGeminiRequestMs;
      if (elapsed < this.minIntervalMs) {
        await this.sleep(this.minIntervalMs - elapsed);
      }
      this.lastGeminiRequestMs = Date.now();

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.geminiModel)}:generateContent`;
      const maxRetries = 2;
      let lastCategory = 'UNKNOWN_ERROR';

      this.usage.requestsTotal += 1;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': this.geminiApiKey,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
            }),
            signal: AbortSignal.timeout(this.geminiTimeoutMs),
          });

          if (!res.ok) {
            lastCategory = this.classifyHttpError(res.status);
            if (res.status === 429) {
              this.usage.rateLimited429 += 1;
            }
            this.logger.warn(
              `Gemini request failed (${lastCategory}, model=${this.geminiModel}, attempt=${attempt + 1}/${maxRetries + 1})`,
            );
            const retryable = res.status === 429 || res.status >= 500;
            if (retryable && attempt < maxRetries) {
              await this.sleep(500 * Math.pow(2, attempt));
              continue;
            }
            break;
          }

          const data = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              totalTokenCount?: number;
            };
          };

          if (data.usageMetadata) {
            this.usage.promptTokens += Number(data.usageMetadata.promptTokenCount || 0);
            this.usage.candidateTokens += Number(data.usageMetadata.candidatesTokenCount || 0);
            this.usage.totalTokens += Number(data.usageMetadata.totalTokenCount || 0);
          }

          const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (text && text.length > 15) {
            const providerUsed = `gemini:${this.geminiModel}`;
            this.usage.requestsSucceeded += 1;
            this.usage.lastSuccessAt = new Date().toISOString();
            this.writeCache(cacheKey, text, providerUsed);
            return {
              text,
              providerUsed,
              fallbackUsed: false,
              cacheHit: false,
              errorCategory: null,
            };
          }

          lastCategory = 'EMPTY_OR_SHORT_RESPONSE';
          this.logger.warn(`Gemini returned empty/short text (model=${this.geminiModel})`);
          break;
        } catch (err) {
          const isTimeout = err instanceof Error && err.name === 'TimeoutError';
          lastCategory = isTimeout ? 'TIMEOUT_ERROR' : 'NETWORK_ERROR';
          this.logger.warn(
            `Gemini transport failure (${lastCategory}, model=${this.geminiModel}, attempt=${attempt + 1}/${maxRetries + 1})`,
          );
          if (attempt < maxRetries) {
            await this.sleep(500 * Math.pow(2, attempt));
            continue;
          }
          break;
        }
      }

      this.usage.fallbacksToDeterministic += 1;
      this.usage.lastErrorAt = new Date().toISOString();
      this.usage.lastErrorCategory = lastCategory;
      return {
        text: deterministicText,
        providerUsed: 'deterministic-analytics-engine',
        fallbackUsed: true,
        cacheHit: false,
        errorCategory: lastCategory,
      };
    }

    if (this.mode === 'ollama') {
      try {
        const prompt = [
          'You are a cricket data analyst. Rewrite the summary below into 2-3 clear sentences.',
          'STRICT RULES: Use ONLY the exact numbers in the verified JSON facts. Do NOT invent, round differently, or add any statistic not present.',
          `Verified facts: ${JSON.stringify(verifiedFacts)}`,
          `Draft summary: ${deterministicText}`,
        ].join('\n');

        const res = await fetch(`${this.ollamaUrl}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: this.ollamaModel,
            prompt,
            stream: false,
          }),
          signal: AbortSignal.timeout(5000),
        });

        if (res.ok) {
          const data = (await res.json()) as { response?: string };
          if (data.response && data.response.trim().length > 10) {
            return {
              text: data.response.trim(),
              providerUsed: `ollama:${this.ollamaModel}`,
              fallbackUsed: false,
            };
          }
        }
      } catch {
        this.logger.warn('Ollama request failed; falling back to deterministic engine');
      }
    }

    return {
      text: deterministicText,
      providerUsed: 'deterministic-analytics-engine',
      fallbackUsed: false,
    };
  }
}
