import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bird,
  CheckCircle2,
  Flag,
  Home,
  Plus,
  Radio,
  ShieldCheck,
  Sparkles,
  Timer,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { RaceSummary } from '../../shared/contracts';
import { useOverview } from '../api';
import { useI18n, type TranslationKey } from '../i18n';
import { raceHref, reviewHref } from '../routes';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  PageHeading,
  Progress,
  RecentEvents,
  RefreshNotice,
  SearchInput,
  SectionHeading,
  StatCard,
  StatusBadge,
  VerifiedMark,
} from '../ui';

function distanceLabel(
  race: RaceSummary,
  number: (value: number, digits?: number) => string,
  unit: string,
) {
  return (
    number(race.min_distance_m / 1000, 1) +
    (race.min_distance_m !== race.max_distance_m
      ? ' – ' + number(race.max_distance_m / 1000, 1)
      : '') +
    ' ' +
    unit
  );
}

function FeaturedRace({ race, simulated }: { race: RaceSummary; simulated: boolean }) {
  const { t, date, number } = useI18n();
  return (
    <section className="featured-race">
      <div className="flight-decoration" aria-hidden="true">
        <svg viewBox="0 0 440 240" fill="none">
          <path
            d="M-20 228C67 65 163 237 250 93S370 23 464 13"
            stroke="currentColor"
            strokeWidth="1"
            strokeDasharray="5 7"
          />
          <circle cx="249" cy="94" r="7" />
          <circle cx="249" cy="94" r="16" opacity=".3" />
        </svg>
        <Bird className="hero-bird hero-bird-one" size={104} strokeWidth={0.8} />
        <Bird className="hero-bird hero-bird-two" size={48} strokeWidth={0.8} />
      </div>
      <div className="featured-content">
        <div className="featured-eyebrow">
          <span>{t('heroEyebrow')}</span>
          {simulated && (
            <span className="simulation-tag">
              <Sparkles size={11} />
              {t('simulationLabel')}
            </span>
          )}
        </div>
        <div className="featured-title-row">
          <h2>{race.name}</h2>
          <StatusBadge status={race.state} />
        </div>
        <p className="featured-race-id mono">{race.race_id}</p>
        <div className="featured-facts">
          <div>
            <span>{t('release')}</span>
            <strong>{date(race.release_at)}</strong>
          </div>
          <div>
            <span>{t('distance')}</span>
            <strong>{distanceLabel(race, number, t('kilometers'))}</strong>
          </div>
          <div>
            <span>{t('lofts')}</span>
            <strong>{number(race.lofts)}</strong>
          </div>
        </div>
        <div className="featured-bottom">
          <div className="featured-progress">
            <div>
              <span>{t('returned')}</span>
              <strong>
                {race.arrived}
                <span> / {race.entries}</span>
              </strong>
            </div>
            <Progress
              value={race.arrived}
              max={race.entries}
              label={t('raceProgressLabel')}
              light
            />
          </div>
          <Link to={raceHref(race.race_id)} className="button button-lime">
            {t('viewRace')}
            <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
        </div>
      </div>
      <div className="featured-leader">
        <div className="leader-emblem">
          <Bird size={24} strokeWidth={1.3} aria-hidden="true" />
        </div>
        <p className="eyebrow">{t('currentLeader')}</p>
        {race.leader ? (
          <>
            <h3 className="mono">{race.leader.ring}</h3>
            <div className="leader-speed">
              {number(race.leader.speed_m_per_min, 2)}
              <span>{t('speedUnit')}</span>
            </div>
            <p className="leader-verified">
              <VerifiedMark />
              {t('verifiedSpeed')}
            </p>
          </>
        ) : (
          <>
            <h3>{t('noLeader')}</h3>
            <p className="leader-description">{t('noLeaderText')}</p>
          </>
        )}
      </div>
    </section>
  );
}

