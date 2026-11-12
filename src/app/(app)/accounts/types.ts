export type CalendarRow = { id: string; name: string; included: boolean };

export type AccountRow = {
  id: string;
  kind: string;
  label: string;
  host: string | null;
  status: string;
  last_sync_at: string | null;
  last_error: string | null;
  plannerHost: boolean;
  calendars: CalendarRow[];
};

export type PeriodRow = { id: string; kind: string; title: string; start: string; end: string };

export type AccountsData = { accounts: AccountRow[]; academicPeriods: PeriodRow[] };
