import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bird,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileQuestion,
  Flag,
  Link2,
  ListChecks,
  Radio,
  RefreshCw,
  TimerReset,
  UsersRound,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { millisecondsFromNanoseconds, parseInstant } from '../../domain/time';
import type { ReviewIssue, ReviewIssueKind } from '../../shared/contracts';
import { useOverview, useReview } from '../api';
import { CreateRaceModal } from '../forms';
import { useI18n, type TranslationKey } from '../i18n';
import { ClockCheckModal, PowerOnModal, RingReplacementModal } from '../review-forms';
import { arrivalHref, eventJournalHref, raceHref, timerHref } from '../routes';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  PageHeading,
  RefreshNotice,
  SearchInput,
  StatCard,
  StatusBadge,
} from '../ui';

const issueKinds: ReviewIssueKind[] = [
  'missing_clock_check',
  'unknown_ring',
  'conflicting_clock_checks',
  'duplicate_registration',
  'ambiguous_identity',
  'missing_race',
];

const issueMeta: Record<
  ReviewIssueKind,
  {
    title: TranslationKey;
    description: TranslationKey;
    next: TranslationKey;
    icon: LucideIcon;
  }
> = {
  missing_clock_check: {
    title: 'reviewMissingClock',
    description: 'reviewMissingClockDescription',
    next: 'reviewMissingClockNext',
    icon: TimerReset,
  },
  conflicting_clock_checks: {
    title: 'reviewConflictingClock',
    description: 'reviewConflictingClockDescription',
    next: 'reviewConflictingClockNext',
    icon: AlertCircle,
  },
  unknown_ring: {
    title: 'reviewUnknownRing',
    description: 'reviewUnknownRingDescription',
    next: 'reviewUnknownRingNext',
    icon: Link2,
  },
  ambiguous_identity: {
    title: 'reviewAmbiguousIdentity',
    description: 'reviewAmbiguousIdentityDescription',
    next: 'reviewAmbiguousIdentityNext',
    icon: UsersRound,
  },
  duplicate_registration: {
    title: 'reviewDuplicateRegistration',
    description: 'reviewDuplicateRegistrationDescription',
    next: 'reviewDuplicateRegistrationNext',
    icon: UsersRound,
  },
  missing_race: {
    title: 'reviewAwaitingRace',
    description: 'reviewAwaitingRaceDescription',
    next: 'reviewAwaitingRaceNext',
    icon: FileQuestion,
  },
};

type ReviewAction =
  | { type: 'clock'; issue: ReviewIssue }
  | { type: 'restart'; issue: ReviewIssue }
  | { type: 'ring'; ring: string }
  | { type: 'race'; raceId: string };

function SourceEventLinks({ issue }: { issue: ReviewIssue }) {
  const { t } = useI18n();
  const rings = !issue.timer && issue.rings.length ? issue.rings : [undefined];
  return (
    <>
      {rings.map((ring) => (
        <Link
          key={ring ?? 'source'}
          className="text-link"
          to={eventJournalHref({
            timer_id: issue.timer?.timer_id,
            race_id: issue.races.length === 1 ? issue.races[0]?.race_id : undefined,
            ring,
            type: ring ? 'arrival' : undefined,
          })}
        >
          {rings.length > 1 && ring ? t('reviewRingEvents', { ring }) : t('reviewInspectJournal')}
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      ))}
    </>
  );
}

