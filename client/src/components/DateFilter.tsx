export type DatePreset = 'ALL' | 'TODAY' | 'LAST_7' | 'LAST_30' | 'CUSTOM';

export interface DateFilterValue {
  preset: DatePreset;
  /** Custom range as local calendar days (YYYY-MM-DD), inclusive. */
  fromDay: string;
  toDay: string;
}

export const DEFAULT_DATE_FILTER: DateFilterValue = { preset: 'ALL', fromDay: '', toDay: '' };

const PRESETS: { key: DatePreset; text: string }[] = [
  { key: 'ALL', text: 'All time' },
  { key: 'TODAY', text: 'Today' },
  { key: 'LAST_7', text: 'Last 7 days' },
  { key: 'LAST_30', text: 'Last 30 days' },
  { key: 'CUSTOM', text: 'Custom' },
];

const startOfLocalDay = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const fromDayString = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};

/** Converts the UI selection (local days) into the API's UTC instant range: from inclusive, to exclusive. */
export function toApiRange(v: DateFilterValue): { from?: string; to?: string } {
  const today = startOfLocalDay(new Date());
  switch (v.preset) {
    case 'TODAY':
      return { from: today.toISOString(), to: addDays(today, 1).toISOString() };
    case 'LAST_7':
      return { from: addDays(today, -6).toISOString(), to: addDays(today, 1).toISOString() };
    case 'LAST_30':
      return { from: addDays(today, -29).toISOString(), to: addDays(today, 1).toISOString() };
    case 'CUSTOM':
      return {
        from: v.fromDay ? fromDayString(v.fromDay).toISOString() : undefined,
        to: v.toDay ? addDays(fromDayString(v.toDay), 1).toISOString() : undefined,
      };
    default:
      return {};
  }
}

export function DateFilter({ value, onChange }: { value: DateFilterValue; onChange: (v: DateFilterValue) => void }) {
  const invalid = value.preset === 'CUSTOM' && value.fromDay && value.toDay && value.fromDay > value.toDay;
  return (
    <div className="date-filter">
      <div className="filter-label">Created</div>
      <div className="filters" role="group" aria-label="Filter by created date">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            className={`chip ${value.preset === p.key ? 'active' : ''}`}
            aria-pressed={value.preset === p.key}
            onClick={() => onChange({ ...value, preset: p.key })}
          >
            {p.text}
          </button>
        ))}
      </div>
      {value.preset === 'CUSTOM' && (
        <div className="date-range">
          <label>
            From
            <input
              type="date"
              value={value.fromDay}
              max={value.toDay || undefined}
              onChange={(e) => onChange({ ...value, fromDay: e.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={value.toDay}
              min={value.fromDay || undefined}
              onChange={(e) => onChange({ ...value, toDay: e.target.value })}
            />
          </label>
          {(value.fromDay || value.toDay) && (
            <button className="link" onClick={() => onChange({ ...value, fromDay: '', toDay: '' })}>
              Clear
            </button>
          )}
        </div>
      )}
      {invalid && <p className="error small">“From” must be on or before “To”.</p>}
    </div>
  );
}
