import Anthropic from '@anthropic-ai/sdk';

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

export interface LLMProvider {
  readonly name: 'mock-llm' | 'claude';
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
        system:
          'You write short, factual explanations of bank onboarding review outcomes for a compliance reviewer. ' +
          'Use only the facts provided. Do not invent facts. Do not change the recommendation. 3 sentences maximum. ' +
          'All data is synthetic test data.',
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

export function createLLMProvider(): LLMProvider {
  const useClaude =
    process.env.LLM_PROVIDER === 'claude' ||
    (process.env.LLM_PROVIDER !== 'mock' && !!process.env.ANTHROPIC_API_KEY);
  return useClaude ? new ClaudeProvider() : new MockLLMProvider();
}
