import type {
  AutonomyMode,
  CaseDetailResponse,
  CaseSummary,
  DecisionRequest,
  MetaResponse,
  NewOnboardingCase,
  OnboardingCase,
  RunDetail,
} from '../../shared/contracts';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issues: string[] = [],
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const b = body as { error?: string; issues?: string[] };
    throw new ApiError(b.error ?? `Request failed (${res.status})`, res.status, b.issues ?? []);
  }
  return body as T;
}

/** Typed API client – every call returns a shared contract type. */
export const api = {
  meta: () => request<MetaResponse>('/meta'),
  /** Optional created-at range: from inclusive, to exclusive (ISO timestamps). */
  listCases: (range: { from?: string; to?: string } = {}) => {
    const qs = new URLSearchParams();
    if (range.from) qs.set('from', range.from);
    if (range.to) qs.set('to', range.to);
    const q = qs.toString();
    return request<CaseSummary[]>(`/cases${q ? `?${q}` : ''}`);
  },
  getCase: (id: string) => request<CaseDetailResponse>(`/cases/${encodeURIComponent(id)}`),
  createCase: (c: NewOnboardingCase) =>
    request<OnboardingCase>('/cases', { method: 'POST', body: JSON.stringify(c) }),
  startRun: (caseId: string, autonomyMode: AutonomyMode) =>
    request<RunDetail>(`/cases/${encodeURIComponent(caseId)}/runs`, {
      method: 'POST',
      body: JSON.stringify({ autonomyMode }),
    }),
  getRun: (runId: string) => request<RunDetail>(`/runs/${encodeURIComponent(runId)}`),
  decide: (runId: string, body: DecisionRequest) =>
    request<RunDetail>(`/runs/${encodeURIComponent(runId)}/decision`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
