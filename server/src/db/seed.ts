/**
 * SYNTHETIC seed data only. Names, numbers and addresses are fictitious.
 * Dates are relative to today so the scenarios stay valid over time.
 */
import { fileURLToPath } from 'node:url';
import type { NewOnboardingCase, OnboardingCase } from '../../../shared/contracts.js';
import { countCases, insertCase } from './repo.js';

const day = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => iso(new Date(Date.now() - n * day));
const yearsAgo = (n: number) => iso(new Date(Date.now() - n * 365.25 * day));
const inYears = (n: number) => iso(new Date(Date.now() + n * 365.25 * day));

function individual(name: string, overrides: Partial<NewOnboardingCase> = {}): NewOnboardingCase {
  const dob = yearsAgo(34);
  const base: NewOnboardingCase = {
    customer: {
      fullName: name,
      dateOfBirth: dob,
      nationality: 'GB',
      email: `${name.split(' ')[0]!.toLowerCase()}@example.test`,
      phone: '+44 7700 900123',
      customerType: 'INDIVIDUAL',
    },
    identity: {
      documentType: 'PASSPORT',
      documentNumber: 'X0000' + Math.floor(Math.random() * 9000 + 1000),
      fullNameOnDocument: name,
      dateOfBirthOnDocument: dob,
      issuingCountry: 'GB',
      expiryDate: inYears(5),
    },
    address: { line1: '12 Example Street', city: 'Testville', postcode: 'TE1 2ST', country: 'GB', yearsAtAddress: 4 },
    employment: {
      status: 'EMPLOYED',
      employerOrCompany: 'Fictional Widgets Ltd',
      occupation: 'Software Engineer',
      annualIncome: 65_000,
      sourceOfFunds: 'Salary',
    },
    documents: [
      { type: 'PROOF_OF_ID', fileName: 'passport.pdf', issuedDate: daysAgo(400), nameOnDocument: name },
      { type: 'PROOF_OF_ADDRESS', fileName: 'utility-bill.pdf', issuedDate: daysAgo(20), nameOnDocument: name, addressOnDocument: '12 Example Street, Testville, TE1 2ST' },
      { type: 'PROOF_OF_INCOME', fileName: 'payslip.pdf', issuedDate: daysAgo(15), nameOnDocument: name },
    ],
    riskIndicators: { pepMatch: false, sanctionsMatch: false, adverseMedia: false, highRiskCountry: false, expectedMonthlyVolume: 3_000 },
  };
  return { ...base, ...overrides };
}

export function buildSeedCases(): OnboardingCase[] {
  const clean = individual('Alice Synthetic');

  const missingDocs = individual('Bob Placeholder');
  missingDocs.documents = [
    { type: 'PROOF_OF_ID', fileName: 'passport.pdf', issuedDate: daysAgo(300), nameOnDocument: 'Bob Placeholder' },
    { type: 'PROOF_OF_ADDRESS', fileName: 'old-bank-statement.pdf', issuedDate: daysAgo(200), nameOnDocument: 'Bob Placeholder', addressOnDocument: '12 Example Street, Testville, TE1 2ST' },
  ];
  missingDocs.identity = { ...missingDocs.identity, expiryDate: daysAgo(30) };

  const mismatch = individual('Chen Example');
  mismatch.identity = { ...mismatch.identity, fullNameOnDocument: 'Charles Sample', dateOfBirthOnDocument: yearsAgo(29) };

  const sanctioned = individual('Dmitri Fictitious');
  sanctioned.riskIndicators = { ...sanctioned.riskIndicators, sanctionsMatch: true };

  const business = individual('Elena Mock');
  business.customer = { ...business.customer, customerType: 'BUSINESS', nationality: 'GB' };
  business.employment = {
    status: 'SELF_EMPLOYED',
    employerOrCompany: 'Mock Trading Ltd',
    occupation: 'Director',
    annualIncome: 120_000,
    sourceOfFunds: 'Business revenue',
    companyRegistrationNumber: '00000042',
  };
  business.documents = [
    ...business.documents,
    { type: 'COMPANY_REGISTRATION', fileName: 'certificate-of-incorporation.pdf', issuedDate: daysAgo(900), nameOnDocument: 'Elena Mock' },
  ];
  business.riskIndicators = { pepMatch: true, sanctionsMatch: false, adverseMedia: false, highRiskCountry: true, expectedMonthlyVolume: 50_000 };

  const flaky = individual('Farah Testcase');
  flaky.simulateFailure = { agent: 'IDENTITY_CONSISTENCY', mode: 'THROW', failAttempts: 1 };

  const broken = individual('George Dummy');
  broken.simulateFailure = { agent: 'RISK_INDICATOR', mode: 'INVALID_OUTPUT', failAttempts: 99 };

  const slow = individual('Hana Sample');
  slow.simulateFailure = { agent: 'DOCUMENT_COMPLETENESS', mode: 'TIMEOUT', failAttempts: 1 };

  const entries: [string, NewOnboardingCase][] = [
    ['CASE-001-CLEAN', clean],
    ['CASE-002-MISSING-DOCS', missingDocs],
    ['CASE-003-ID-MISMATCH', mismatch],
    ['CASE-004-SANCTIONS', sanctioned],
    ['CASE-005-PEP-BUSINESS', business],
    ['CASE-006-FLAKY-AGENT', flaky],
    ['CASE-007-BROKEN-AGENT', broken],
    ['CASE-008-SLOW-AGENT', slow],
  ];
  return entries.map(([id, c]) => ({ id, ...c }));
}

export function seedIfEmpty(): void {
  if (countCases() > 0) return;
  for (const c of buildSeedCases()) insertCase(c);
  console.log('Seeded synthetic onboarding cases.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) seedIfEmpty();
