import { useState } from 'react';
import { Bird, ChevronRight, Flag, Link2, Medal, RefreshCw, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { BirdSummary } from '../../shared/contracts';
import { useOverview } from '../api';
import { RingReplacementModal } from '../forms';
import { useI18n } from '../i18n';
import {
  DataPair,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  Notice,
  PageHeading,
  Progress,
  RefreshNotice,
  SearchInput,
  StatCard,
} from '../ui';

function ReturnRate({ bird }: { bird: BirdSummary }) {
  const { t, number } = useI18n();
  if (bird.return_rate === null)
    return (
      <span className="muted" title={t('noCompletedRaces')}>
        —
      </span>
    );
  return (
    <div
      className="return-rate"
      title={t('completedRecord', {
        arrived: bird.completed_arrivals,
        entries: bird.completed_entries,
      })}
    >
      <strong>{number(bird.return_rate, 0)}%</strong>
      <Progress value={bird.return_rate} max={100} label={t('reliability')} />
    </div>
  );
}

function BirdDetails({ bird, onClose }: { bird: BirdSummary; onClose: () => void }) {
  const { t, number } = useI18n();
  return (
    <Modal title={t('birdDetails')} onClose={onClose}>
      <div className="bird-detail-heading">
        <span className="bird-avatar">
          <Bird size={32} strokeWidth={1.4} aria-hidden="true" />
        </span>
        <div>
          <p className="small-label">{t('ring')}</p>
          <h3 className="mono">{bird.ring}</h3>
        </div>
        {bird.wins > 0 && (
          <span className="win-badge">
            <Medal size={16} aria-hidden="true" />
            {bird.wins}
          </span>
        )}
      </div>
      <dl className="data-grid">
        <DataPair label={t('entered')}>{number(bird.races_entered)}</DataPair>
        <DataPair label={t('arrivals')}>{number(bird.arrivals)}</DataPair>
        <DataPair label={t('averageSpeed')}>
          {bird.average_speed_m_per_min === null
            ? '—'
            : number(bird.average_speed_m_per_min, 2) + ' ' + t('speedUnit')}
        </DataPair>
        <DataPair label={t('bestSpeed')}>
          {bird.best_speed_m_per_min === null
            ? '—'
            : number(bird.best_speed_m_per_min, 2) + ' ' + t('speedUnit')}
        </DataPair>
      </dl>
      <section className="bird-reliability">
        <div>
          <h3>{t('reliability')}</h3>
          <ReturnRate bird={bird} />
        </div>
        <p>
          {bird.return_rate === null
            ? t('noCompletedRaces')
            : t('completedRecord', {
                arrived: bird.completed_arrivals,
                entries: bird.completed_entries,
              })}
        </p>
        {bird.unresolved_entries > 0 && (
          <p className="warning-text">
            {t('unresolvedEntries', { count: bird.unresolved_entries })}
          </p>
        )}
      </section>
      <section className="ring-history">
        <h3>
          <Link2 size={17} aria-hidden="true" />
          {t('linkedRings')}
        </h3>
        <div className="ring-history-tags">
          {bird.aliases.map((ring) => (
            <span
              className={'alias-tag mono' + (ring === bird.ring ? ' alias-primary' : '')}
              key={ring}
            >
              {ring}
            </span>
          ))}
        </div>
        {bird.aliases.length <= 1 && <p className="body-note">{t('noRingHistory')}</p>}
        <Link to="/activity?type=ring_replaced" className="text-link">
          {t('activity')}
          <ChevronRight size={15} aria-hidden="true" />
        </Link>
      </section>
      <Notice>{t('reliabilityExplanation')}</Notice>
    </Modal>
  );
}

export function BirdsPage() {
  const { t, number } = useI18n();
  const query = useOverview();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('ring');
  const [replacementOpen, setReplacementOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const data = query.data;
  const birds = data?.birds ?? [];
  const selected = birds.find((bird) => bird.id === selectedId);
  const filtered = birds
    .filter((bird) =>
      [bird.ring, ...bird.aliases].some((ring) =>
        ring.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
      ),
    )
    .sort((a, b) => {
      const difference =
        sort === 'wins'
          ? b.wins - a.wins
          : sort === 'speed'
            ? (b.best_speed_m_per_min ?? -1) - (a.best_speed_m_per_min ?? -1)
            : sort === 'return'
              ? (b.return_rate ?? -1) - (a.return_rate ?? -1)
              : 0;
      return difference || a.ring.localeCompare(b.ring);
    });
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={t('birdsEyebrow')}
        title={t('birdsTitle')}
        description={t('birdsDescription')}
        actions={
          <button className="button button-secondary" onClick={() => setReplacementOpen(true)}>
            <RefreshCw size={16} aria-hidden="true" />
            {t('linkRings')}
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
          <div className="stats-grid stats-three">
            <StatCard icon={Bird} label={t('registeredBirds')} value={number(birds.length)} />
            <StatCard
              icon={Flag}
              label={t('totalArrivals')}
              value={number(birds.reduce((total, bird) => total + bird.arrivals, 0))}
            />
            <StatCard
              icon={Medal}
              label={t('winningBirds')}
              value={number(birds.filter((bird) => bird.wins > 0).length)}
            />
          </div>
          <section className="panel">
            <div className="filter-bar">
              <SearchInput value={search} onChange={setSearch} placeholder={t('searchBirds')} />
              <label className="inline-field">
                <span>{t('sortBy')}</span>
                <select value={sort} onChange={(event) => setSort(event.target.value)}>
                  <option value="ring">{t('sortRing')}</option>
                  <option value="wins">{t('sortWins')}</option>
                  <option value="speed">{t('sortSpeed')}</option>
                  <option value="return">{t('sortReturn')}</option>
                </select>
              </label>
            </div>
            {filtered.length ? (
              <div className="table-scroll">
                <table className="data-table birds-table">
                  <thead>
                    <tr>
                      <th>{t('ring')}</th>
                      <th>{t('entered')}</th>
                      <th>{t('arrivals')}</th>
                      <th>{t('wins')}</th>
                      <th>{t('averageSpeed')}</th>
                      <th>{t('reliability')}</th>
                      <th>
                        <span className="sr-only">{t('birdDetails')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((bird) => (
                      <tr key={bird.id}>
                        <td>
                          <button
                            className="bird-row-button"
                            onClick={() => setSelectedId(bird.id)}
                            aria-label={t('showBird', { ring: bird.ring })}
                          >
                            <span className="bird-table-avatar">
                              <Bird size={22} strokeWidth={1.4} aria-hidden="true" />
                            </span>
                            <span>
                              <strong className="mono">{bird.ring}</strong>
                              {bird.aliases.length > 1 && (
                                <small>
                                  <Link2 size={11} aria-hidden="true" />
                                  {t('linkedRings')}: {bird.aliases.length}
                                </small>
                              )}
                            </span>
                          </button>
                        </td>
                        <td>{number(bird.races_entered)}</td>
                        <td>{number(bird.arrivals)}</td>
                        <td>
                          {bird.wins > 0 ? (
                            <span className="win-badge">
                              <Medal size={14} aria-hidden="true" />
                              {number(bird.wins)}
                            </span>
                          ) : (
                            <span className="muted">0</span>
                          )}
                        </td>
                        <td className="nowrap">
                          {bird.average_speed_m_per_min === null ? (
                            <span className="muted">—</span>
                          ) : (
                            <>
                              {number(bird.average_speed_m_per_min, 2)}{' '}
                              <small className="muted">{t('speedUnit')}</small>
                            </>
                          )}
                        </td>
                        <td>
                          <ReturnRate bird={bird} />
                          {bird.unresolved_entries > 0 && (
                            <small className="cell-secondary warning-text">
                              {t('reviewCount', { count: bird.unresolved_entries })}
                            </small>
                          )}
                        </td>
                        <td>
                          <button
                            className="icon-button"
                            onClick={() => setSelectedId(bird.id)}
                            aria-label={t('showBird', { ring: bird.ring })}
                          >
                            <ChevronRight size={17} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title={t(birds.length ? 'noMatches' : 'noBirds')}
                description={t(birds.length ? 'noMatchesText' : 'noBirdsText')}
                icon={Bird}
              />
            )}
          </section>
          <Notice icon={ShieldCheck}>{t('reliabilityExplanation')}</Notice>
        </>
      )}
      {replacementOpen && (
        <RingReplacementModal
          rings={[...new Set(birds.flatMap((bird) => [bird.ring, ...bird.aliases]))]}
          onClose={() => setReplacementOpen(false)}
        />
      )}
      {selected && <BirdDetails bird={selected} onClose={() => setSelectedId(null)} />}
    </div>
  );
}
