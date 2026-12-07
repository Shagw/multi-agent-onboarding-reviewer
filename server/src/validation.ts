import { z } from 'zod';
import type { DecisionRequest, NewOnboardingCase, StartRunRequest } from '../../shared/contracts.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

/** Runtime validation of untrusted API input against the shared contract. */
export const newCaseSchema: z.ZodType<NewOnboardingCase> = z.object({
  customer: z.object({
    fullName: z.string().min(1),
    dateOfBirth: isoDate,
    nationality: z.string().length(2),
    email: z.string().email(),
    phone: z.string().min(5),
    customerType: z.enum(['INDIVIDUAL', 'BUSINESS']),
  }),
  identity: z.object({
    documentType: z.enum(['PASSPORT', 'DRIVING_LICENCE', 'NATIONAL_ID']),
    documentNumber: z.string().min(1),
    fullNameOnDocument: z.string().min(1),
    dateOfBirthOnDocument: isoDate,
    issuingCountry: z.string().length(2),
    expiryDate: isoDate,
  }),
  address: z.object({
    line1: z.string().min(1),
    city: z.string().min(1),
    postcode: z.string().min(1),
    country: z.string().length(2),
    yearsAtAddress: z.number().min(0),
  }),
  employment: z.object({
    status: z.enum(['EMPLOYED', 'SELF_EMPLOYED', 'UNEMPLOYED', 'RETIRED', 'STUDENT']),
    employerOrCompany: z.string().optional(),
    occupation: z.string().optional(),
    annualIncome: z.number().min(0),
    sourceOfFunds: z.string(),
    companyRegistrationNumber: z.string().optional(),
  }),
  documents: z.array(
    z.object({
      type: z.enum(['PROOF_OF_ID', 'PROOF_OF_ADDRESS', 'PROOF_OF_INCOME', 'COMPANY_REGISTRATION']),
      fileName: z.string().min(1),
      issuedDate: isoDate,
      nameOnDocument: z.string().min(1),
      addressOnDocument: z.string().optional(),
    }),
  ),
  riskIndicators: z.object({
    pepMatch: z.boolean(),
    sanctionsMatch: z.boolean(),
    adverseMedia: z.boolean(),
    highRiskCountry: z.boolean(),
    expectedMonthlyVolume: z.number().min(0),
  }),
  simulateFailure: z
    .object({
      agent: z.enum(['DOCUMENT_COMPLETENESS', 'IDENTITY_CONSISTENCY', 'RISK_INDICATOR']),
      mode: z.enum(['THROW', 'INVALID_OUTPUT', 'TIMEOUT']),
      failAttempts: z.number().int().min(1).max(10),
    })
    .optional(),
});

export const startRunSchema: z.ZodType<StartRunRequest> = z.object({
  autonomyMode: z.enum(['HUMAN_APPROVAL', 'EXCEPTION_ONLY']),
});

export const decisionSchema: z.ZodType<DecisionRequest> = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reviewer: z.string().trim().min(1).max(80),
  comment: z.string().max(1000).optional(),
});

/** Normalises any ISO date/datetime to the stored UTC format so string comparison in SQL is correct. */
const isoInstant = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'expected an ISO date or datetime')
  .transform((v) => new Date(v).toISOString());

export const caseListQuerySchema = z
  .object({ from: isoInstant.optional(), to: isoInstant.optional() })
  .refine((q) => !q.from || !q.to || q.from < q.to, { message: '`from` must be before `to`' });
