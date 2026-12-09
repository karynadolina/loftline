import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  ClipboardCheck,
  Bird,
  FlaskConical,
  Globe2,
  LayoutDashboard,
  ListFilter,
  Plus,
  Radio,
  Timer,
} from 'lucide-react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useOverview } from './api';
import { useI18n, type TranslationKey } from './i18n';
import { CreateRaceModal } from './forms';
import { OverviewPage } from './pages/OverviewPage';
import { RacePage } from './pages/RacePage';
import { BirdsPage } from './pages/BirdsPage';
import { TimersPage } from './pages/TimersPage';
import { ActivityPage } from './pages/ActivityPage';
import { SimulatorPage } from './pages/SimulatorPage';
import { ReviewPage } from './pages/ReviewPage';
import { EmptyState } from './ui';

const links = [
  { to: '/', key: 'season', icon: LayoutDashboard },
  { to: '/review', key: 'reviewNav', icon: ClipboardCheck },
  { to: '/birds', key: 'birds', icon: Bird },
  { to: '/timers', key: 'timers', icon: Timer },
  { to: '/activity', key: 'activity', icon: ListFilter },
  { to: '/simulator', key: 'simulator', icon: FlaskConical },
] as const;

export function App() {
  const { t, locale, setLocale } = useI18n();
  const [createOpen, setCreateOpen] = useState(false);
  const overview = useOverview();
  const location = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);
  const simulation = overview.data?.simulation;
  const issuesToReview = overview.data?.review.issues ?? 0;
  const recentlySeen =
    simulation?.last_seen_at &&
    Date.now() - new Date(simulation.last_seen_at).getTime() <
      Math.max(30000, simulation.interval_ms * 4);
  const simulationLabel: TranslationKey = simulation?.paused
    ? 'simulatorPaused'
    : recentlySeen
      ? 'simulatorRunning'
      : 'simulatorWaiting';
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {t('skipContent')}
      </a>
      <aside className="sidebar">
        <Link to="/" className="brand" aria-label="Loftline">
          <span className="brand-symbol">
            <Bird size={28} strokeWidth={1.6} aria-hidden="true" />
          </span>
          <span>
            <strong>
              loftline<span className="brand-period">.</span>
            </strong>
            <small>{t('brandSubtitle')}</small>
          </span>
        </Link>
        <nav className="main-navigation" aria-label={t('navigation')}>
          {links.map(({ to, key, icon: Icon }) => (
            <NavLink
              to={to}
              end={to === '/'}
              key={to}
              className={({ isActive }) => 'nav-link' + (isActive ? ' is-active' : '')}
            >
              <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
              <span>{t(key)}</span>
              {key === 'reviewNav' && issuesToReview > 0 && (
                <span className="nav-count">{issuesToReview}</span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-simulation">
            <span
              className={
                'connection-dot' + (recentlySeen && !simulation?.paused ? ' is-live' : ' is-paused')
              }
              aria-hidden="true"
            />
            <strong>{t(simulationLabel)}</strong>
            <p>{t('simulatorDescriptionShort')}</p>
            <Link to="/simulator">
              {t('manageSimulation')}
              <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </div>
          <div className="sidebar-footer">
            <span className="tiny-brand">L</span>
            <p>{t('localData')}</p>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <div className="topbar">
          <div className="club-label">
            <span className="club-monogram">L</span>
            <span>{t('localClub')}</span>
          </div>
          <div className="topbar-actions">
            <span className={'live-status' + (overview.isError ? ' is-offline' : '')}>
              <Radio size={14} aria-hidden="true" />
              {t(overview.isError ? 'reconnecting' : 'liveUpdates')}
            </span>
            <div className="locale-switch" role="group" aria-label={t('language')}>
              <Globe2 size={15} aria-hidden="true" />
              <button
                aria-label={t('ukLanguage')}
                aria-pressed={locale === 'uk'}
                onClick={() => setLocale('uk')}
              >
                УКР
              </button>
              <button
                aria-label={t('enLanguage')}
                aria-pressed={locale === 'en'}
                onClick={() => setLocale('en')}
              >
                EN
              </button>
            </div>
            <button
              className="button button-primary button-create"
              onClick={() => setCreateOpen(true)}
            >
              <Plus size={17} aria-hidden="true" />
              <span>{t('newRace')}</span>
            </button>
          </div>
        </div>
        <main id="main-content" className="main-content" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<OverviewPage onCreate={() => setCreateOpen(true)} />} />
            <Route path="/review" element={<ReviewPage />} />
            <Route path="/race" element={<RacePage />} />
            <Route path="/race/:raceId" element={<RacePage />} />
            <Route path="/birds" element={<BirdsPage />} />
            <Route path="/timers" element={<TimersPage />} />
            <Route path="/activity" element={<ActivityPage />} />
            <Route path="/simulator" element={<SimulatorPage />} />
            <Route
              path="*"
              element={
                <EmptyState title={t('notFoundTitle')} description={t('notFoundDescription')}>
                  <Link to="/" className="button button-primary">
                    {t('backSeason')}
                  </Link>
                </EmptyState>
              }
            />
          </Routes>
        </main>
        <footer className="workspace-footer">
          <span>Loftline</span>
          <span>{t('localData')}</span>
        </footer>
      </div>
      {createOpen && <CreateRaceModal onClose={() => setCreateOpen(false)} />}
    </div>
  );
}
