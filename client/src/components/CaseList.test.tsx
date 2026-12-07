import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { cases } from '../test/fixtures';
import { CaseList } from './CaseList';
import { DEFAULT_DATE_FILTER, type DateFilterValue } from './DateFilter';

function Harness({ onDateChange = vi.fn() }: { onDateChange?: (v: DateFilterValue) => void }) {
  const [dateFilter, setDateFilter] = useState(DEFAULT_DATE_FILTER);
  return (
    <CaseList
      cases={cases}
      selectedId={null}
      creating={false}
      loading={false}
      onSelect={vi.fn()}
      onNew={vi.fn()}
      dateFilter={dateFilter}
      onDateFilterChange={(v) => {
        setDateFilter(v);
        onDateChange(v);
      }}
    />
  );
}

const visibleCaseIds = () =>
  within(screen.getByRole('navigation'))
    .getAllByRole('listitem')
    .map((li) => li.querySelector('code')?.textContent)
    .filter(Boolean);

describe('Case list', () => {
  it('shows who executed each outcome', () => {
    render(<Harness />);
    expect(screen.getByText('APPROVED · ⚙ Auto')).toBeInTheDocument();
    expect(screen.getByText('APPROVED · 👤 Human')).toBeInTheDocument();
    expect(screen.getByText('REJECTED · 👤 Human')).toBeInTheDocument();
    expect(screen.getByText(/showing 5 of 5 cases/i)).toBeInTheDocument();
  });

  it('filters by outcome and execution channel', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const outcome = screen.getByRole('group', { name: /filter by outcome/i });

    await user.click(within(outcome).getByRole('button', { name: /approved · auto/i }));
    expect(visibleCaseIds()).toEqual(['AUTO-APPROVED']);

    await user.click(within(outcome).getByRole('button', { name: /approved · human/i }));
    expect(visibleCaseIds()).toEqual(['HUMAN-APPROVED']);

    await user.click(within(outcome).getByRole('button', { name: /awaiting human/i }));
    expect(visibleCaseIds()).toEqual(['WAITING']);
    expect(screen.getByText(/showing 1 of 5 cases/i)).toBeInTheDocument();
  });

  it('hides outcome chips that have no cases', () => {
    render(<Harness />);
    const outcome = screen.getByRole('group', { name: /filter by outcome/i });
    expect(within(outcome).queryByRole('button', { name: /rejected · auto/i })).not.toBeInTheDocument();
  });

  it('reports date preset changes and shows custom range inputs', async () => {
    const user = userEvent.setup();
    const onDateChange = vi.fn();
    render(<Harness onDateChange={onDateChange} />);
    const dates = screen.getByRole('group', { name: /filter by created date/i });

    await user.click(within(dates).getByRole('button', { name: /last 7 days/i }));
    expect(onDateChange).toHaveBeenLastCalledWith({ preset: 'LAST_7', fromDay: '', toDay: '' });
    expect(screen.queryByLabelText(/from/i)).not.toBeInTheDocument();

    await user.click(within(dates).getByRole('button', { name: /custom/i }));
    expect(screen.getByLabelText(/from/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/to/i)).toBeInTheDocument();
  });
});
