import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bird, Plus, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { parseInstant } from '../domain/time';
import type { RaceEvent } from '../shared/contracts';
import { RequestError, request } from './api';
import { useI18n } from './i18n';
import { raceApiHref, raceHref } from './routes';
import { resolveLocalRelease } from './release-time';
import { InlineError, Modal, useNotify } from './ui';

type EntryInput = { id: string; ring: string; loft: string; distance: string };

function creationError(error: unknown, t: ReturnType<typeof useI18n>['t']): unknown {
  if (!(error instanceof RequestError) || error.code !== 'race_registration_conflict') return error;
  if (Array.isArray(error.details)) {
    for (const detail of error.details as unknown[]) {
      if (
        !detail ||
        typeof detail !== 'object' ||
        !('code' in detail) ||
        !('rings' in detail) ||
        !Array.isArray(detail.rings)
      )
        continue;
      const rings = detail.rings.filter((ring): ring is string => typeof ring === 'string');
      if (detail.code === 'duplicate_registration' && rings[0] && rings[1])
        return t('reviewDuplicateEntry', { first: rings[0], second: rings[1] });
      if (detail.code === 'ambiguous_identity' && rings[0])
        return t('reviewAmbiguousEntry', { ring: rings[0] });
    }
  }
  return t('reviewRegistrationConflict');
}

function entry(): EntryInput {
  return { id: crypto.randomUUID(), ring: '', loft: '', distance: '' };
}

