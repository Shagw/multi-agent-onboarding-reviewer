import type {
  AddressDetails,
  CustomerProfile,
  FieldMismatch,
  Finding,
  IdentityConsistencyOutput,
  IdentityDetails,
  SupportingDocument,
} from '../../../shared/contracts.js';
import { type Agent, type AgentContext, identityOutputSchema, normalise } from './agent.js';

export interface IdentityConsistencyInput {
  customer: Pick<CustomerProfile, 'fullName' | 'dateOfBirth'>;
  identity: IdentityDetails;
  address: Pick<AddressDetails, 'line1' | 'postcode'>;
  documents: SupportingDocument[];
}

function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j]!;
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j]!, dp[j - 1]!);
      prev = tmp;
    }
  }
  return 1 - dp[n]! / Math.max(m, n, 1);
}

export class IdentityConsistencyAgent
  implements Agent<IdentityConsistencyInput, IdentityConsistencyOutput>
{
  readonly definition = {
    name: 'IDENTITY_CONSISTENCY',
    goal: 'Verify that name, date of birth and address agree across the application, ID and supporting documents.',
    role: 'Specialist reviewer (stage 2, runs in parallel with Document Completeness).',
    consumes: 'Declared name/DOB, ID document details, declared address and supporting documents.',
    produces: 'Consistency flag, a list of field mismatches and graded findings.',
  } as const;
  readonly outputSchema = identityOutputSchema;

  async run(input: IdentityConsistencyInput, ctx: AgentContext): Promise<IdentityConsistencyOutput> {
    const mismatches: FieldMismatch[] = [];
    const findings: Finding[] = [];
    const declared = normalise(input.customer.fullName);

    const compareName = (actual: string, source: string) => {
      const n = normalise(actual);
      if (n === declared) return;
      const sameTokens = n.split(' ').sort().join(' ') === declared.split(' ').sort().join(' ');
      const score = similarity(n, declared);
      mismatches.push({ field: 'fullName', expected: input.customer.fullName, actual, source });
      findings.push({
        code: sameTokens ? 'NAME_ORDER_DIFFERS' : score >= 0.85 ? 'NAME_MINOR_VARIATION' : 'NAME_MISMATCH',
        severity: sameTokens ? 'LOW' : score >= 0.85 ? 'MEDIUM' : 'HIGH',
        message: `Name on ${source} ("${actual}") differs from declared name (similarity ${(score * 100).toFixed(0)}%).`,
        field: 'customer.fullName',
      });
    };

    compareName(input.identity.fullNameOnDocument, 'ID document');
    for (const doc of input.documents) compareName(doc.nameOnDocument, doc.fileName);

    if (input.identity.dateOfBirthOnDocument !== input.customer.dateOfBirth) {
      mismatches.push({
        field: 'dateOfBirth',
        expected: input.customer.dateOfBirth,
        actual: input.identity.dateOfBirthOnDocument,
        source: 'ID document',
      });
      findings.push({
        code: 'DOB_MISMATCH',
        severity: 'HIGH',
        message: 'Date of birth on ID does not match the declared date of birth.',
        field: 'customer.dateOfBirth',
      });
    }

    const ageYears = (ctx.now.getTime() - new Date(input.customer.dateOfBirth).getTime()) / (365.25 * 86_400_000);
    if (ageYears < 18) {
      findings.push({
        code: 'UNDERAGE',
        severity: 'CRITICAL',
        message: `Applicant is ${Math.floor(ageYears)} years old; minimum age is 18.`,
        field: 'customer.dateOfBirth',
      });
    }

    const poa = input.documents.find((d) => d.type === 'PROOF_OF_ADDRESS');
    if (poa?.addressOnDocument) {
      const doc = normalise(poa.addressOnDocument).replace(/\s/g, '');
      const postcode = normalise(input.address.postcode).replace(/\s/g, '');
      if (!doc.includes(postcode)) {
        mismatches.push({
          field: 'address',
          expected: `${input.address.line1}, ${input.address.postcode}`,
          actual: poa.addressOnDocument,
          source: poa.fileName,
        });
        findings.push({
          code: 'ADDRESS_MISMATCH',
          severity: 'HIGH',
          message: 'Proof of address does not match the declared address.',
          field: 'address',
        });
      }
    }

    const serious = findings.filter((f) => f.severity === 'HIGH' || f.severity === 'CRITICAL').length;
    const consistent = serious === 0;
    if (mismatches.length === 0) {
      findings.push({ code: 'IDENTITY_CONSISTENT', severity: 'INFO', message: 'Name, DOB and address agree across all sources.' });
    }

    return {
      agent: 'IDENTITY_CONSISTENCY',
      summary: consistent
        ? mismatches.length
          ? `Identity consistent with ${mismatches.length} minor variation(s).`
          : 'Identity details consistent across all sources.'
        : `${serious} serious identity inconsistency(ies) found.`,
      confidence: mismatches.length === 0 ? 0.95 : consistent ? 0.8 : 0.9,
      findings,
      consistent,
      mismatches,
    };
  }
}
