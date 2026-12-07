/**
 * Shared, typed contracts between frontend, backend and agents.
 * All data handled by this system is SYNTHETIC.
 */

// ---------- Onboarding case ----------

export type CustomerType = 'INDIVIDUAL' | 'BUSINESS';
export type IdDocumentType = 'PASSPORT' | 'DRIVING_LICENCE' | 'NATIONAL_ID';
export type EmploymentStatus = 'EMPLOYED' | 'SELF_EMPLOYED' | 'UNEMPLOYED' | 'RETIRED' | 'STUDENT';
export type SupportingDocumentType =
  | 'PROOF_OF_ID'
  | 'PROOF_OF_ADDRESS'
  | 'PROOF_OF_INCOME'
  | 'COMPANY_REGISTRATION';

export interface CustomerProfile {
  fullName: string;
  dateOfBirth: string; // ISO date
  nationality: string; // ISO-3166 alpha-2
  email: string;
  phone: string;
  customerType: CustomerType;
}

export interface IdentityDetails {
  documentType: IdDocumentType;
  documentNumber: string;
  fullNameOnDocument: string;
  dateOfBirthOnDocument: string;
  issuingCountry: string;
  expiryDate: string;
}

export interface AddressDetails {
  line1: string;
  city: string;
  postcode: string;
  country: string;
  yearsAtAddress: number;
}

export interface EmploymentDetails {
  status: EmploymentStatus;
  employerOrCompany?: string;
  occupation?: string;
  annualIncome: number;
  sourceOfFunds: string;
  companyRegistrationNumber?: string;
}

export interface SupportingDocument {
  type: SupportingDocumentType;
  fileName: string;
  issuedDate: string;
  nameOnDocument: string;
  addressOnDocument?: string;
}

export interface RiskIndicators {
  pepMatch: boolean;
  sanctionsMatch: boolean;
  adverseMedia: boolean;
  highRiskCountry: boolean;
  expectedMonthlyVolume: number;
}

/** Demo-only fault injection so failure/retry handling can be exercised. */
export interface SimulatedFailure {
  agent: SpecialistAgentName;
  mode: 'THROW' | 'INVALID_OUTPUT' | 'TIMEOUT';
  /** Number of attempts that fail before the agent recovers. >= maxAttempts means permanent failure. */
  failAttempts: number;
}

export interface OnboardingCase {
  id: string;
  customer: CustomerProfile;
  identity: IdentityDetails;
  address: AddressDetails;
  employment: EmploymentDetails;
  documents: SupportingDocument[];
  riskIndicators: RiskIndicators;
  simulateFailure?: SimulatedFailure;
}

export type NewOnboardingCase = Omit<OnboardingCase, 'id'>;

export type CaseStatus = 'NEW' | 'IN_REVIEW' | 'AWAITING_HUMAN' | 'APPROVED' | 'REJECTED';

/** Who executed the final decision: the autonomy policy (AUTO) or a human reviewer (HUMAN). */
export type DecisionChannel = 'AUTO' | 'HUMAN';

export interface CaseSummary {
  id: string;
  customerName: string;
  customerType: CustomerType;
  status: CaseStatus;
  /** 'system:autonomy-policy' or 'human:<name>'; null until a decision is executed. */
  decidedBy: string | null;
  decisionChannel: DecisionChannel | null;
  createdAt: string;
}

// ---------- Agents ----------

export type SpecialistAgentName = 'DOCUMENT_COMPLETENESS' | 'IDENTITY_CONSISTENCY' | 'RISK_INDICATOR';
export type AgentName = SpecialistAgentName | 'RECOMMENDATION';

export type Severity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface Finding {
  code: string;
  severity: Severity;
  message: string;
  field?: string;
}

interface AgentOutputBase {
  summary: string;
  /** 0..1 – the agent's confidence in its own output. */
  confidence: number;
  findings: Finding[];
}

export interface DocumentCompletenessOutput extends AgentOutputBase {
  agent: 'DOCUMENT_COMPLETENESS';
  complete: boolean;
  requiredDocuments: SupportingDocumentType[];
  missingDocuments: SupportingDocumentType[];
  staleDocuments: SupportingDocumentType[];
  idDocumentExpired: boolean;
}

export interface FieldMismatch {
  field: string;
  expected: string;
  actual: string;
  source: string;
}

