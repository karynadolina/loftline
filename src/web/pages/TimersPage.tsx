import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ChevronDown, Clock3, ShieldCheck, Timer, TimerReset } from 'lucide-react';
import type { TimerProjection } from '../../shared/contracts';
import { useOverview } from '../api';
import { useI18n, type TranslationKey } from '../i18n';
import { eventJournalHref, reviewHref } from '../routes';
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
  timerStatusIcons,
} from '../ui';

function TimerCard({
  timer,
  selectedSegment,
}: {
  timer: TimerProjection;
  selectedSegment: string | null;
}) {
  const { t, number, date, offset } = useI18n();
  const Icon = timerStatusIcons[timer.status];
  return (
    <article className={'panel timer-card timer-card-' + timer.status}>
      <div className="timer-card-heading">
        <span className="timer-avatar">
          <Icon size={24} strokeWidth={1.4} aria-hidden="true" />
        </span>
        <div>
          <span className="small-label">{t('timer')}</span>
          <h2 className="mono">{timer.timer_id}</h2>
        </div>
        <StatusBadge status={timer.status} />
      </div>
      <div className="timer-card-metrics">
        <div>
          <span>{t('events')}</span>
          <strong>{number(timer.event_count)}</strong>
        </div>
        <div>
          <span>{t('arrivals')}</span>
          <strong>{number(timer.arrival_count)}</strong>
        </div>
        <div>
          <span>{t('restarts')}</span>
          <strong>{number(timer.power_ons)}</strong>
        </div>
      </div>
      <div className="timer-sequence">
        <span>{t('sequence')}</span>
        <strong className="mono">
          #{timer.seq_first} <span>→</span> #{timer.seq_last}
        </strong>
      </div>
      <details
        className="clock-intervals"
        open={selectedSegment !== null || timer.status !== 'synchronized'}
      >
        <summary>
          <span>
            {t('clockIntervals')} <span className="count-pill">{timer.segments.length}</span>
          </span>
          <ChevronDown size={17} aria-hidden="true" />
        </summary>
        <div className="table-scroll">
          <table className="data-table segment-table">
            <thead>
              <tr>
                <th>{t('interval')}</th>
                <th>{t('correction')}</th>
                <th>{t('checks')}</th>
                <th>{t('status')}</th>
              </tr>
            </thead>
            <tbody>
              {timer.segments.map((segment) => (
                <tr
                  key={segment.start_seq ?? 'initial'}
                  className={
                    selectedSegment ===
                    (segment.start_seq === null ? 'initial' : String(segment.start_seq))
                      ? 'selected-segment'
                      : undefined
                  }
                >
                  <td>
                    {segment.start_seq === null
                      ? t('initialInterval')
                      : t('fromSequence', { seq: segment.start_seq })}
                    <small className="cell-secondary">
                      {segment.end_seq === null
                        ? t('openInterval')
                        : t('throughSequence', { seq: segment.end_seq })}
                    </small>
                    {selectedSegment ===
                      (segment.start_seq === null ? 'initial' : String(segment.start_seq)) && (
                      <small className="selected-segment-label">{t('reviewSegmentSelected')}</small>
                    )}
                  </td>
                  <td>{offset(segment.offset_ms)}</td>
                  <td>{segment.check_count}</td>
                  <td>
                    <StatusBadge status={segment.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="timer-last-reading">
        <Clock3 size={14} aria-hidden="true" />
        <div>
          <span>
            {t('lastTimerClock')}:{' '}
            <time dateTime={timer.last_clock}>
              {date(timer.last_clock, {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </time>
          </span>
          <small>{t('lastTimerClockNote')}</small>
        </div>
      </div>
      <div className="timer-card-actions">
        <Link className="text-link" to={eventJournalHref({ timer_id: timer.timer_id })}>
          {t('reviewInspectJournal')}
        </Link>
        <Link className="text-link" to={reviewHref({ timer_id: timer.timer_id })}>
          {t('reviewTimer')}
        </Link>
      </div>
    </article>
  );
}

export function TimersPage() {
  const { t, number } = useI18n();
  const query = useOverview();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [parameters, setParameters] = useSearchParams();
  const selectedTimer = parameters.get('timer_id');
  const selectedSegment = parameters.get('segment_start');
  const clearSelection = () => setParameters(new URLSearchParams(), { replace: true });
  const timers = query.data?.timers ?? [];
  const filtered = timers.filter(
    (timer) =>
      (status === 'all' || timer.status === status) &&
      (selectedTimer
        ? timer.timer_id === selectedTimer
        : timer.timer_id.toLocaleLowerCase().includes(search.toLocaleLowerCase())),
  );
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={t('timersEyebrow')}
        title={t('timersTitle')}
        description={t('timersDescription')}
      />
      {!query.data ? (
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
          <div className="stats-grid stats-three">
            <StatCard
              icon={ShieldCheck}
              label={t('synchronized')}
              value={number(timers.filter((timer) => timer.status === 'synchronized').length)}
            />
            <StatCard
              icon={TimerReset}
              label={t('awaitingCheck')}
              value={number(timers.filter((timer) => timer.status === 'awaiting_check').length)}
            />
            <StatCard
              icon={AlertTriangle}
              label={t('conflictingChecks')}
              value={number(timers.filter((timer) => timer.status === 'conflicting_checks').length)}
            />
          </div>
          <Notice>
            {t('timerIntegrityNote')} {t('reviewTimerDiagnosticNote')}
          </Notice>
          {selectedTimer && (
            <Notice>
              {t('reviewTimerFocus')}{' '}
              <button type="button" className="text-link" onClick={clearSelection}>
                {t('reviewShowAllTimers')}
              </button>
            </Notice>
          )}
          <div className="filter-bar standalone-filter">
            <SearchInput
              value={selectedTimer ?? search}
              onChange={(value) => {
                setSearch(value);
                if (selectedTimer) clearSelection();
              }}
              placeholder={t('searchTimers')}
            />
            <select
              aria-label={t('status')}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="all">{t('all')}</option>
              {['synchronized', 'awaiting_check', 'conflicting_checks'].map((status) => (
                <option value={status} key={status}>
                  {t(('status_' + status) as TranslationKey)}
                </option>
              ))}
            </select>
          </div>
          {filtered.length ? (
            <div className="timer-grid">
              {filtered.map((timer) => (
                <TimerCard
                  key={timer.timer_id}
                  timer={timer}
                  selectedSegment={selectedTimer === timer.timer_id ? selectedSegment : null}
                />
              ))}
            </div>
          ) : (
            <div className="panel">
              <EmptyState
                title={t(timers.length ? 'noMatches' : 'noTimers')}
                description={t(timers.length ? 'noMatchesText' : 'noTimersText')}
                icon={Timer}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
