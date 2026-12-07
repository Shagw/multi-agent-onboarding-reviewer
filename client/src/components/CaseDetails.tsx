import type { OnboardingCase } from '../../../shared/contracts';
import { Badge, Card, KV, label } from './ui';

const yesNo = (v: boolean, badWhenTrue = true) => (
  <Badge tone={v === badWhenTrue ? 'bad' : 'good'}>{v ? 'Yes' : 'No'}</Badge>
);

export function CaseDetails({ c }: { c: OnboardingCase }) {
  return (
    <div className="grid-3">
      <Card title="Customer profile">
        <KV
          items={[
            ['Name', c.customer.fullName],
            ['Type', label(c.customer.customerType)],
            ['Date of birth', c.customer.dateOfBirth],
            ['Nationality', c.customer.nationality],
            ['Email', c.customer.email],
            ['Phone', c.customer.phone],
          ]}
        />
      </Card>
      <Card title="Identity document">
        <KV
          items={[
            ['Type', label(c.identity.documentType)],
            ['Number', <code key="n">{c.identity.documentNumber}</code>],
            ['Name on ID', c.identity.fullNameOnDocument],
            ['DOB on ID', c.identity.dateOfBirthOnDocument],
            ['Issued by', c.identity.issuingCountry],
            ['Expires', c.identity.expiryDate],
          ]}
        />
      </Card>
      <Card title="Address">
        <KV
          items={[
            ['Line 1', c.address.line1],
            ['City', c.address.city],
            ['Postcode', c.address.postcode],
            ['Country', c.address.country],
            ['Years at address', c.address.yearsAtAddress],
          ]}
        />
      </Card>
      <Card title="Employment / company">
        <KV
          items={[
            ['Status', label(c.employment.status)],
            ['Employer / company', c.employment.employerOrCompany],
            ['Occupation', c.employment.occupation],
            ['Annual income', c.employment.annualIncome.toLocaleString()],
            ['Source of funds', c.employment.sourceOfFunds],
            ['Company reg. no.', c.employment.companyRegistrationNumber],
          ]}
        />
      </Card>
      <Card title="Risk indicators">
        <KV
          items={[
            ['PEP match', yesNo(c.riskIndicators.pepMatch)],
            ['Sanctions match', yesNo(c.riskIndicators.sanctionsMatch)],
            ['Adverse media', yesNo(c.riskIndicators.adverseMedia)],
            ['High-risk country', yesNo(c.riskIndicators.highRiskCountry)],
            ['Expected monthly volume', c.riskIndicators.expectedMonthlyVolume.toLocaleString()],
          ]}
        />
        {c.simulateFailure && (
          <p className="note warn">
            Demo fault injection: <strong>{label(c.simulateFailure.agent)}</strong> will{' '}
            {c.simulateFailure.mode === 'THROW' ? 'crash' : c.simulateFailure.mode === 'TIMEOUT' ? 'time out' : 'return invalid output'}{' '}
            on its first {c.simulateFailure.failAttempts >= 3 ? 'every' : c.simulateFailure.failAttempts} attempt(s).
          </p>
        )}
      </Card>
      <Card title={`Supporting documents (${c.documents.length})`}>
        {c.documents.length === 0 ? (
          <p className="muted">No documents provided.</p>
        ) : (
          <ul className="doc-list">
            {c.documents.map((d) => (
              <li key={d.fileName + d.type}>
                <div>
                  <Badge tone="info">{label(d.type)}</Badge> <span className="muted">{d.fileName}</span>
                </div>
                <div className="small">
                  Issued {d.issuedDate} · Name: {d.nameOnDocument}
                  {d.addressOnDocument && <> · {d.addressOnDocument}</>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