export interface IdentityConsistencyOutput extends AgentOutputBase {
  agent: 'IDENTITY_CONSISTENCY';
  consistent: boolean;
  mismatches: FieldMismatch[];
}

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface RiskIndicatorOutput extends AgentOutputBase {
  agent: 'RISK_INDICATOR';
  riskScore: number; // 0..100
  riskLevel: RiskLevel;
  /** Hard-stop condition (e.g. sanctions hit) – terminates the workflow early. */
  hardStop: boolean;
}

export type Recommendation = 'APPROVE' | 'REJECT' | 'REFER';

export interface RecommendationOutput extends AgentOutputBase {
  agent: 'RECOMMENDATION';
  recommendation: Recommendation;
  rationale: string[];
  narrative: string;
  narrativeSource: 'mock-llm' | 'claude' | 'groq';
  incompleteInputs: SpecialistAgentName[];
}

export interface SpecialistOutputs {
  DOCUMENT_COMPLETENESS: DocumentCompletenessOutput;
  IDENTITY_CONSISTENCY: IdentityConsistencyOutput;
  RISK_INDICATOR: RiskIndicatorOutput;
}

/** Outcome envelope passed between stages: either a validated output or an explicit failure. */
export type AgentOutcome<T> =
  | { status: 'SUCCESS'; output: T; attempts: number }
  | { status: 'FAILED'; error: string; attempts: number }
  | { status: 'SKIPPED'; reason: string; attempts: 0 };

// ---------- Workflow ----------

export type AutonomyMode = 'HUMAN_APPROVAL' | 'EXCEPTION_ONLY';
export type RunState = 'PENDING' | 'RUNNING' | 'AWAITING_HUMAN' | 'COMPLETED' | 'FAILED';
export type StepStatus = 'SUCCESS' | 'ERROR' | 'INVALID_OUTPUT' | 'TIMEOUT' | 'SKIPPED';

export interface AgentStep {
  id: number;
  runId: string;
  agentName: AgentName;
  attempt: number;
  status: StepStatus;
  input: unknown;
  output: unknown;
  error: string | null;
  durationMs: number;
  createdAt: string;
}

export interface AuditEvent {
  id: number;
  runId: string | null;
  caseId: string | null;
  actor: string;
  event: string;
  detail: unknown;
  createdAt: string;
}

export type Decision = 'APPROVE' | 'REJECT';

export interface DecisionRecord {
  id: number;
  runId: string;
  decision: Decision;
  decidedBy: string; // 'human:<name>' or 'system:autonomy-policy'
  decisionChannel: DecisionChannel;
  comment: string | null;
  createdAt: string;
}

export interface WorkflowRun {
  id: string;
  caseId: string;
  autonomyMode: AutonomyMode;
  state: RunState;
  recommendation: Recommendation | null;
  confidence: number | null;
  /** Why the autonomy policy routed (or did not route) this run to a human. */
  routingReasons: string[];
  terminationReason: string | null;
  /** True when the risk gate returned a sanctions hard-stop on this run. */
  hardStop: boolean;
  decidedBy: string | null;
  decisionChannel: DecisionChannel | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface RunDetail {
  run: WorkflowRun;
  steps: AgentStep[];
  outputs: Partial<Record<AgentName, unknown>>;
  audit: AuditEvent[];
  decision: DecisionRecord | null;
}

export interface StartRunRequest {
  autonomyMode: AutonomyMode;
}

export interface DecisionRequest {
  decision: Decision;
  reviewer: string;
  comment?: string;
}

// ---------- Metadata ----------

export interface AgentDescriptor {
  name: AgentName;
  goal: string;
  role: string;
  consumes: string;
  produces: string;
}

export interface MetaResponse {
  agents: AgentDescriptor[];
  llm: 'mock-llm' | 'claude' | 'groq';
  policy: {
    minConfidenceForAuto: number;
    autoExecutableDecisions: readonly Decision[];
    /** Minimum justification length a human must give to approve a sanctions hard-stop. */
    sanctionsOverrideMinJustification: number;
  };
  supervisor: {
    maxAttemptsPerAgent: number;
    agentTimeoutMs: number;
    llmAgentTimeoutMs: number;
    backoffMs: number;
    maxTotalAttempts: number;
  };
}

export interface CaseDetailResponse {
  data: OnboardingCase;
  status: CaseStatus;
  decidedBy: string | null;
  decisionChannel: DecisionChannel | null;
  runs: WorkflowRun[];
}