export function OverviewPage({ onCreate }: { onCreate: () => void }) {
  const { t, date, number } = useI18n();
  const query = useOverview();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const data = query.data;
  const featured = data?.races.find((race) => race.state === 'live') ?? data?.races[0];
  const filtered =
    data?.races.filter(
      (race) =>
        (status === 'all' || race.state === status) &&
        (race.name + ' ' + race.race_id).toLocaleLowerCase().includes(search.toLocaleLowerCase()),
    ) ?? [];
  const blockingTimers = data?.review.blocking_timers ?? 0;
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={t('seasonEyebrow')}
        title={t('seasonTitle')}
        description={t('seasonDescription')}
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
          <div className="stats-grid">
            <StatCard icon={Flag} label={t('races')} value={number(data.stats.races)} />
            <StatCard icon={Bird} label={t('registeredBirds')} value={number(data.stats.birds)} />
            <StatCard icon={Home} label={t('lofts')} value={number(data.stats.lofts)} />
            <StatCard icon={Radio} label={t('receivedEvents')} value={number(data.stats.events)} />
          </div>
          {data.review.issues > 0 && (
            <Notice tone="warning">
              <strong>
                {t('reviewNav')} · {t('reviewIssueCount', { count: data.review.issues })}
              </strong>
              <p>
                {t('reviewCounters', {
                  entries: data.review.affected_entries,
                  rings: data.review.unknown_rings,
                  observations: data.review.observations,
                })}
              </p>
              <Link to={reviewHref()} className="text-link">
                {t('reviewOpen')}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </Notice>
          )}
          {featured ? (
            <FeaturedRace
              race={featured}
              simulated={data.simulation.current_race_id === featured.race_id}
            />
          ) : (
            <section className="panel welcome-panel">
              <EmptyState title={t('noRaces')} description={t('noRacesText')}>
                <button className="button button-primary" onClick={onCreate}>
                  <Plus size={17} aria-hidden="true" />
                  {t('newRace')}
                </button>
                <Link to="/simulator" className="button button-secondary">
                  {t('openSimulator')}
                  <ArrowRight size={17} aria-hidden="true" />
                </Link>
              </EmptyState>
            </section>
          )}
          {data.races.length > 0 && (
            <section className="panel races-panel" id="flight-board">
              <SectionHeading title={t('seasonRaces')} description={t('seasonRacesDescription')}>
                <span className="count-pill">{number(data.races.length)}</span>
              </SectionHeading>
              <div className="filter-bar">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder={t('search') + ' · ' + t('races').toLocaleLowerCase()}
                />
                <select
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                  aria-label={t('status')}
                >
                  <option value="all">{t('all')}</option>
                  {['live', 'scheduled', 'finished', 'closed'].map((value) => (
                    <option value={value} key={value}>
                      {t(('status_' + value) as TranslationKey)}
                    </option>
                  ))}
                </select>
              </div>
              {filtered.length ? (
                <div className="table-scroll">
                  <table className="data-table race-table">
                    <thead>
                      <tr>
                        <th>{t('race')}</th>
                        <th>{t('status')}</th>
                        <th>{t('returned')}</th>
                        <th>{t('distance')}</th>
                        <th>{t('leader')}</th>
                        <th>
                          <span className="sr-only">{t('viewRace')}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((race) => (
                        <tr key={race.race_id}>
                          <td>
                            <Link to={raceHref(race.race_id)} className="race-name-link">
                              <span className="race-table-icon">
                                <Flag size={17} strokeWidth={1.5} aria-hidden="true" />
                              </span>
                              <span>
                                <strong>{race.name}</strong>
                                <small>{date(race.release_at)}</small>
                                {race.unresolved > 0 && (
                                  <small className="warning-text">
                                    {t('reviewCount', { count: race.unresolved })}
                                  </small>
                                )}
                              </span>
                            </Link>
                          </td>
                          <td>
                            <StatusBadge status={race.state} />
                          </td>
                          <td>
                            <div className="table-progress">
                              <span>
                                {race.arrived}
                                <span className="muted"> / {race.entries}</span>
                              </span>
                              <Progress
                                value={race.arrived}
                                max={race.entries}
                                label={t('raceProgressLabel')}
                              />
                            </div>
                          </td>
                          <td className="nowrap">{distanceLabel(race, number, t('kilometers'))}</td>
                          <td>
                            {race.leader ? (
                              <span className="table-leader">
                                <strong>
                                  {number(race.leader.speed_m_per_min, 2)}{' '}
                                  <small>{t('speedUnit')}</small>
                                </strong>
                                <small className="mono">{race.leader.ring}</small>
                              </span>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                          <td>
                            <Link
                              to={raceHref(race.race_id)}
                              className="icon-button"
                              aria-label={t('viewRace') + ': ' + race.name}
                            >
                              <ArrowUpRight size={18} />
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState compact title={t('noMatches')} description={t('noMatchesText')}>
                  <button
                    className="button button-secondary"
                    onClick={() => {
                      setSearch('');
                      setStatus('all');
                    }}
                  >
                    {t('clearFilters')}
                  </button>
                </EmptyState>
              )}
            </section>
          )}
          <div className="dashboard-bottom">
            <section className="panel">
              <SectionHeading
                title={t('recentActivity')}
                description={t('recentActivityDescription')}
              >
                <Link to="/activity" className="text-link">
                  {t('viewAll')}
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </SectionHeading>
              <RecentEvents events={data.recent_events.slice(0, 5)} />
            </section>
            <div className="dashboard-aside">
              <section className="panel clock-summary">
                <div className="small-section-heading">
                  <span className="soft-icon">
                    <Timer size={20} strokeWidth={1.5} aria-hidden="true" />
                  </span>
                  <h2>{t('clockHealth')}</h2>
                </div>
                {data.timers.length ? (
                  <>
                    <div className="clock-summary-value">
                      <strong>{blockingTimers}</strong>
                      <ShieldCheck size={26} strokeWidth={1.3} aria-hidden="true" />
                    </div>
                    <p>{t('reviewBlockingTimers')}</p>
                    <p className={blockingTimers > 0 ? 'warning-text' : 'muted'}>
                      {t(
                        blockingTimers > 0
                          ? 'reviewBlockingTimersDescription'
                          : 'reviewNoBlockingTimers',
                      )}
                    </p>
                  </>
                ) : (
                  <p className="muted">{t('noTimers')}</p>
                )}
                <Link to="/timers" className="text-link">
                  {t('checkTimers')}
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </section>
              <section className="trust-note">
                <CheckCircle2 size={24} strokeWidth={1.4} aria-hidden="true" />
                <h3>{t('transparentResults')}</h3>
                <p>{t('transparentResultsText')}</p>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
