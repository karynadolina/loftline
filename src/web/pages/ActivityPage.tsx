import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, Copy, FilterX, Radio } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import type { EventPage, EventType, StoredEvent } from '../../shared/contracts';
import { request, useOverview } from '../api';
import { useI18n, type TranslationKey } from '../i18n';
import {
  DataPair,
  EmptyState,
  ErrorState,
  EventIcon,
  EventSubject,
  LoadingState,
  PageHeading,
  RefreshNotice,
  useNotify,
} from '../ui';

const eventTypes: EventType[] = ['race', 'arrival', 'power_on', 'clock_check', 'ring_replaced'];

function EventRow({ item }: { item: StoredEvent }) {
  const { t, date } = useI18n();
  const notify = useNotify();
  const event = item.event;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(event, null, 2));
      notify(t('copied'));
    } catch {
      notify(t('copyFailed'), 'error');
    }
  };
  return (
    <details className="journal-event">
      <summary>
        <EventIcon type={event.type} />
        <div className="journal-event-title">
          <strong>{t(('event_' + event.type) as TranslationKey)}</strong>
          <span className="event-subject">
            <EventSubject event={event} />
          </span>
        </div>
        <span className="journal-received">
          <small>{t('receivedAt')}</small>
          <time dateTime={item.received_at}>
            {date(item.received_at, {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })}
          </time>
        </span>
        <ChevronDown size={17} className="disclosure-arrow" aria-hidden="true" />
      </summary>
      <div className="journal-event-detail">
        <dl className="event-metadata">
          <DataPair label={t('eventId')} mono>
            {item.id}
          </DataPair>
          {'timer_id' in event && (
            <DataPair label={t('timerSource')} mono>
              {event.timer_id} · #{event.seq}
            </DataPair>
          )}
          {'clock' in event && (
            <DataPair label={t('rawClock')}>
              {date(event.clock, {
                year: 'numeric',
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </DataPair>
          )}
          {'true_time' in event && (
            <DataPair label={t('trueTime')}>
              {date(event.true_time, {
                year: 'numeric',
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </DataPair>
          )}
        </dl>
        <div className="payload-heading">
          <span>{t('eventPayload')}</span>
          <button
            className="button button-ghost button-small"
            onClick={() => {
              void copy();
            }}
          >
            <Copy size={14} aria-hidden="true" />
            {t('copyJson')}
          </button>
        </div>
        <pre className="event-json" tabIndex={0} aria-label={t('eventPayload')}>
          <code>{JSON.stringify(event, null, 2)}</code>
        </pre>
      </div>
    </details>
  );
}

export function ActivityPage() {
  const { t, number } = useI18n();
  const [params, setParams] = useSearchParams();
  const overview = useOverview();
  const requestedType = params.get('type') ?? '';
  const type = eventTypes.includes(requestedType as EventType) ? requestedType : '';
  const race = params.get('race_id') ?? '';
  const timer = params.get('timer_id') ?? '';
  const ring = params.get('ring') ?? '';
  const query = useInfiniteQuery({
    queryKey: ['events', type, race, timer, ring],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ limit: '50' });
      if (type) query.set('type', type);
      if (race) query.set('race_id', race);
      if (timer) query.set('timer_id', timer);
      if (ring) query.set('ring', ring);
      if (pageParam) query.set('before', pageParam);
      return request<EventPage>('/api/events?' + query.toString(), { signal });
    },
    getNextPageParam: (page) => (page.has_more ? page.items.at(-1)?.id : undefined),
    refetchInterval: 3000,
    staleTime: 1500,
  });
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'ring' && value) next.set('type', 'arrival');
    setParams(next, { replace: true });
  };
  const events = query.data?.pages.flatMap((page) => page.items) ?? [];
  const total = query.data?.pages[0]?.total ?? 0;
  const filtered = !!(type || race || timer || ring);
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={t('activityEyebrow')}
        title={t('activityTitle')}
        description={t('activityDescription')}
      />
      <section className="panel journal-panel">
        <div className="journal-filters">
          <label className="field">
            <span>{t('eventType')}</span>
            <select value={type} onChange={(event) => update('type', event.target.value)}>
              <option value="">{t('all')}</option>
              {eventTypes.map((type) => (
                <option key={type} value={type}>
                  {t(('event_' + type) as TranslationKey)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('raceId')}</span>
            <input
              type="search"
              list="filter-races"
              value={race}
              maxLength={200}
              onChange={(event) => update('race_id', event.target.value)}
              placeholder={t('all')}
            />
            <datalist id="filter-races">
              {overview.data?.races.map((race) => (
                <option key={race.race_id} value={race.race_id}>
                  {race.name}
                </option>
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>{t('timerSource')}</span>
            <input
              type="search"
              list="filter-timers"
              value={timer}
              maxLength={200}
              onChange={(event) => update('timer_id', event.target.value)}
              placeholder={t('all')}
            />
            <datalist id="filter-timers">
              {overview.data?.timers.map((timer) => (
                <option key={timer.timer_id} value={timer.timer_id} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>{t('reviewExactRing')}</span>
            <input
              type="search"
              value={ring}
              maxLength={200}
              onChange={(event) => update('ring', event.target.value)}
              placeholder={t('all')}
              autoComplete="off"
            />
          </label>
          {filtered && (
            <button
              className="icon-button clear-filter-button"
              aria-label={t('clearFilters')}
              onClick={() => setParams({}, { replace: true })}
            >
              <FilterX size={19} />
            </button>
          )}
        </div>
        {!query.data ? (
          query.isError ? (
            <ErrorState
              error={query.error}
              retry={() => {
                void query.refetch();
              }}
            />
          ) : (
            <LoadingState compact />
          )
        ) : (
          <>
            <RefreshNotice show={query.isError} />
            {events.length ? (
              <div className="journal-list">
                {events.map((event) => (
                  <EventRow key={event.id} item={event} />
                ))}
              </div>
            ) : (
              <EmptyState
                title={t(filtered ? 'noFilteredEvents' : 'noEvents')}
                description={t(filtered ? 'noMatchesText' : 'noEventsText')}
                icon={Radio}
              />
            )}
            <div className="journal-footer">
              <span>
                {t('showingEvents', { shown: number(events.length), total: number(total) })}
              </span>
              {query.hasNextPage && (
                <button
                  className="button button-secondary button-small"
                  disabled={query.isFetchingNextPage}
                  onClick={() => {
                    void query.fetchNextPage();
                  }}
                >
                  {t(query.isFetchingNextPage ? 'loadingMore' : 'loadMore')}
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          </>
        )}
      </section>
      <p className="timezone-note">
        {t('localTimes', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}
      </p>
    </div>
  );
}
