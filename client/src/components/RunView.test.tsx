import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import { meta, runDetail, sanctionsRun } from '../test/fixtures';
import { RunView } from './RunView';

// Keep the real ApiError class; replace only the network call.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { ...actual.api, decide: vi.fn() } };
});
const decide = vi.mocked(api.decide);

const JUSTIFICATION = 'False positive: DOB and nationality differ from the list entry.';

function renderRun(detail = runDetail(), caseClosed = false) {
  const onDecided = vi.fn();
  render(<RunView detail={detail} meta={meta} caseClosed={caseClosed} onDecided={onDecided} />);
  return { onDecided, user: userEvent.setup() };
}

describe('Human decision panel', () => {
  beforeEach(() => {
    // mockClear + an explicit default (not mockReset): each test starts with no recorded calls
    // and a resolving API, and overrides the behaviour it needs.
    decide.mockClear();
    decide.mockImplementation(async () => runDetail());
  });

  describe('sanctions hard-stop', () => {
    it('warns the reviewer and keeps Approve disabled until a long-enough justification is entered', async () => {
      const { user } = renderRun(sanctionsRun());

      expect(screen.getByRole('alert')).toHaveTextContent(/sanctions hard-stop/i);
      const approve = screen.getByRole('button', { name: /approve \(sanctions override\)/i });
      expect(approve).toBeDisabled();

      const justification = screen.getByLabelText(/justification \(required to approve, min 20 characters\)/i);
      await user.type(justification, 'looks fine');
      expect(approve).toBeDisabled();
      expect(screen.getByText('10/20 characters')).toBeInTheDocument();

      await user.clear(justification);
      await user.type(justification, JUSTIFICATION);
      expect(approve).toBeEnabled();
    });

    it('sends the reviewer and trimmed justification with the approval', async () => {
      const decided = sanctionsRun();
      decide.mockResolvedValue(decided);
      const { user, onDecided } = renderRun(sanctionsRun());

      await user.type(screen.getByLabelText(/reviewer/i), '  Compliance Analyst ');
      await user.type(screen.getByLabelText(/justification/i), `  ${JUSTIFICATION}  `);
      await user.click(screen.getByRole('button', { name: /approve \(sanctions override\)/i }));

      expect(decide).toHaveBeenCalledWith('run-1', {
        decision: 'APPROVE',
        reviewer: 'Compliance Analyst',
        comment: JUSTIFICATION,
      });
      expect(onDecided).toHaveBeenCalledWith(decided);
    });

    it('still allows rejection without any justification', async () => {
      decide.mockResolvedValue(sanctionsRun());
      const { user } = renderRun(sanctionsRun());

      await user.type(screen.getByLabelText(/reviewer/i), 'Compliance Analyst');
      const reject = screen.getByRole('button', { name: /reject onboarding/i });
      expect(reject).toBeEnabled();
      await user.click(reject);

      expect(decide).toHaveBeenCalledWith('run-1', { decision: 'REJECT', reviewer: 'Compliance Analyst', comment: undefined });
    });

    it('shows the server message if the server refuses the decision', async () => {
      decide.mockImplementation(async () => {
        throw new ApiError('Server refused: justification rejected by policy', 400);
      });
      const { user } = renderRun(sanctionsRun());

      await user.type(screen.getByLabelText(/reviewer/i), 'Compliance Analyst');
      await user.type(screen.getByLabelText(/justification/i), JUSTIFICATION);
      await user.click(screen.getByRole('button', { name: /approve \(sanctions override\)/i }));

      expect(await screen.findByText('Server refused: justification rejected by policy')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /approve \(sanctions override\)/i })).toBeEnabled(); // can retry
    });
  });

  it('lets a normal case be approved without a comment', async () => {
    const { user } = renderRun();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^comment/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^approve onboarding$/i })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: /^approve onboarding$/i }));
    expect(screen.getByText(/enter your name as the reviewer/i)).toBeInTheDocument();
    expect(decide).not.toHaveBeenCalled();
  });

  it('hides the decision panel on an older run once the case is already decided', () => {
    renderRun(runDetail(), true);
    expect(screen.getByText(/no decision needed/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
  });

  it('labels an executed sanctions approval as an override with its justification', () => {
    const detail = sanctionsRun();
    detail.run.state = 'COMPLETED';
    detail.decision = {
      id: 1,
      runId: 'run-1',
      decision: 'APPROVE',
      decidedBy: 'human:Compliance Analyst',
      decisionChannel: 'HUMAN',
      comment: JUSTIFICATION,
      createdAt: '2026-12-07T10:05:00.000Z',
    };
    renderRun(detail);

    expect(screen.getByText('Sanctions override')).toBeInTheDocument();
    expect(screen.getByText('Overrode AI recommendation')).toBeInTheDocument();
    expect(screen.getByText(/decided by human/i)).toBeInTheDocument();
    expect(screen.getByText(`“${JUSTIFICATION}”`)).toBeInTheDocument();
  });
});
