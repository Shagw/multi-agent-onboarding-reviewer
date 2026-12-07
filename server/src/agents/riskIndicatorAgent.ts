import type {
  CustomerProfile,
  EmploymentDetails,
  Finding,
  RiskIndicatorOutput,
  RiskIndicators,
  RiskLevel,
} from '../../../shared/contracts.js';
import { type Agent, riskOutputSchema } from './agent.js';

export interface RiskIndicatorInput {
  customer: Pick<CustomerProfile, 'customerType' | 'nationality'>;
  employment: Pick<EmploymentDetails, 'status' | 'annualIncome' | 'sourceOfFunds'>;
  riskIndicators: RiskIndicators;
}

const VAGUE_SOURCES = ['', 'cash', 'unknown', 'other', 'n/a', 'gift'];

export class RiskIndicatorAgent implements Agent<RiskIndicatorInput, RiskIndicatorOutput> {
  readonly definition = {
    name: 'RISK_INDICATOR',
    goal: 'Screen the applicant for financial-crime risk and decide whether a hard-stop applies.',
    role: 'Gatekeeper (stage 1). A hard-stop terminates the workflow before further review.',
    consumes: 'Screening flags (PEP, sanctions, adverse media, country), income, source of funds and expected volume.',
    produces: 'A 0–100 risk score, risk level, hard-stop flag and weighted findings.',
  } as const;
  readonly outputSchema = riskOutputSchema;

  async run(input: RiskIndicatorInput): Promise<RiskIndicatorOutput> {
    const r = input.riskIndicators;
    const findings: Finding[] = [];
    let score = 0;
    const add = (points: number, f: Finding) => {
      score += points;
      findings.push(f);
    };

    if (r.sanctionsMatch) {
      add(100, { code: 'SANCTIONS_MATCH', severity: 'CRITICAL', message: 'Applicant matches a (synthetic) sanctions list entry.' });
    }
    if (r.pepMatch) add(35, { code: 'PEP', severity: 'HIGH', message: 'Applicant is a politically exposed person; enhanced due diligence required.' });
    if (r.adverseMedia) add(25, { code: 'ADVERSE_MEDIA', severity: 'MEDIUM', message: 'Adverse media hits found during screening.' });
    if (r.highRiskCountry) add(25, { code: 'HIGH_RISK_COUNTRY', severity: 'MEDIUM', message: 'Connection to a high-risk jurisdiction.' });

    const annualVolume = r.expectedMonthlyVolume * 12;
    if (input.employment.annualIncome > 0 && annualVolume > input.employment.annualIncome * 3) {
      add(20, {
        code: 'VOLUME_EXCEEDS_INCOME',
        severity: 'MEDIUM',
        message: `Expected annual volume (${annualVolume}) is over 3x declared income (${input.employment.annualIncome}).`,
      });
    } else if (input.employment.annualIncome === 0 && r.expectedMonthlyVolume > 2_000) {
      add(20, { code: 'VOLUME_WITHOUT_INCOME', severity: 'MEDIUM', message: 'Significant expected volume with no declared income.' });
    }

    if (VAGUE_SOURCES.includes(input.employment.sourceOfFunds.trim().toLowerCase())) {
      add(15, { code: 'VAGUE_SOURCE_OF_FUNDS', severity: 'MEDIUM', message: `Source of funds "${input.employment.sourceOfFunds}" is insufficiently specific.` });
    }
    if (input.customer.customerType === 'BUSINESS') {
      add(5, { code: 'BUSINESS_CUSTOMER', severity: 'LOW', message: 'Business customers carry baseline additional risk.' });
    }

    score = Math.min(100, score);
    const level: RiskLevel = score >= 60 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW';
    const hardStop = r.sanctionsMatch;
    if (findings.length === 0) findings.push({ code: 'NO_RISK_INDICATORS', severity: 'INFO', message: 'No risk indicators triggered.' });

    return {
      agent: 'RISK_INDICATOR',
      summary: hardStop ? 'HARD STOP: sanctions match.' : `Risk ${level} (score ${score}/100).`,
      confidence: 0.9,
      findings,
      riskScore: score,
      riskLevel: level,
      hardStop,
    };
  }
}