function initialRelease() {
  const date = new Date(Date.now() + 15 * 60 * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function CreateRaceModal({
  onClose,
  initialRaceId,
}: {
  onClose: () => void;
  initialRaceId?: string;
}) {
  const { t } = useI18n();
  const releaseFieldId = useId();
  const releaseFormatId = useId();
  const notify = useNotify();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [raceId, setRaceId] = useState(
    () => initialRaceId ?? 'race-' + crypto.randomUUID().slice(0, 8),
  );
  const [name, setName] = useState('');
  const [release, setRelease] = useState(() => (initialRaceId ? '' : initialRelease()));
  const [releaseMode, setReleaseMode] = useState<'local' | 'utc'>('local');
  const [releaseUtc, setReleaseUtc] = useState('');
  const [entries, setEntries] = useState<EntryInput[]>(() => [entry()]);
  const [validationError, setValidationError] = useState('');
  const mutation = useMutation({
    mutationFn: async (event: RaceEvent) => {
      await request<{ accepted: true; duplicate: boolean }>('/api/race-registrations', {
        method: 'POST',
        body: JSON.stringify(event),
      });
      let nameSaved = true;
      if (name.trim()) {
        try {
          await request(raceApiHref(event.race_id), {
            method: 'PATCH',
            body: JSON.stringify({ name: name.trim() }),
          });
        } catch {
          nameSaved = false;
        }
      }
      return { raceId: event.race_id, nameSaved };
    },
    onSuccess: ({ raceId: createdId, nameSaved }) => {
      void client.invalidateQueries();
      notify(
        t(nameSaved ? 'raceCreated' : 'raceCreatedNameFailed'),
        nameSaved ? 'success' : 'error',
      );
      onClose();
      navigate(raceHref(createdId));
    },
  });
  const updateEntry = (id: string, field: keyof Omit<EntryInput, 'id'>, value: string) =>
    setEntries((current) =>
      current.map((item) => (item.id === id ? { ...item, [field]: value } : item)),
    );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setValidationError('');
    if (!raceId || entries.some((item) => !item.ring || !item.loft || !item.distance))
      return setValidationError(t('requiredFields'));
    let releaseAt: string;
    if (releaseMode === 'utc') {
      try {
        if (releaseUtc.length > 35) throw new RangeError('Timestamp is too long');
        parseInstant(releaseUtc);
        releaseAt = releaseUtc;
      } catch {
        return setValidationError(t('invalidUtcRelease'));
      }
    } else {
      const resolved = resolveLocalRelease(release);
      if (resolved.status !== 'valid')
        return setValidationError(
          t(resolved.status === 'ambiguous' ? 'ambiguousRelease' : 'invalidLocalRelease'),
        );
      releaseAt = resolved.instant;
    }
    const rings = entries.map((item) => item.ring);
    if (new Set(rings).size !== rings.length) return setValidationError(t('duplicateRing'));
    const distances = Object.create(null) as Record<string, number>;
    for (const item of entries) {
      const distance = Number(item.distance) * 1000;
      if (!Number.isFinite(distance) || distance <= 0)
        return setValidationError(t('invalidDistance'));
      const loft = item.loft;
      if (distances[loft] !== undefined && distances[loft] !== distance)
        return setValidationError(t('differentLoftDistance'));
      Object.defineProperty(distances, loft, {
        value: distance,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    mutation.mutate({
      type: 'race',
      race_id: raceId,
      release_at: releaseAt,
      entries: entries.map((item) => ({ ring: item.ring, loft_id: item.loft })),
      distances_m: distances,
    });
  };
  return (
    <Modal
      wide
      busy={mutation.isPending}
      title={t('newRace')}
      description={t('createRaceDescription')}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <form onSubmit={submit} className="form-stack">
        <fieldset disabled={mutation.isPending}>
          <legend className="form-section-title">{t('raceDetails')}</legend>
          <div className="form-grid">
            <label className="field">
              <span>
                {t('raceName')} <small>({t('optional')})</small>
              </span>
              <input
                autoFocus
                value={name}
                maxLength={120}
                placeholder={t('raceNamePlaceholder')}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="field">
              <span>{t('raceId')}</span>
              <input
                required
                className="mono"
                value={raceId}
                maxLength={200}
                readOnly={Boolean(initialRaceId)}
                onChange={(event) => setRaceId(event.target.value)}
                autoComplete="off"
              />
            </label>
            <label className="field field-full">
              <span id={releaseFormatId}>{t('releaseFormat')}</span>
              <select
                aria-labelledby={releaseFormatId}
                value={releaseMode}
                onChange={(event) => {
                  setReleaseMode(event.target.value === 'utc' ? 'utc' : 'local');
                  setValidationError('');
                }}
              >
                <option value="local">
                  {t('releaseLocalFormat', {
                    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  })}
                </option>
                <option value="utc">{t('releaseUtcFormat')}</option>
              </select>
            </label>
            <label className="field field-full">
              <span id={releaseFieldId + '-label'}>
                {t(releaseMode === 'local' ? 'releaseLocal' : 'releaseUtc')}
              </span>
              <input
                required
                type={releaseMode === 'local' ? 'datetime-local' : 'text'}
                step={releaseMode === 'local' ? '0.001' : undefined}
                maxLength={releaseMode === 'utc' ? 35 : undefined}
                aria-labelledby={releaseFieldId + '-label'}
                aria-describedby={releaseFieldId + '-hint'}
                value={releaseMode === 'local' ? release : releaseUtc}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  if (releaseMode === 'local') setRelease(event.target.value);
                  else setReleaseUtc(event.target.value);
                  setValidationError('');
                }}
              />
              <small id={releaseFieldId + '-hint'}>
                {t(releaseMode === 'local' ? 'localTimeHint' : 'reviewClockUtcHint')}
              </small>
            </label>
          </div>
        </fieldset>
        <fieldset disabled={mutation.isPending} className="entries-fieldset">
          <legend className="form-section-title">{t('raceEntries')}</legend>
          <p className="form-help">{t('entryInstructions')}</p>
          <div className="entry-form-list">
            {entries.map((item, index) => (
              <div className="entry-form-card" key={item.id}>
                <div className="entry-form-title">
                  <span>
                    <Bird size={15} aria-hidden="true" />
                    {t('entryNumber', { number: index + 1 })}
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    disabled={entries.length === 1}
                    aria-label={t('removeEntry', { number: index + 1 })}
                    onClick={() =>
                      setEntries((current) => current.filter((row) => row.id !== item.id))
                    }
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <div className="entry-fields">
                  <label className="field">
                    <span>{t('ring')}</span>
                    <input
                      required
                      className="mono"
                      value={item.ring}
                      maxLength={200}
                      autoComplete="off"
                      onChange={(event) => updateEntry(item.id, 'ring', event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>{t('loftId')}</span>
                    <input
                      required
                      value={item.loft}
                      maxLength={200}
                      autoComplete="off"
                      onChange={(event) => updateEntry(item.id, 'loft', event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>{t('distanceKm')}</span>
                    <input
                      required
                      type="number"
                      inputMode="decimal"
                      min="0.001"
                      step="any"
                      value={item.distance}
                      onChange={(event) => updateEntry(item.id, 'distance', event.target.value)}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="button button-secondary button-full add-entry"
            onClick={() =>
              setEntries((current) => {
                const previous = current.at(-1);
                return [
                  ...current,
                  { ...entry(), loft: previous?.loft ?? '', distance: previous?.distance ?? '' },
                ];
              })
            }
          >
            <Plus size={16} aria-hidden="true" />
            {t('addEntry')}
          </button>
        </fieldset>
        {validationError && <InlineError error={validationError} />}
        {mutation.error && <InlineError error={creationError(mutation.error, t)} />}
        <div className="form-footer">
          <button
            type="button"
            className="button button-secondary"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            {t('cancel')}
          </button>
          <button type="submit" className="button button-primary" disabled={mutation.isPending}>
            <Plus size={16} aria-hidden="true" />
            {t(mutation.isPending ? 'creating' : 'createRace')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export { RingReplacementModal } from './review-forms';
