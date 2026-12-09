import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  AlertTriangle,
  Check,
  CloudSun,
  FlaskConical,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Save,
  Shuffle,
  Timer,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Overview, SimulationScenario, SimulationSettings } from '../../shared/contracts';
import { request, useSimulation } from '../api';
import { useI18n, type TranslationKey } from '../i18n';
import { raceHref } from '../routes';
import {
  ErrorState,
  InlineError,
  LoadingState,
  Notice,
  PageHeading,
  RefreshNotice,
  SectionHeading,
  useNotify,
} from '../ui';

const scenarios: { id: SimulationScenario; icon: LucideIcon }[] = [
  { id: 'mixed', icon: Shuffle },
  { id: 'clean', icon: CloudSun },
  { id: 'power_cut', icon: Zap },
  { id: 'late_delivery', icon: Timer },
  { id: 'ring_change', icon: RefreshCw },
  { id: 'unresolved', icon: AlertTriangle },
];

type SettingsDraft = { scenario: SimulationScenario; seed: string; interval: string };

function draftFrom(settings: SimulationSettings): SettingsDraft {
  return {
    scenario: settings.scenario,
    seed: String(settings.seed),
    interval: String(settings.interval_ms),
  };
}

export function SimulatorPage() {
  const { t, number, date } = useI18n();
  const query = useSimulation();
  const client = useQueryClient();
  const notify = useNotify();
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [validationError, setValidationError] = useState('');
  const data = query.data;
  const remember = (saved: SimulationSettings) => {
    client.setQueryData(['simulation'], saved);
    client.setQueryData<Overview>(['overview'], (current) =>
      current ? { ...current, simulation: saved } : current,
    );
    void client.invalidateQueries();
  };
  useEffect(() => {
    if (data && !dirty) setDraft(draftFrom(data));
  }, [data, dirty]);
  const pauseMutation = useMutation({
    mutationFn: (paused: boolean) =>
      request<SimulationSettings>('/api/simulation', {
        method: 'PATCH',
        body: JSON.stringify({ paused }),
      }),
    onSuccess: (saved, paused) => {
      remember(saved);
      notify(t(paused ? 'simulationPausedToast' : 'simulationResumedToast'));
    },
  });
  const saveMutation = useMutation({
    mutationFn: (settings: { scenario: SimulationScenario; seed: number; interval_ms: number }) =>
      request<SimulationSettings>('/api/simulation', {
        method: 'PATCH',
        body: JSON.stringify(settings),
      }),
    onSuccess: (saved) => {
      remember(saved);
      setDraft(draftFrom(saved));
      setDirty(false);
      notify(t('simulationSaved'));
    },
  });
  const update = (patch: Partial<SettingsDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
    setValidationError('');
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const interval = Number(draft.interval);
    const seed = Number(draft.seed);
    if (
      !draft.interval ||
      !draft.seed ||
      !Number.isInteger(interval) ||
      interval < 100 ||
      interval > 10000 ||
      !Number.isInteger(seed) ||
      seed < 0 ||
      seed > 2147483647
    )
      return setValidationError(t('invalidSimulationSettings'));
    saveMutation.mutate({ scenario: draft.scenario, seed, interval_ms: interval });
  };
  const recentlySeen =
    data?.last_seen_at &&
    Date.now() - new Date(data.last_seen_at).getTime() < Math.max(30000, data.interval_ms * 4);
  const pending = saveMutation.isPending || pauseMutation.isPending;
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={t('simulatorEyebrow')}
        title={t('simulatorTitle')}
        description={t('simulatorDescription')}
        actions={
          data && (
            <button
              className={'button ' + (data.paused ? 'button-primary' : 'button-secondary')}
              disabled={pending}
              onClick={() => pauseMutation.mutate(!data.paused)}
            >
              {data.paused ? (
                <Play size={16} aria-hidden="true" />
              ) : (
                <Pause size={16} aria-hidden="true" />
              )}
              {t(data.paused ? 'resumeSimulation' : 'pauseSimulation')}
            </button>
          )
        }
      />
      {!data || !draft ? (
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
          {pauseMutation.error && <InlineError error={pauseMutation.error} />}
          <section className="simulation-banner">
            <div className="simulation-status-block">
              <span className={'simulation-status-icon' + (data.paused ? ' is-paused' : '')}>
                {data.paused ? (
                  <Pause size={25} strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <FlaskConical size={26} strokeWidth={1.5} aria-hidden="true" />
                )}
              </span>
              <div>
                <span className="eyebrow">{t('simulationStatus')}</span>
                <h2>
                  <span
                    className={
                      'connection-dot' + (!data.paused && recentlySeen ? ' is-live' : ' is-paused')
                    }
                    aria-hidden="true"
                  />
                  {t(
                    data.paused
                      ? 'simulatorPaused'
                      : recentlySeen
                        ? 'simulatorRunning'
                        : 'simulatorWaiting',
                  )}
                </h2>
                <p>{t(('scenario_' + data.scenario) as TranslationKey)}</p>
              </div>
            </div>
            <div className="simulation-banner-stat">
              <span>{t('sentEvents')}</span>
              <strong>{number(data.sent_events)}</strong>
            </div>
            <div className="simulation-banner-stat">
              <span>{t('lastSeen')}</span>
              <strong className="smaller-value">
                {data.last_seen_at
                  ? date(data.last_seen_at, {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })
                  : '—'}
              </strong>
            </div>
          </section>
          {!recentlySeen && (
            <Notice tone="warning" icon={Radio}>
              {t('simulatorUnavailable')}
            </Notice>
          )}
          <form className="simulation-layout" onSubmit={submit}>
            <section className="panel scenario-panel">
              <fieldset disabled={pending}>
                <legend className="sr-only">{t('scenario')}</legend>
                <SectionHeading title={t('scenario')} description={t('scenarioDescription')} />
                <div className="scenario-list">
                  {scenarios.map(({ id, icon: Icon }) => (
                    <label
                      key={id}
                      className={'scenario-option' + (draft.scenario === id ? ' is-selected' : '')}
                    >
                      <input
                        type="radio"
                        name="scenario"
                        value={id}
                        checked={draft.scenario === id}
                        onChange={() => update({ scenario: id })}
                      />
                      <span className="scenario-icon">
                        <Icon size={23} strokeWidth={1.5} aria-hidden="true" />
                      </span>
                      <span className="scenario-copy">
                        <strong>{t(('scenario_' + id) as TranslationKey)}</strong>
                        <span>{t(('scenario_' + id + '_description') as TranslationKey)}</span>
                      </span>
                      <span className="scenario-check" aria-hidden="true">
                        {draft.scenario === id && <Check size={13} strokeWidth={2.4} />}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </section>
            <div className="simulation-settings-column">
              <section className="panel settings-panel">
                <SectionHeading title={t('simulationSettings')} />
                <fieldset className="form-stack" disabled={pending}>
                  <label className="field">
                    <span>{t('seed')}</span>
                    <input
                      type="number"
                      min="0"
                      max="2147483647"
                      step="1"
                      inputMode="numeric"
                      required
                      value={draft.seed}
                      onChange={(event) => update({ seed: event.target.value })}
                    />
                    <small>{t('seedHint')}</small>
                  </label>
                  <label className="field">
                    <span>{t('deliveryInterval')}</span>
                    <input
                      type="number"
                      min="100"
                      max="10000"
                      step="1"
                      inputMode="numeric"
                      required
                      value={draft.interval}
                      onChange={(event) => update({ interval: event.target.value })}
                    />
                    <small>{t('intervalHint')}</small>
                  </label>
                </fieldset>
                <Notice>{t('nextRaceNotice')}</Notice>
                {validationError && <InlineError error={validationError} />}
                {saveMutation.error && <InlineError error={saveMutation.error} />}
                <div className="simulation-save">
                  <button
                    type="submit"
                    className="button button-primary button-full"
                    disabled={pending || !dirty}
                  >
                    <Save size={16} aria-hidden="true" />
                    {t(saveMutation.isPending ? 'saving' : 'save')}
                  </button>
                  {dirty && (
                    <>
                      <span className="unsaved-label">{t('unsavedChanges')}</span>
                      <button
                        type="button"
                        className="button button-ghost button-small"
                        disabled={pending}
                        onClick={() => {
                          setDraft(draftFrom(data));
                          setDirty(false);
                          setValidationError('');
                        }}
                      >
                        {t('resetChanges')}
                      </button>
                    </>
                  )}
                </div>
              </section>
              <section className="panel current-simulation-race">
                <span className="small-label">{t('currentRace')}</span>
                {data.current_race_id ? (
                  <Link to={raceHref(data.current_race_id)}>
                    <strong className="mono">{data.current_race_id}</strong>
                    <ArrowUpRight size={19} aria-hidden="true" />
                  </Link>
                ) : (
                  <p>{t('simulatorNoRace')}</p>
                )}
              </section>
              <section className="trust-note">
                <FlaskConical size={24} strokeWidth={1.4} aria-hidden="true" />
                <h3>{t('simulationTransparency')}</h3>
                <p>{t('simulationTransparencyText')}</p>
              </section>
            </div>
          </form>
        </>
      )}
    </div>
  );
}
