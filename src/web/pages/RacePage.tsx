import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Bird,
  Check,
  CheckCircle2,
  Clock3,
  Download,
  Flag,
  Info,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { ArrivalStatus, RaceDetail, RaceSummary } from '../../shared/contracts';
import { request, useRace, useReview } from '../api';
import { useI18n, type TranslationKey } from '../i18n';
import { raceApiHref, readRaceId, reviewHref } from '../routes';
import {
  DataPair,
  EmptyState,
  ErrorState,
  InlineError,
  LoadingState,
  Modal,
  Notice,
  PageHeading,
  Progress,
  RefreshNotice,
  StatusBadge,
  useNotify,
} from '../ui';

const dateWithSeconds: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
};
const tabs = ['standings', 'entries', 'audit'] as const;
type Tab = (typeof tabs)[number];
const tabKeys: Record<Tab, TranslationKey> = {
  standings: 'standings',
  entries: 'allEntries',
  audit: 'arrivalAudit',
};

function ExplainedTimestamp({ value }: { value: string }) {
  const { t, date } = useI18n();
  return (
    <span className="timestamp-detail">
      <time dateTime={value}>{date(value, dateWithSeconds)}</time>
      <span className="timestamp-exact">
        <span>{t('exactUtcTimestamp')}</span>
        <time className="mono" dateTime={value}>
          {value}
        </time>
      </span>
    </span>
  );
}

