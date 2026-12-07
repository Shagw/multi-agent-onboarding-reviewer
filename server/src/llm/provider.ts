import Anthropic from '@anthropic-ai/sdk';
import Groq from 'groq-sdk';

/**
 * LLM abstraction. Agents depend on this interface, never on a vendor SDK.
 * The LLM is only used to *explain* (write a narrative); decisions come from
 * typed, deterministic policy so outcomes are reproducible and auditable.
 */
export interface NarrativeRequest {
  customerName: string;
  recommendation: string;
  rationale: string[];
}

export type LLMProviderName = 'mock-llm' | 'claude' | 'groq';

const SYSTEM_PROMPT =
  'You write short, factual explanations of bank onboarding review outcomes for a compliance reviewer. ' +
  'Use only the facts provided. Do not invent facts. Do not change the recommendation. 3 sentences maximum. ' +
  'All data is synthetic test data.';

export interface LLMProvider {
  readonly name: LLMProviderName;
  writeNarrative(req: NarrativeRequest): Promise<string>;
}

export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock-llm' as const;

  async writeNarrative(req: NarrativeRequest): Promise<string> {
    const verb =
      req.recommendation === 'APPROVE'
        ? 'is recommended for approval'
        : req.recommendation === 'REJECT'
          ? 'is recommended for rejection'
          : 'should be referred for manual review';
    const reasons = req.rationale.map((r) => r.replace(/\.$/, '')).join('; ');
    return `The onboarding application for ${req.customerName} ${verb}. Basis: ${reasons}.`;
  }
}

export class ClaudeProvider implements LLMProvider {
  readonly name = 'claude' as const;
  private readonly client = new Anthropic();

  async writeNarrative(req: NarrativeRequest): Promise<string> {
    const response = await this.client.beta.messages.create(
      {
        model: process.env.CLAUDE_MODEL ?? 'claude-opus-5-5',
        max_tokens: 1024,
        output_config: { effort: 'low' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: JSON.stringify({
              customer: req.customerName,
              recommendation: req.recommendation,
              rationale: req.rationale,
            }),
          },
        ],
      },
      { timeout: 20_000, maxRetries: 1 },
    );
    if (response.stop_reason === 'refusal') throw new Error('LLM declined to write narrative');
    const text = response.content
      .flatMap((b) => (b.type === 'text' ? [b.text] : []))
      .join('')
      .trim();
    if (!text) throw new Error('LLM returned empty narrative');
    return text;
  }
}

export class GroqProvider implements LLMProvider {
  readonly name = 'groq' as const;
  private readonly client = new Groq({ apiKey: process.env.GROQ_API_KEY });
  readonly model = process.env.GROQ_MODEL ?? 'openai/gpt-oss-120b';

  async writeNarrative(req: NarrativeRequest): Promise<string> {
    const completion = await this.client.chat.completions.create(
      {
        model: this.model,
        temperature: 0.2,
        // gpt-oss models reason before answering: keep reasoning light and leave room for the answer.
        ...(this.model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' as const, include_reasoning: false } : {}),
        max_completion_tokens: 1024,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              customer: req.customerName,
              recommendation: req.recommendation,
              rationale: req.rationale,
            }),
          },
        ],
      },
      { timeout: 20_000, maxRetries: 1 },
    );
    const text = completion.choices[0]?.message?.content?.trim();
    if (!text) throw new Error('Groq returned an empty narrative');
    return text;
  }
}

/**
 * Provider selection: LLM_PROVIDER=mock|groq|claude forces one; otherwise the
 * first available key wins (GROQ_API_KEY, then ANTHROPIC_API_KEY), else mock.
 */
export function createLLMProvider(): LLMProvider {
  const forced = process.env.LLM_PROVIDER;
  if (forced === 'mock') return new MockLLMProvider();
  if (forced === 'groq' || (!forced && process.env.GROQ_API_KEY)) return new GroqProvider();
  if (forced === 'claude' || (!forced && process.env.ANTHROPIC_API_KEY)) return new ClaudeProvider();
  return new MockLLMProvider();
}
