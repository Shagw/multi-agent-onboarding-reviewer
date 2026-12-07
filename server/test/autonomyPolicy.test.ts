import './setup.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AgentOutcome, Recommendation, RecommendationOutput } from '../../shared/contracts.js';
import { evaluateAutonomy } from '../src/orchestrator/autonomyPolicy.js';

const rec = (
  recommendation: Recommendation,
  confidence = 0.95,
  incompleteInputs: RecommendationOutput['incompleteInputs'] = [],
): AgentOutcome<RecommendationOutput> => ({
  status: 'SUCCESS',
  attempts: 1,
  output: {
    agent: 'RECOMMENDATION',
    recommendation,
    confidence,
    incompleteInputs,
    summary: recommendation,
    findings: [],
    rationale: ['test'],
    narrative: 'test',
    narrativeSource: 'mock-llm',
  },
});

describe('autonomy policy', () => {
  it('HUMAN_APPROVAL always routes to a human, even for a clean approval', () => {
    assert.equal(evaluateAutonomy('HUMAN_APPROVAL', rec('APPROVE')).route, 'HUMAN');
  });

  it('EXCEPTION_ONLY auto-executes a clean, high-confidence approval', () => {
    const r = evaluateAutonomy('EXCEPTION_ONLY', rec('APPROVE', 0.9));
    assert.deepEqual([r.route, r.route === 'AUTO_EXECUTE' && r.decision], ['AUTO_EXECUTE', 'APPROVE']);
  });

  it('never auto-executes an adverse action (REJECT)', () => {
    const r = evaluateAutonomy('EXCEPTION_ONLY', rec('REJECT', 0.99));
    assert.equal(r.route, 'HUMAN');
    assert.match(r.reasons.join(' '), /adverse action/);
  });

  it('routes REFER, low confidence and incomplete analysis to a human', () => {
    assert.equal(evaluateAutonomy('EXCEPTION_ONLY', rec('REFER')).route, 'HUMAN');
    assert.equal(evaluateAutonomy('EXCEPTION_ONLY', rec('APPROVE', 0.84)).route, 'HUMAN');
    assert.equal(evaluateAutonomy('EXCEPTION_ONLY', rec('APPROVE', 0.95, ['RISK_INDICATOR'])).route, 'HUMAN');
  });

  it('routes to a human when the recommendation agent itself failed', () => {
    const failed: AgentOutcome<RecommendationOutput> = { status: 'FAILED', error: 'boom', attempts: 3 };
    assert.equal(evaluateAutonomy('EXCEPTION_ONLY', failed).route, 'HUMAN');
  });
});