function ResultExplanation({
  ring,
  data,
  onClose,
}: {
  ring: string;
  data: RaceDetail;
  onClose: () => void;
}) {
  const { t, number, duration, offset } = useI18n();
  const result = data.results.find((item) => item.ring === ring);
  const related = data.arrivals.filter((arrival) => arrival.entry_ring === ring);
  return (
    <Modal
      wide
      title={t('resultExplanation')}
      description={t('resultExplanationDescription')}
      onClose={onClose}
    >
      {result ? (
        <div className="explanation-stack">
          <div className="result-feature">
            <div>
              <span className="eyebrow">{t('registeredRing')}</span>
              <h3 className="mono">{result.ring}</h3>
            </div>
            <div className="result-feature-speed">
              <ShieldCheck size={20} strokeWidth={1.5} aria-hidden="true" />
              <strong>{number(result.speed_m_per_min, 2)}</strong>
              <span>{t('speedUnit')}</span>
            </div>
          </div>
          <dl className="data-grid">
            <DataPair label={t('detectedRing')} mono>
              {result.observed_ring}
            </DataPair>
            <DataPair label={t('eventReference')} mono>
              {result.timer_id} / #{result.seq}
            </DataPair>
            <DataPair label={t('release')}>
              <ExplainedTimestamp value={data.race.release_at} />
            </DataPair>
            <DataPair label={t('rawClock')}>
              <ExplainedTimestamp value={result.clock} />
            </DataPair>
            <DataPair label={t('correction')}>{offset(result.offset_ms)}</DataPair>
            <DataPair label={t('correctedTime')}>
              <ExplainedTimestamp value={result.arrival_at} />
            </DataPair>
            <DataPair label={t('distance')}>
              {number(result.distance_m, 2)} {t('meters')}
            </DataPair>
            <DataPair label={t('flightTime')}>{duration(result.duration_ms)}</DataPair>
          </dl>
          <div className="calculation-card">
            <p className="eyebrow">{t('calculation')}</p>
            <h4>{t('distanceDividedTime')}</h4>
            <div className="calculation-formula">
              <span>
                {String(result.distance_m)} <small>{t('meters')}</small>
              </span>
              <span>÷</span>
              <span>
                ({String(result.duration_ms)} <small>{t('millisecondShort')}</small> ÷ 60 000)
              </span>
              <span>=</span>
              <strong>
                {number(result.speed_m_per_min, 2)} <small>{t('speedUnit')}</small>
              </strong>
            </div>
          </div>
          <Notice>{t('clockCorrectionHint')}</Notice>
          <p className="body-note">{t('explanationNote')}</p>
          <p className="timezone-note">
            {t('localTimes', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}
          </p>
          {related.length > 0 && (
            <section>
              <h3 className="subsection-title">
                {t('relatedArrivals')} <span className="count-pill">{related.length}</span>
              </h3>
              <div className="related-arrivals">
                {related.map((arrival) => (
                  <div key={arrival.timer_id + ':' + arrival.seq}>
                    <div>
                      <span className="mono">
                        {arrival.timer_id} · #{arrival.seq}
                      </span>
                      <small>
                        {arrival.corrected_at ? (
                          <ExplainedTimestamp value={arrival.corrected_at} />
                        ) : (
                          t('timeUnresolved')
                        )}
                      </small>
                    </div>
                    <StatusBadge status={arrival.status} />
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <Notice tone="warning">{t('resultRevised')}</Notice>
      )}
    </Modal>
  );
}

function RenameRaceModal({
  target,
  onClose,
}: {
  target: Pick<RaceSummary, 'race_id' | 'name'>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(target.name);
  const client = useQueryClient();
  const notify = useNotify();
  const mutation = useMutation({
    mutationFn: () =>
      request(raceApiHref(target.race_id), {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim() }),
      }),
    onSuccess: () => {
      void client.invalidateQueries();
      notify(t('raceRenamed'));
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) mutation.mutate();
  };
  return (
    <Modal
      title={t('renameRace')}
      description={t('raceEditTarget', { name: target.name, race: target.race_id })}
      busy={mutation.isPending}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <form onSubmit={submit} className="form-stack">
        <label className="field">
          <span>{t('raceName')}</span>
          <input
            autoFocus
            required
            maxLength={120}
            disabled={mutation.isPending}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {mutation.error && <InlineError error={mutation.error} />}
        <div className="form-footer">
          <button
            type="button"
            className="button button-secondary"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            {t('cancel')}
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={mutation.isPending || !name.trim()}
          >
            {t(mutation.isPending ? 'saving' : 'save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CloseRaceModal({
  target,
  onClose,
  onConfirm,
  pending,
  error,
}: {
  target: RaceDetail;
  onClose: () => void;
  onConfirm: (raceId: string) => void;
  pending: boolean;
  error: Error | null;
}) {
  const { t } = useI18n();
  const query = useRace(target.race.race_id);
  const review = useReview();
  const data = query.data ?? target;
  const raceIssues =
    review.data?.issues.filter(
      (issue) =>
        issue.scope === 'active' &&
        issue.races.some((race) => race.race_id === target.race.race_id),
    ) ?? [];
  return (
    <Modal
      title={t('closeRaceTitle')}
      busy={pending}
      description={t('closeRaceDescription')}
      onClose={onClose}
    >
      <p className="body-note">
        {t('raceEditTarget', { name: data.summary.name, race: target.race.race_id })}
      </p>
      <RefreshNotice show={query.isError || review.isError} />
      <Notice tone={data.unresolved_count > 0 || raceIssues.length > 0 ? 'warning' : 'info'}>
        {t('reviewCloseCounts', {
          arrived: data.results.length,
          unresolved: data.unresolved_count,
          pending: data.entries.filter((entry) => entry.status === 'pending').length,
        })}
        {raceIssues.length > 0 && (
          <p>
            {t('reviewIssueCount', { count: raceIssues.length })}{' '}
            <Link className="text-link" to={reviewHref({ race_id: target.race.race_id })}>
              {t('reviewRace')}
            </Link>
          </p>
        )}
      </Notice>
      {error && <InlineError error={error} />}
      <div className="form-footer">
        <button className="button button-secondary" disabled={pending} onClick={onClose}>
          {t('cancel')}
        </button>
        <button
          className="button button-primary"
          disabled={pending}
          onClick={() => onConfirm(target.race.race_id)}
        >
          <CheckCircle2 size={16} aria-hidden="true" />
          {t(pending ? 'saving' : 'closeRace')}
        </button>
      </div>
    </Modal>
  );
}

function Standings({ data, onExplain }: { data: RaceDetail; onExplain: (ring: string) => void }) {
  const { t, number, date, duration } = useI18n();
  if (!data.results.length)
    return <EmptyState title={t('noResults')} description={t('noResultsText')} icon={Bird} />;
  return (
    <div className="table-scroll">
      <table className="data-table standings-table">
        <thead>
          <tr>
            <th>{t('rank')}</th>
            <th>{t('ring')}</th>
            <th>{t('loft')}</th>
            <th>{t('arrival')}</th>
            <th>{t('flightTime')}</th>
            <th className="align-right">{t('speed')}</th>
            <th>
              <span className="sr-only">{t('resultExplanation')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {data.results.map((result) => (
            <tr key={result.ring} className={result.rank === 1 ? 'winning-row' : undefined}>
              <td>
                <span className={'rank-mark rank-' + Math.min(result.rank, 4)}>
                  {result.rank === 1 ? (
                    <span className="rank-laurel" aria-hidden="true">
                      ❧
                    </span>
                  ) : null}
                  {result.rank}
                </span>
              </td>
              <td>
                <button
                  className="table-text-button mono"
                  aria-label={t('explainResult', { ring: result.ring })}
                  onClick={() => onExplain(result.ring)}
                >
                  {result.ring}
                </button>
                {result.observed_ring !== result.ring && (
                  <small className="cell-secondary mono">{result.observed_ring}</small>
                )}
              </td>
              <td>{data.entries.find((entry) => entry.ring === result.ring)?.loft_id ?? '—'}</td>
              <td>
                <time dateTime={result.arrival_at}>
                  {date(result.arrival_at, {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </time>
                <small className="cell-secondary">
                  {date(result.arrival_at, { day: 'numeric', month: 'short' })}
                </small>
              </td>
              <td className="nowrap">{duration(result.duration_ms)}</td>
              <td className="align-right speed-cell">
                <strong>{number(result.speed_m_per_min, 2)}</strong>
                <small>{t('speedUnit')}</small>
              </td>
              <td>
                <button
                  className="icon-button"
                  aria-label={t('explainResult', { ring: result.ring })}
                  onClick={() => onExplain(result.ring)}
                >
                  <Info size={18} strokeWidth={1.6} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Entries({ data, onExplain }: { data: RaceDetail; onExplain: (ring: string) => void }) {
  const { t, number } = useI18n();
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>{t('registeredRing')}</th>
            <th>{t('loft')}</th>
            <th>{t('distance')}</th>
            <th>{t('linkedRings')}</th>
            <th>{t('status')}</th>
          </tr>
        </thead>
        <tbody>
          {data.entries.map((entry) => (
            <tr key={entry.ring}>
              <td>
                {entry.result ? (
                  <button
                    className="table-text-button mono"
                    onClick={() => onExplain(entry.ring)}
                    aria-label={t('explainResult', { ring: entry.ring })}
                  >
                    {entry.ring}
                  </button>
                ) : (
                  <strong className="mono">{entry.ring}</strong>
                )}
              </td>
              <td>{entry.loft_id}</td>
              <td className="nowrap">
                {number((data.race.distances_m[entry.loft_id] ?? 0) / 1000, 2)} {t('kilometers')}
              </td>
              <td>
                <div className="alias-tags">
                  {entry.aliases
                    .filter((ring) => ring !== entry.ring)
                    .map((ring) => (
                      <span className="alias-tag mono" key={ring}>
                        {ring}
                      </span>
                    ))}
                  {entry.aliases.every((ring) => ring === entry.ring) && (
                    <span className="muted">—</span>
                  )}
                </div>
              </td>
              <td>
                <StatusBadge status={entry.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ArrivalAudit({
  data,
  focus,
  onShowAll,
}: {
  data: RaceDetail;
  focus: { timer_id: string; seq: number } | null;
  onShowAll: () => void;
}) {
  const { t, date } = useI18n();
  const [filter, setFilter] = useState<ArrivalStatus | 'all'>('all');
  const statuses = [...new Set(data.arrivals.map((arrival) => arrival.status))];
  const arrivals = data.arrivals.filter(
    (arrival) =>
      (filter === 'all' || arrival.status === filter) &&
      (!focus || (arrival.timer_id === focus.timer_id && arrival.seq === focus.seq)),
  );
  if (!data.arrivals.length)
    return <EmptyState title={t('noArrivals')} description={t('noArrivalsText')} icon={Timer} />;
  return (
    <>
      {focus && (
        <div className="audit-focus">
          <Notice>
            {t('reviewAuditFocus', { seq: focus.seq, timer: focus.timer_id })}{' '}
            <button className="text-link" type="button" onClick={onShowAll}>
              {t('reviewShowAllArrivals')}
            </button>
          </Notice>
        </div>
      )}
      <div className="audit-filter">
        <label className="inline-field">
          <span>{t('reason')}</span>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as ArrivalStatus | 'all')}
          >
            <option value="all">{t('all')}</option>
            {statuses.map((status) => (
              <option value={status} key={status}>
                {t(('status_' + status) as TranslationKey)}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">
          {arrivals.length} / {data.arrivals.length}
        </span>
      </div>
      {arrivals.length ? (
        <div className="table-scroll">
          <table className="data-table audit-table">
            <thead>
              <tr>
                <th>{t('detectedRing')}</th>
                <th>{t('eventReference')}</th>
                <th>{t('rawAndCorrected')}</th>
                <th>{t('reason')}</th>
              </tr>
            </thead>
            <tbody>
              {arrivals.map((arrival) => (
                <tr key={arrival.timer_id + ':' + arrival.seq}>
                  <td>
                    <strong className="mono">{arrival.ring}</strong>
                    {arrival.entry_ring && arrival.entry_ring !== arrival.ring && (
                      <small className="cell-secondary">
                        {t('registeredAs', { ring: arrival.entry_ring })}
                      </small>
                    )}
                  </td>
                  <td>
                    <span className="mono">{arrival.timer_id}</span>
                    <small className="cell-secondary">#{arrival.seq}</small>
                  </td>
                  <td className="audit-times">
                    <time dateTime={arrival.clock}>{date(arrival.clock, dateWithSeconds)}</time>
                    <small>
                      <ArrowRight size={12} aria-hidden="true" />
                      {arrival.corrected_at
                        ? date(arrival.corrected_at, dateWithSeconds)
                        : t('timeUnresolved')}
                    </small>
                  </td>
                  <td>
                    <StatusBadge status={arrival.status} />
                    <small className="decision-description">
                      {t(('decision_' + arrival.status) as TranslationKey)}
                    </small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState compact title={t('noMatches')} description={t('noMatchesText')} />
      )}
    </>
  );
}

export function RacePage() {
  const location = useLocation();
  const raceId = readRaceId(location.pathname, location.search) ?? '';
  const { t, number, date } = useI18n();
  const query = useRace(raceId);
  const review = useReview();
  const client = useQueryClient();
  const notify = useNotify();
  const [parameters, setParameters] = useSearchParams();
  const requestedTab = parameters.get('tab');
  const tab: Tab =
    requestedTab === 'entries' || requestedTab === 'audit' ? requestedTab : 'standings';
  const selectedSequence = Number(parameters.get('seq'));
  const selectedTimer = parameters.get('timer_id');
  const focusedArrival =
    selectedTimer &&
    parameters.has('seq') &&
    Number.isSafeInteger(selectedSequence) &&
    selectedSequence >= 0
      ? { timer_id: selectedTimer, seq: selectedSequence }
      : null;
  const setTab = (next: Tab) => {
    setParameters(
      (current) => {
        const updated = new URLSearchParams(current);
        updated.set('tab', next);
        updated.delete('timer_id');
        updated.delete('seq');
        return updated;
      },
      { replace: true },
    );
  };
  const [selectedRing, setSelectedRing] = useState<string | null>(null);
  const [closingRace, setClosingRace] = useState<RaceDetail | null>(null);
  const [renameTarget, setRenameTarget] = useState<Pick<RaceSummary, 'race_id' | 'name'> | null>(
    null,
  );
  const mutation = useMutation({
    mutationFn: ({ raceId: targetId, closed }: { raceId: string; closed: boolean }) =>
      request(raceApiHref(targetId), {
        method: 'PATCH',
        body: JSON.stringify({ closed }),
      }),
    onSuccess: (_, { closed }) => {
      void client.invalidateQueries();
      setClosingRace(null);
      notify(t(closed ? 'raceClosed' : 'raceReopened'));
    },
  });
  const data = query.data;
  const raceIssues =
    review.data?.issues.filter(
      (issue) => issue.scope === 'active' && issue.races.some((race) => race.race_id === raceId),
    ) ?? [];
  const navigateTabs = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = tabs.indexOf(tab);
    const nextIndex =
      event.key === 'ArrowRight'
        ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (index + tabs.length - 1) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : null;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    if (next) setTab(next);
    (
      event.currentTarget.parentElement?.children[nextIndex] as HTMLButtonElement | undefined
    )?.focus();
  };
  return (
    <div className="page-stack">
      <Link to="/" className="back-link">
        <ArrowLeft size={16} aria-hidden="true" />
        {t('backSeason')}
      </Link>
      {!raceId ? (
        <EmptyState title={t('notFoundTitle')} description={t('notFoundDescription')} />
      ) : !data ? (
        query.isError ? (
          <ErrorState
            error={query.error}
            retry={() => {
              void query.refetch();
            }}
          />
        ) : (
          <LoadingState />
        )
      ) : (
        <>
          <PageHeading
            eyebrow={data.race.race_id}
            title={data.summary.name}
            description={date(data.race.release_at, dateWithSeconds)}
            actions={
              <>
                <button
                  className="icon-button button-outline"
                  aria-label={t('renameRace')}
                  onClick={() => setRenameTarget({ race_id: raceId, name: data.summary.name })}
                >
                  <Pencil size={17} />
                </button>
                <a
                  className="button button-secondary"
                  href={raceApiHref(raceId, '/export.csv')}
                  download
                >
                  <Download size={16} aria-hidden="true" />
                  {t('exportCsv')}
                </a>
                <button
                  className="button button-primary"
                  disabled={mutation.isPending}
                  onClick={() =>
                    data.summary.closed_at
                      ? mutation.mutate({ raceId, closed: false })
                      : setClosingRace(data)
                  }
                >
                  {data.summary.closed_at ? (
                    <RotateCcw size={16} aria-hidden="true" />
                  ) : (
                    <Check size={16} aria-hidden="true" />
                  )}
                  {t(data.summary.closed_at ? 'reopenRace' : 'closeRace')}
                </button>
              </>
            }
          />
          <RefreshNotice show={query.isError} />
          {mutation.error && !closingRace && <InlineError error={mutation.error} />}
          <section className="race-overview panel">
            <div className="race-status-block">
              <span className="soft-icon">
                <Flag size={23} strokeWidth={1.5} aria-hidden="true" />
              </span>
              <div>
                <span className="small-label">{t('status')}</span>
                <StatusBadge status={data.summary.state} />
              </div>
            </div>
            <div className="race-summary-stat">
              <span>{t('returned')}</span>
              <strong>
                {data.results.length}
                <small> / {data.entries.length}</small>
              </strong>
              <Progress
                value={data.results.length}
                max={data.entries.length}
                label={t('raceProgressLabel')}
              />
            </div>
            <div className="race-summary-stat">
              <span>{t('lofts')}</span>
              <strong>{number(data.summary.lofts)}</strong>
            </div>
            <div className="race-summary-stat">
              <span>{t('distance')}</span>
              <strong>
                {number(data.summary.min_distance_m / 1000, 1)}
                {data.summary.min_distance_m !== data.summary.max_distance_m && (
                  <span>–{number(data.summary.max_distance_m / 1000, 1)}</span>
                )}
                <small> {t('kilometers')}</small>
              </strong>
            </div>
          </section>
          {(data.unresolved_count > 0 || raceIssues.length > 0) && (
            <Notice tone="warning">
              {data.unresolved_count > 0
                ? t(data.summary.closed_at ? 'reviewClosedUnresolved' : 'unresolvedNotice', {
                    count: data.unresolved_count,
                  })
                : t('reviewIssueCount', { count: raceIssues.length })}{' '}
              <Link className="text-link" to={reviewHref({ race_id: raceId })}>
                {t('reviewRace')}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </Notice>
          )}
          <section className="panel result-panel">
            <div className="tab-bar" role="tablist" aria-label={t('raceDetails')}>
              {tabs.map((value) => (
                <button
                  key={value}
                  role="tab"
                  id={'tab-' + value}
                  aria-controls={'panel-' + value}
                  aria-selected={tab === value}
                  tabIndex={tab === value ? 0 : -1}
                  className={tab === value ? 'is-active' : undefined}
                  onClick={() => setTab(value)}
                  onKeyDown={navigateTabs}
                >
                  {t(tabKeys[value])}
                  <span>
                    {value === 'standings'
                      ? data.results.length
                      : value === 'entries'
                        ? data.entries.length
                        : data.arrivals.length}
                  </span>
                </button>
              ))}
            </div>
            <div id={'panel-' + tab} role="tabpanel" aria-labelledby={'tab-' + tab} tabIndex={0}>
              {tab === 'standings' ? (
                <Standings data={data} onExplain={setSelectedRing} />
              ) : tab === 'entries' ? (
                <Entries data={data} onExplain={setSelectedRing} />
              ) : (
                <ArrivalAudit
                  data={data}
                  focus={focusedArrival}
                  onShowAll={() => setTab('audit')}
                />
              )}
            </div>
            <div className="results-footer">
              <ShieldCheck size={15} aria-hidden="true" />
              <p>
                <strong>{t('reviewCurrentStandings')}. </strong>
                {t('reviewCurrentResultsNote')}
              </p>
            </div>
          </section>
          <p className="timezone-note">
            <Clock3 size={14} aria-hidden="true" />
            {t('localTimes', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}
          </p>
          {selectedRing && (
            <ResultExplanation
              ring={selectedRing}
              data={data}
              onClose={() => setSelectedRing(null)}
            />
          )}
        </>
      )}
      {renameTarget && (
        <RenameRaceModal target={renameTarget} onClose={() => setRenameTarget(null)} />
      )}
      {closingRace && (
        <CloseRaceModal
          target={closingRace}
          onClose={() => {
            if (!mutation.isPending) setClosingRace(null);
          }}
          onConfirm={(targetId) => mutation.mutate({ raceId: targetId, closed: true })}
          pending={mutation.isPending}
          error={mutation.error}
        />
      )}
    </div>
  );
}