function IssueEvidence({ issue, expanded }: { issue: ReviewIssue; expanded: boolean }) {
  const { t, offset } = useI18n();
  return (
    <details className="review-evidence" open={expanded || undefined}>
      <summary>
        {t('reviewEvidence')}
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="review-evidence-content">
        {issue.entries.length > 0 && (
          <section>
            <h4 className="subsection-title">{t('reviewEntriesList')}</h4>
            <ul className="review-evidence-list">
              {issue.entries.map((entry) => (
                <li key={JSON.stringify([entry.race_id, entry.ring])}>
                  <div>
                    <strong className="mono">{entry.ring}</strong>
                    <small>
                      {t('loft')}: {entry.loft_id}
                    </small>
                  </div>
                  <Link className="text-link" to={raceHref(entry.race_id)}>
                    {issue.races.find((race) => race.race_id === entry.race_id)?.name ??
                      entry.race_id}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {issue.timer && issue.timer.checks.length > 0 && (
          <section>
            <h4 className="subsection-title">{t('reviewClockEvidence')}</h4>
            <ul className="review-evidence-list">
              {issue.timer.checks.map((check) => (
                <li key={check.seq}>
                  <div>
                    <strong className="mono">#{check.seq}</strong>
                    <small>
                      {t('rawClock')}:{' '}
                      <time className="mono" dateTime={check.clock}>
                        {check.clock}
                      </time>
                    </small>
                    <small>
                      {t('trueTime')}:{' '}
                      <time className="mono" dateTime={check.true_time}>
                        {check.true_time}
                      </time>
                    </small>
                  </div>
                  <span>
                    {offset(
                      millisecondsFromNanoseconds(
                        parseInstant(check.true_time) - parseInstant(check.clock),
                      ),
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {issue.observations.length > 0 && (
          <section>
            <h4 className="subsection-title">{t('reviewObservationList')}</h4>
            <ul className="review-evidence-list">
              {issue.observations.map((arrival) => {
                const registered = issue.races.some(
                  (race) => race.race_id === arrival.race_id && race.registered,
                );
                return (
                  <li key={JSON.stringify([arrival.timer_id, arrival.seq])}>
                    <div>
                      <strong className="mono">{arrival.ring}</strong>
                      <small className="mono">
                        {arrival.timer_id} · #{arrival.seq}
                      </small>
                      <small>
                        {t('rawClock')}:{' '}
                        <time className="mono" dateTime={arrival.clock}>
                          {arrival.clock}
                        </time>
                      </small>
                      <small>
                        {t('correctedTime')}:{' '}
                        {arrival.corrected_at ? (
                          <time className="mono" dateTime={arrival.corrected_at}>
                            {arrival.corrected_at}
                          </time>
                        ) : (
                          t('timeUnresolved')
                        )}
                      </small>
                    </div>
                    <StatusBadge status={arrival.status} />
                    <Link
                      className="text-link"
                      to={
                        registered
                          ? arrivalHref(arrival.race_id, arrival.timer_id, arrival.seq)
                          : eventJournalHref({
                              race_id: arrival.race_id,
                              timer_id: arrival.timer_id,
                              type: 'arrival',
                            })
                      }
                    >
                      {t('reviewInspectArrival')}
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
            {issue.observation_count > issue.observations.length && (
              <p className="body-note review-sample-note">
                {t('reviewObservationSample', {
                  shown: issue.observations.length,
                  total: issue.observation_count,
                })}
              </p>
            )}
          </section>
        )}
        {issue.scope === 'active' && (
          <div className="review-actions">
            <SourceEventLinks issue={issue} />
          </div>
        )}
      </div>
    </details>
  );
}

function IssueCard({
  issue,
  expanded,
  onAction,
}: {
  issue: ReviewIssue;
  expanded: boolean;
  onAction: (action: ReviewAction) => void;
}) {
  const { t, number } = useI18n();
  const meta = issueMeta[issue.kind];
  const subject =
    issue.timer?.timer_id ??
    (issue.rings.length
      ? issue.rings.join(' · ')
      : issue.races.map((race) => race.name).join(' · '));
  const missingRace = issue.races.find((race) => !race.registered);
  return (
    <article className="panel review-card" data-review-id={issue.id}>
      <div className="review-card-heading">
        <div>
          <span className="small-label">
            {t(issue.timer ? 'timer' : issue.kind === 'missing_race' ? 'race' : 'ring')}
          </span>
          <h3 className="mono">{subject}</h3>
          {issue.timer && (
            <p className="body-note">
              {issue.timer.start_seq === null
                ? t('initialInterval')
                : t('fromSequence', { seq: issue.timer.start_seq })}
              {' · '}
              {issue.timer.end_seq === null
                ? t('openInterval')
                : t('throughSequence', { seq: issue.timer.end_seq })}
            </p>
          )}
        </div>
        <span
          className={
            'status-badge ' + (issue.scope === 'active' ? 'status-warning' : 'status-neutral')
          }
        >
          {t(issue.scope === 'active' ? 'reviewActive' : 'reviewHistory')}
        </span>
      </div>
      <p className="review-card-description">
        {t(issue.scope === 'active' ? meta.description : 'reviewInformationalDescription')}
      </p>
      <div className="review-card-counts">
        <span>
          <strong>{number(issue.entries.length)}</strong>
          {t('reviewAffectedEntries')}
        </span>
        <span>
          <strong>{number(issue.observation_count)}</strong>
          {t('reviewObservations')}
        </span>
      </div>
      {issue.races.length > 0 && (
        <div className="review-race-links" aria-label={t('reviewRaceLinks')}>
          {issue.races.map((race) => (
            <Link
              key={race.race_id}
              to={
                race.registered
                  ? raceHref(race.race_id)
                  : eventJournalHref({ race_id: race.race_id })
              }
            >
              <Flag size={13} aria-hidden="true" />
              <span>{race.name}</span>
              {race.closed_at && (
                <span className="status-badge status-neutral">{t('status_closed')}</span>
              )}
            </Link>
          ))}
        </div>
      )}
      <div className="review-next">
        <h4>{t(issue.scope === 'active' ? 'reviewNextAction' : 'reviewInspectContext')}</h4>
        <p className="review-action-description">
          {t(issue.scope === 'active' ? meta.next : 'reviewInformationalNext')}
        </p>
        <div className="review-actions">
          {issue.scope === 'active' &&
            issue.actions.includes('record_clock_check') &&
            issue.timer && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => onAction({ type: 'clock', issue })}
              >
                <Clock3 size={16} aria-hidden="true" />
                {t('reviewRecordClock')}
              </button>
            )}
          {issue.scope === 'active' && issue.actions.includes('record_ring_replacement') && (
            <button
              type="button"
              className="button button-primary"
              onClick={() =>
                onAction({ type: 'ring', ring: issue.rings.length === 1 ? issue.rings[0]! : '' })
              }
            >
              <Link2 size={16} aria-hidden="true" />
              {t('reviewLinkRing')}
            </button>
          )}
          {issue.scope === 'active' && issue.actions.includes('record_power_on') && issue.timer && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => onAction({ type: 'restart', issue })}
            >
              <Zap size={16} aria-hidden="true" />
              {t('reviewRecordRestart')}
            </button>
          )}
          {issue.scope === 'active' && issue.actions.includes('register_race') && missingRace && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => onAction({ type: 'race', raceId: missingRace.race_id })}
            >
              <Flag size={16} aria-hidden="true" />
              {t('createRace')}
            </button>
          )}
          {issue.timer && (
            <Link className="text-link" to={timerHref(issue.timer.timer_id, issue.timer.start_seq)}>
              {t('reviewInspectTimer')}
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          )}
          {issue.scope === 'informational' && <SourceEventLinks issue={issue} />}
          {issue.scope === 'active' &&
            !issue.actions.some((action) => action !== 'inspect_evidence') && (
              <span className="body-note">{t('reviewNoAutomaticFix')}</span>
            )}
        </div>
      </div>
      <IssueEvidence issue={issue} expanded={expanded} />
    </article>
  );
}

export function ReviewPage() {
  const { t, number } = useI18n();
  const query = useReview();
  const overview = useOverview();
  const [parameters, setParameters] = useSearchParams();
  const [action, setAction] = useState<ReviewAction | null>(null);
  const [limit, setLimit] = useState(20);
  const scope = parameters.get('scope') === 'informational' ? 'informational' : 'active';
  const kind = parameters.get('kind') ?? '';
  const raceId = parameters.get('race_id') ?? '';
  const timerId = parameters.get('timer_id') ?? '';
  const issueId = parameters.get('issue_id') ?? '';
  const search = parameters.get('q') ?? '';
  const data = query.data;
  const updateFilter = (key: string, value: string) => {
    setLimit(20);
    setParameters(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== 'issue_id') next.delete('issue_id');
        return next;
      },
      { replace: true },
    );
  };
  const clearFilters = () => {
    setLimit(20);
    setParameters(scope === 'informational' ? { scope: 'informational' } : {}, { replace: true });
  };
  const filtered = (data?.issues ?? []).filter((issue) => {
    const searchable = [
      issue.timer?.timer_id,
      ...issue.rings,
      ...issue.races.flatMap((race) => [race.race_id, race.name]),
      ...issue.entries.map((entry) => entry.ring),
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase();
    return (
      issue.scope === scope &&
      (!kind || issue.kind === kind) &&
      (!raceId || issue.races.some((race) => race.race_id === raceId)) &&
      (!timerId || issue.timer?.timer_id === timerId || issue.timer_ids.includes(timerId)) &&
      (!issueId || issue.id === issueId) &&
      (!search || searchable.includes(search.toLocaleLowerCase()))
    );
  });
  const visible = filtered.slice(0, limit);
  const raceOptions = [
    ...new Map(
      (data?.issues ?? []).flatMap((issue) => issue.races).map((race) => [race.race_id, race]),
    ).values(),
  ];
  const hasFilters = Boolean(kind || raceId || timerId || issueId || search);
  const selectedResolved = Boolean(
    issueId && data && !data.issues.some((issue) => issue.id === issueId && issue.scope === scope),
  );
  const knownRings = [...new Set((overview.data?.birds ?? []).flatMap((bird) => bird.aliases))];
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={t('reviewEyebrow')}
        title={t('reviewTitle')}
        description={t('reviewDescription')}
        actions={
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              void query.refetch();
            }}
            disabled={query.isFetching}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {t(query.isFetching ? 'refreshing' : 'reviewRefresh')}
          </button>
        }
      />
      {!data ? (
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
          <RefreshNotice show={query.isError} />
          <section className="review-summary-group" aria-label={t('reviewAllQueue')}>
            <p className="body-note">{t('reviewAllQueue')}</p>
            <div className="stats-grid stats-three review-summary">
              <StatCard
                icon={Bird}
                label={t('reviewAffectedEntries')}
                value={number(data.summary.affected_entries)}
                footnote={t('reviewAffectedEntriesHint')}
              />
              <StatCard
                icon={Link2}
                label={t('reviewUnknownRings')}
                value={number(data.summary.unknown_rings)}
                footnote={t('reviewUnknownRingsHint')}
              />
              <StatCard
                icon={Radio}
                label={t('reviewObservations')}
                value={number(data.summary.observations)}
                footnote={t('reviewObservationsHint')}
              />
            </div>
          </section>
          <div className="review-context">
            <div className="review-scope" role="group" aria-label={t('reviewFilters')}>
              <button
                type="button"
                aria-pressed={scope === 'active'}
                onClick={() => updateFilter('scope', 'active')}
              >
                {t('reviewActive')}
                <span className="count-pill">{number(data.summary.issues)}</span>
              </button>
              <button
                type="button"
                aria-pressed={scope === 'informational'}
                onClick={() => updateFilter('scope', 'informational')}
              >
                {t('reviewHistory')}
                <span className="count-pill">{number(data.summary.informational_issues)}</span>
              </button>
            </div>
          </div>
          <p className="body-note">
            {t(scope === 'active' ? 'reviewActiveDescription' : 'reviewHistoryDescription')}
          </p>
          <div className="review-filters" role="group" aria-label={t('reviewFilters')}>
            <SearchInput
              value={search}
              onChange={(value) => updateFilter('q', value)}
              placeholder={t('reviewSearch')}
            />
            <select
              aria-label={t('race')}
              value={raceId}
              onChange={(event) => updateFilter('race_id', event.target.value)}
            >
              <option value="">{t('reviewAllRaces')}</option>
              {raceId && !raceOptions.some((race) => race.race_id === raceId) && (
                <option value={raceId}>{raceId}</option>
              )}
              {raceOptions.map((race) => (
                <option key={race.race_id} value={race.race_id}>
                  {race.name}
                </option>
              ))}
            </select>
            <select
              aria-label={t('reviewCause')}
              value={kind}
              onChange={(event) => updateFilter('kind', event.target.value)}
            >
              <option value="">{t('reviewAllCauses')}</option>
              {issueKinds.map((value) => (
                <option key={value} value={value}>
                  {t(issueMeta[value].title)}
                </option>
              ))}
            </select>
            {hasFilters && (
              <button className="button button-secondary" type="button" onClick={clearFilters}>
                {t('clearFilters')}
              </button>
            )}
          </div>
          {(timerId || issueId) && (
            <Notice>
              {timerId ? t('reviewOnlyTimer', { timer: timerId }) : t('reviewOnlyIssue')}{' '}
              <button type="button" className="text-link" onClick={clearFilters}>
                {t('reviewClear')}
              </button>
            </Notice>
          )}
          {selectedResolved ? (
            <div className="panel">
              <EmptyState
                title={t('reviewResolved')}
                description={t('reviewResolvedText')}
                icon={CheckCircle2}
              >
                <button className="button button-primary" type="button" onClick={clearFilters}>
                  {t('reviewClear')}
                </button>
              </EmptyState>
            </div>
          ) : filtered.length ? (
            <div
              className={
                'review-groups' + (scope === 'informational' ? ' review-informational' : '')
              }
            >
              {issueKinds.map((value) => {
                const issues = visible.filter((issue) => issue.kind === value);
                if (!issues.length) return null;
                const meta = issueMeta[value];
                const Icon = meta.icon;
                return (
                  <section
                    className="review-group"
                    key={value}
                    aria-labelledby={'review-group-' + value}
                  >
                    <div className="review-group-heading">
                      <Icon size={20} aria-hidden="true" />
                      <h2 id={'review-group-' + value}>{t(meta.title)}</h2>
                      <span className="count-pill">
                        {number(filtered.filter((issue) => issue.kind === value).length)}
                      </span>
                    </div>
                    <div className="review-cards">
                      {issues.map((issue) => (
                        <IssueCard
                          key={issue.id}
                          issue={issue}
                          expanded={issueId === issue.id}
                          onAction={setAction}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="panel">
              <EmptyState
                title={t(
                  hasFilters
                    ? 'reviewNoMatches'
                    : scope === 'active'
                      ? 'reviewNoActive'
                      : 'reviewNoHistory',
                )}
                description={t(
                  hasFilters
                    ? 'reviewNoMatchesText'
                    : scope === 'active'
                      ? 'reviewNoActiveText'
                      : 'reviewNoHistoryText',
                )}
                icon={scope === 'active' ? CheckCircle2 : ListChecks}
              >
                {hasFilters && (
                  <button className="button button-secondary" type="button" onClick={clearFilters}>
                    {t('reviewClear')}
                  </button>
                )}
              </EmptyState>
            </div>
          )}
          {filtered.length > 0 && (
            <div className="review-pagination">
              <span>{t('reviewShowing', { shown: visible.length, total: filtered.length })}</span>
              {visible.length < filtered.length && (
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => setLimit((current) => current + 20)}
                >
                  {t('reviewLoadMore')}
                </button>
              )}
            </div>
          )}
          <Notice>{t('reviewPendingNotIssue')}</Notice>
        </>
      )}
      {action?.type === 'ring' && (
        <RingReplacementModal
          rings={knownRings}
          initialNewRing={action.ring}
          onClose={() => setAction(null)}
        />
      )}
      {action?.type === 'clock' && (
        <ClockCheckModal issue={action.issue} onClose={() => setAction(null)} />
      )}
      {action?.type === 'restart' && (
        <PowerOnModal issue={action.issue} onClose={() => setAction(null)} />
      )}
      {action?.type === 'race' && (
        <CreateRaceModal initialRaceId={action.raceId} onClose={() => setAction(null)} />
      )}
    </div>
  );
}
