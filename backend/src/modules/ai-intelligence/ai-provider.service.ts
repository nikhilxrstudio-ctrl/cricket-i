import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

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
}

@Injectable()
export class AiProviderService {
  private readonly mode: 'deterministic' | 'ollama' | 'gemini';
  private readonly geminiApiKey: string;
  private readonly geminiModel: string;
  private readonly ollamaUrl: string;
  private readonly ollamaModel: string;

  constructor(private readonly configService: ConfigService) {
    this.geminiApiKey = (this.configService.get<string>('GEMINI_API_KEY') || '').trim();
    this.geminiModel = this.configService.get<string>('GEMINI_MODEL') || 'gemini-3-flash-preview';
    const configured = (this.configService.get<string>('AI_PROVIDER') || '').toLowerCase();

    if (configured === 'gemini' || (configured !== 'ollama' && configured !== 'deterministic' && this.geminiApiKey.length > 0)) {
      this.mode = this.geminiApiKey ? 'gemini' : 'deterministic';
    } else if (configured === 'ollama') {
      this.mode = 'ollama';
    } else {
      this.mode = this.geminiApiKey ? 'gemini' : 'deterministic';
    }

    this.ollamaUrl = this.configService.get<string>('OLLAMA_BASE_URL') || 'http://localhost:11434';
    this.ollamaModel = this.configService.get<string>('OLLAMA_MODEL') || 'llama3.2';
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
      cost = 'Gemini API (Free tier / key-based)';
      note = `Gemini (${this.geminiModel}) connected for grounded reasoning & match analysis; all statistics are computed from PostgreSQL.`;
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
    };
  }

  /**
   * Narrate / synthesize verified PostgreSQL facts using Gemini or Ollama when configured.
   * Never computes or alters numbers; falls back immediately to deterministic text.
   */
  async narrate(
    deterministicText: string,
    verifiedFacts: Record<string, unknown>,
    userQuestion?: string,
  ): Promise<{ text: string; providerUsed: string }> {
    if (this.mode === 'gemini' && this.geminiApiKey) {
      try {
        const prompt = [
          'You are a Senior Cricket Data Analyst.',
          userQuestion ? `User question: ${userQuestion}` : '',
          'STRICT GROUNDING RULES:',
          '1. Use ONLY the exact numbers, player names, team records, weather stats, and dates from the Verified PostgreSQL JSON below.',
          '2. NEVER invent scores, players, weather conditions, or probabilities not supported by the JSON.',
          '3. If discussing a match prediction or who will win, clearly state that any edge is based on the historical 1-year dataset & form metrics shown, and note any missing data (such as unannounced Playing XI or 0 direct head-to-head matches).',
          '4. Be concise, structured, and insightful (3-6 sentences).',
          `Verified PostgreSQL JSON: ${JSON.stringify(verifiedFacts)}`,
          `Baseline summary: ${deterministicText}`,
        ]
          .filter(Boolean)
          .join('\n');

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.geminiModel)}:generateContent?key=${encodeURIComponent(this.geminiApiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
          }),
          signal: AbortSignal.timeout(20000),
        });

        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (text && text.length > 15) {
            return { text, providerUsed: `gemini:${this.geminiModel}` };
          }
        }
      } catch {
        // Fall back silently to deterministic narration
      }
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
            return { text: data.response.trim(), providerUsed: `ollama:${this.ollamaModel}` };
          }
        }
      } catch {
        // Fallback silently to deterministic narration
      }
    }

    return { text: deterministicText, providerUsed: 'deterministic-analytics-engine' };
  }
}
