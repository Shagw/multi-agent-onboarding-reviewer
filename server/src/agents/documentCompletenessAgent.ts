import type {
  CustomerType,
  DocumentCompletenessOutput,
  EmploymentStatus,
  Finding,
  IdentityDetails,
  SupportingDocument,
  SupportingDocumentType,
} from '../../../shared/contracts.js';
import { type Agent, type AgentContext, daysBetween, documentOutputSchema } from './agent.js';

/** Only the slice of the case this agent needs – handed over by the supervisor. */
export interface DocumentCompletenessInput {
  customerType: CustomerType;
  employmentStatus: EmploymentStatus;
  identity: Pick<IdentityDetails, 'documentType' | 'expiryDate'>;
  documents: SupportingDocument[];
}

const PROOF_OF_ADDRESS_MAX_AGE_DAYS = 90;

export class DocumentCompletenessAgent
  implements Agent<DocumentCompletenessInput, DocumentCompletenessOutput>
{
  readonly definition = {
    name: 'DOCUMENT_COMPLETENESS',
    goal: 'Confirm every document required for this customer type is present, current and unexpired.',
    role: 'Specialist reviewer (stage 2, runs in parallel with Identity Consistency).',
    consumes: 'Customer type, employment status, ID expiry and the list of supporting documents.',
    produces: 'Required / missing / stale documents, ID-expiry flag and findings.',
  } as const;
  readonly outputSchema = documentOutputSchema;

  async run(input: DocumentCompletenessInput, ctx: AgentContext): Promise<DocumentCompletenessOutput> {
    const required: SupportingDocumentType[] = ['PROOF_OF_ID', 'PROOF_OF_ADDRESS'];
    if (input.employmentStatus === 'EMPLOYED' || input.employmentStatus === 'SELF_EMPLOYED') {
      required.push('PROOF_OF_INCOME');
    }
    if (input.customerType === 'BUSINESS') required.push('COMPANY_REGISTRATION');

    const present = new Set(input.documents.map((d) => d.type));
    const missing = required.filter((t) => !present.has(t));
    const findings: Finding[] = missing.map((t) => ({
      code: 'DOC_MISSING',
      severity: 'HIGH',
      message: `Required document ${t} has not been provided.`,
      field: `documents.${t}`,
    }));

    const stale: SupportingDocumentType[] = [];
    for (const doc of input.documents) {
      if (doc.type !== 'PROOF_OF_ADDRESS') continue;
      const age = daysBetween(new Date(doc.issuedDate), ctx.now);
      if (age > PROOF_OF_ADDRESS_MAX_AGE_DAYS) {
        stale.push(doc.type);
        findings.push({
          code: 'DOC_STALE',
          severity: 'MEDIUM',
          message: `Proof of address "${doc.fileName}" is ${age} days old (max ${PROOF_OF_ADDRESS_MAX_AGE_DAYS}).`,
          field: 'documents.PROOF_OF_ADDRESS',
        });
      }
    }

    const idExpired = new Date(input.identity.expiryDate) < ctx.now;
    if (idExpired) {
      findings.push({
        code: 'ID_EXPIRED',
        severity: 'HIGH',
        message: `${input.identity.documentType} expired on ${input.identity.expiryDate}.`,
        field: 'identity.expiryDate',
      });
    }

    const complete = missing.length === 0 && stale.length === 0 && !idExpired;
    if (complete) {
      findings.push({ code: 'DOCS_COMPLETE', severity: 'INFO', message: 'All required documents are present and current.' });
    }

    return {
      agent: 'DOCUMENT_COMPLETENESS',
      summary: complete
        ? `All ${required.length} required documents present and current.`
        : `${missing.length} missing, ${stale.length} stale, ID ${idExpired ? 'expired' : 'valid'}.`,
      confidence: 0.95,
      findings,
      complete,
      requiredDocuments: required,
      missingDocuments: missing,
      staleDocuments: stale,
      idDocumentExpired: idExpired,
    };
  }
}
