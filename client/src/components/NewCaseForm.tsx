import { useState, type ChangeEvent } from 'react';
import type { NewOnboardingCase, OnboardingCase } from '../../../shared/contracts';
import { api, ApiError } from '../api';
import { Card } from './ui';

const day = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString().slice(0, 10);

/** Synthetic template – fictitious person, valid against the server contract. */
function template(): NewOnboardingCase {
  const name = 'Jordan Fakeperson';
  const dob = iso(-31 * 365);
  return {
    customer: { fullName: name, dateOfBirth: dob, nationality: 'GB', email: 'jordan@example.test', phone: '+44 7700 900789', customerType: 'INDIVIDUAL' },
    identity: { documentType: 'DRIVING_LICENCE', documentNumber: 'FAKE000123', fullNameOnDocument: name, dateOfBirthOnDocument: dob, issuingCountry: 'GB', expiryDate: iso(4 * 365) },
    address: { line1: '99 Synthetic Lane', city: 'Mocktown', postcode: 'MK1 9SL', country: 'GB', yearsAtAddress: 3 },
    employment: { status: 'EMPLOYED', employerOrCompany: 'Placeholder Industries', occupation: 'Designer', annualIncome: 48000, sourceOfFunds: 'Salary' },
    documents: [
      { type: 'PROOF_OF_ID', fileName: 'licence.pdf', issuedDate: iso(-500), nameOnDocument: name },
      { type: 'PROOF_OF_ADDRESS', fileName: 'utility-bill.pdf', issuedDate: iso(-25), nameOnDocument: name, addressOnDocument: '99 Synthetic Lane, Mocktown, MK1 9SL' },
      { type: 'PROOF_OF_INCOME', fileName: 'payslip.pdf', issuedDate: iso(-10), nameOnDocument: name },
    ],
    riskIndicators: { pepMatch: false, sanctionsMatch: false, adverseMedia: false, highRiskCountry: false, expectedMonthlyVolume: 2000 },
  };
}

export function NewCaseForm({ onCreated, onCancel }: { onCreated: (c: OnboardingCase) => void; onCancel: () => void }) {
  const [text, setText] = useState(() => JSON.stringify(template(), null, 2));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    try {
      setText(JSON.stringify(JSON.parse(content), null, 2));
      setErrors([]);
    } catch {
      setErrors([`${file.name} is not valid JSON.`]);
    }
    e.target.value = '';
  };

  const submit = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      setErrors([`Invalid JSON: ${(e as Error).message}`]);
      return;
    }
    setBusy(true);
    setErrors([]);
    try {
      // The server validates against the contract and returns field-level issues.
      onCreated(await api.createCase(parsed as NewOnboardingCase));
    } catch (e) {
      setErrors(e instanceof ApiError ? [e.message, ...e.issues] : ['Failed to create case']);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div>
        <h2>New synthetic onboarding case</h2>
        <p className="muted">
          Edit the template or upload a JSON file. Use fictitious data only – never real customer information.
        </p>
      </div>
      <Card
        title="Case JSON"
        actions={
          <span className="row gap-s">
            <label className="btn btn-small">
              Upload JSON
              <input type="file" accept="application/json,.json" onChange={onFile} hidden />
            </label>
            <button className="btn btn-small" onClick={() => setText(JSON.stringify(template(), null, 2))}>
              Reset template
            </button>
          </span>
        }
      >
        <textarea className="code-input" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={28} aria-label="Case JSON" />
        {errors.length > 0 && (
          <ul className="error-list">
            {errors.map((er, i) => (
              <li key={i}>{er}</li>
            ))}
          </ul>
        )}
        <div className="btn-row">
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? 'Creating…' : 'Create case'}
          </button>
          <button className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </div>
      </Card>
    </div>
  );
}
