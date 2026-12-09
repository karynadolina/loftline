export type RaceEntry = { ring: string; loft_id: string };

export type RaceEvent = {
  type: 'race';
  race_id: string;
  release_at: string;
  entries: RaceEntry[];
  distances_m: Record<string, number>;
};

export type TimerBase = { timer_id: string; seq: number; clock: string };
export type ArrivalEvent = TimerBase & { type: 'arrival'; race_id: string; ring: string };
export type PowerOnEvent = TimerBase & { type: 'power_on' };
export type ClockCheckEvent = TimerBase & { type: 'clock_check'; true_time: string };
export type RingReplacedEvent = { type: 'ring_replaced'; old_ring: string; new_ring: string };
export type TimerEvent = ArrivalEvent | PowerOnEvent | ClockCheckEvent;
export type ProtocolEvent = RaceEvent | TimerEvent | RingReplacedEvent;
export type EventType = ProtocolEvent['type'];

export type StoredEvent = { id: string; received_at: string; event: ProtocolEvent };
export type PublicResult = { ring: string; speed_m_per_min: number };
export type ArrivalStatus =
  | 'counted'
  | 'repeat'
  | 'before_release'
  | 'unregistered'
  | 'awaiting_clock_check'
  | 'ambiguous_identity'
  | 'invalid_duration'
  | 'conflicting_clock_checks';

export type ArrivalDecision = {
  timer_id: string;
  seq: number;
  race_id: string;
  ring: string;
  clock: string;
  corrected_at: string | null;
  offset_ms: number | null;
  status: ArrivalStatus;
  entry_ring: string | null;
  loft_id: string | null;
  duration_ms: number | null;
};

export type ResultDetail = PublicResult & {
  rank: number;
  distance_m: number;
  duration_ms: number;
  arrival_at: string;
  timer_id: string;
  seq: number;
  observed_ring: string;
  clock: string;
  offset_ms: number;
};

export type EntryProjection = {
  ring: string;
  loft_id: string;
  aliases: string[];
  blocking_arrivals: Array<{ timer_id: string; seq: number }>;
  status:
    | 'arrived'
    | 'pending'
    | 'awaiting_clock_check'
    | 'ambiguous_identity'
    | 'conflicting_clock_checks';
  result: ResultDetail | null;
};

export type RaceProjection = {
  race: RaceEvent;
  results: ResultDetail[];
  entries: EntryProjection[];
  arrivals: ArrivalDecision[];
  unresolved_count: number;
};

export type TimerSegment = {
  start_seq: number | null;
  end_seq: number | null;
  offset_ms: number | null;
  check_count: number;
  status: 'synchronized' | 'awaiting_check' | 'conflicting_checks';
};

export type TimerProjection = {
  timer_id: string;
  event_count: number;
  arrival_count: number;
  power_ons: number;
  seq_first: number;
  seq_last: number;
  last_clock: string;
  status: 'synchronized' | 'awaiting_check' | 'conflicting_checks';
  segments: TimerSegment[];
};

export type BirdProjection = {
  id: string;
  ring: string;
  aliases: string[];
  races_entered: number;
  arrivals: number;
  wins: number;
  average_speed_m_per_min: number | null;
  best_speed_m_per_min: number | null;
};

export type Projection = {
  races: RaceProjection[];
  timers: TimerProjection[];
  birds: BirdProjection[];
};

export type RaceSettings = { race_id: string; name: string | null; closed_at: string | null };
export type RaceSummary = {
  race_id: string;
  name: string;
  release_at: string;
  closed_at: string | null;
  state: 'scheduled' | 'live' | 'finished' | 'closed';
  entries: number;
  arrived: number;
  unresolved: number;
  lofts: number;
  min_distance_m: number;
  max_distance_m: number;
  leader: PublicResult | null;
};

export type BirdSummary = BirdProjection & {
  completed_entries: number;
  completed_arrivals: number;
  unresolved_entries: number;
  return_rate: number | null;
};

export type SimulationScenario =
  'mixed' | 'clean' | 'power_cut' | 'late_delivery' | 'ring_change' | 'unresolved';
export type SimulationSettings = {
  paused: boolean;
  scenario: SimulationScenario;
  interval_ms: number;
  seed: number;
  updated_at: string;
  last_seen_at: string | null;
  current_race_id: string | null;
  sent_events: number;
};

export type Overview = {
  revision: string;
  stats: { races: number; birds: number; lofts: number; events: number; needs_review: number };
  races: RaceSummary[];
  birds: BirdSummary[];
  timers: TimerProjection[];
  recent_events: StoredEvent[];
  simulation: SimulationSettings;
  review: ReviewSummary;
};

export type ReviewIssueKind =
  | 'missing_clock_check'
  | 'conflicting_clock_checks'
  | 'unknown_ring'
  | 'ambiguous_identity'
  | 'duplicate_registration'
  | 'missing_race';

export type ReviewSummary = {
  issues: number;
  affected_entries: number;
  unknown_rings: number;
  observations: number;
  informational_issues: number;
  blocking_timers: number;
  missing_races: number;
};

export type ReviewIssue = {
  id: string;
  kind: ReviewIssueKind;
  scope: 'active' | 'informational';
  races: Array<{ race_id: string; name: string; closed_at: string | null; registered: boolean }>;
  entries: Array<{ race_id: string; ring: string; loft_id: string }>;
  rings: string[];
  timer_ids: string[];
  observations: ArrivalDecision[];
  observation_count: number;
  timer: {
    timer_id: string;
    start_seq: number | null;
    end_seq: number | null;
    checks: Array<{ seq: number; clock: string; true_time: string }>;
  } | null;
  actions: Array<
    | 'record_clock_check'
    | 'record_power_on'
    | 'record_ring_replacement'
    | 'register_race'
    | 'inspect_evidence'
  >;
};

export type ReviewQueue = {
  revision: string;
  summary: ReviewSummary;
  issues: ReviewIssue[];
};

export type ReviewActionProblem =
  | 'event_conflict'
  | 'ambiguous_identity'
  | 'duplicate_registration'
  | 'unknown_timer'
  | 'conflicting_clock_checks'
  | 'invalid_clock_order';

export type ReviewActionPreview = {
  revision: string;
  preview_token: string;
  event: RingReplacedEvent | ClockCheckEvent | PowerOnEvent;
  duplicate: boolean;
  can_apply: boolean;
  problems: ReviewActionProblem[];
  impact: {
    before: ReviewSummary;
    after: ReviewSummary;
    resolved_issues: number;
    new_issues: number;
    improved_entries: number;
    changed_results: number;
    affected_races: string[];
  };
};

export type RaceDetail = RaceProjection & { summary: RaceSummary };
export type EventPage = { items: StoredEvent[]; total: number; has_more: boolean };
export type ApiError = { error: string; message: string; details?: unknown };
