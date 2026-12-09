import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Clock3, Eye, RefreshCw, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { parseInstant } from '../domain/time';
import type {
  ClockCheckEvent,
  PowerOnEvent,
  ReviewActionPreview,
  ReviewActionProblem,
  ReviewIssue,
  RingReplacedEvent,
} from '../shared/contracts';
import { RequestError, request } from './api';
import { useI18n, type TranslationKey } from './i18n';
import { eventJournalHref } from './routes';
import { InlineError, Modal, Notice, useNotify } from './ui';

type ReviewEvent = ClockCheckEvent | RingReplacedEvent | PowerOnEvent;

const problemKeys: Record<ReviewActionProblem, TranslationKey> = {
  event_conflict: 'reviewProblemEventConflict',
  ambiguous_identity: 'reviewProblemAmbiguousIdentity',
  duplicate_registration: 'reviewProblemDuplicateRegistration',
  unknown_timer: 'reviewProblemUnknownTimer',
  conflicting_clock_checks: 'reviewProblemConflictingClock',
  invalid_clock_order: 'reviewProblemInvalidClockOrder',
};

function eventFields(event: ReviewEvent) {
  return event.type === 'ring_replaced'
    ? { old_ring: event.old_ring, new_ring: event.new_ring }
    : event.type === 'clock_check'
      ? { timer_id: event.timer_id, seq: event.seq, clock: event.clock, true_time: event.true_time }
      : { timer_id: event.timer_id, seq: event.seq, clock: event.clock };
}

function validReviewTimestamp(value: string): boolean {
  if (value.length > 35) return false;
  try {
    parseInstant(value);
    return true;
  } catch {
    return false;
  }
}

function useReviewedAction(endpoint: string, successKey: TranslationKey, onClose: () => void) {
  const { t } = useI18n();
  const client = useQueryClient();
  const notify = useNotify();
  const [preview, setPreview] = useState<ReviewActionPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const commit = useMutation({
    mutationFn: (checked: ReviewActionPreview) =>
      request(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          ...eventFields(checked.event),
          preview_token: checked.preview_token,
        }),
      }),
    onSuccess: () => {
      void client.invalidateQueries();
      notify(t(successKey));
      onClose();
    },
    onError: (error) => {
      if (error instanceof RequestError && error.code === 'review_changed') {
        setPreview(null);
        setConfirmed(false);
      }
    },
  });
  const prepare = useMutation({
    mutationFn: (event: ReviewEvent) =>
      request<ReviewActionPreview>(endpoint + '/preview', {
        method: 'POST',
        body: JSON.stringify(eventFields(event)),
      }),
    onSuccess: (result) => {
      setPreview(result);
      setConfirmed(false);
      commit.reset();
    },
  });
  const changed = () => {
    setPreview(null);
    setConfirmed(false);
    prepare.reset();
    commit.reset();
  };
  const submit = (event: ReviewEvent) => {
    if (preview) {
      if (preview.can_apply && confirmed) commit.mutate(preview);
    } else {
      commit.reset();
      prepare.mutate(event);
    }
  };
  return {
    preview,
    confirmed,
    setConfirmed,
    changed,
    submit,
    refresh: () => {
      if (preview) {
        setConfirmed(false);
        commit.reset();
        prepare.mutate(preview.event);
      }
    },
    busy: prepare.isPending || commit.isPending,
    preparing: prepare.isPending,
    saving: commit.isPending,
    error: prepare.error ?? commit.error,
  };
}

function ImpactPreview({ preview }: { preview: ReviewActionPreview }) {
  const { t, number } = useI18n();
  const metrics = [
    { key: 'affected_entries', label: 'reviewPreviewUnresolved' },
    { key: 'unknown_rings', label: 'reviewPreviewUnknown' },
    { key: 'observations', label: 'reviewObservations' },
  ] as const;
  return (
    <section className="review-preview" aria-label={t('reviewPreviewTitle')}>
      <h3>{t('reviewPreviewTitle')}</h3>
      <dl className="review-preview-metrics">
        {metrics.map(({ key, label }) => (
          <div className="review-preview-metric" key={key}>
            <dt>{t(label)}</dt>
            <dd>
              <span aria-label={t('reviewPreviewBefore')}>
                {number(preview.impact.before[key])}
              </span>
              <ArrowRight size={15} aria-hidden="true" />
              <strong aria-label={t('reviewPreviewAfter')}>
                {number(preview.impact.after[key])}
              </strong>
            </dd>
          </div>
        ))}
      </dl>
      <p className="body-note">
        {t('reviewPreviewCounts', {
          resolved: preview.impact.resolved_issues,
          created: preview.impact.new_issues,
          improved: preview.impact.improved_entries,
          changed: preview.impact.changed_results,
        })}
      </p>
      {preview.impact.affected_races.length > 0 && (
        <div>
          <h4 className="subsection-title">{t('reviewPreviewRaceChanges')}</h4>
          <div className="review-race-links">
            {preview.impact.affected_races.map((raceId) => (
              <Link
                key={raceId}
                to={eventJournalHref({ race_id: raceId })}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={raceId + ' · ' + t('reviewInspectJournal')}
              >
                {raceId}
              </Link>
            ))}
          </div>
        </div>
      )}
      {preview.duplicate && <Notice>{t('reviewPreviewDuplicate')}</Notice>}
      {!preview.duplicate &&
        preview.impact.changed_results === 0 &&
        preview.impact.resolved_issues === 0 && (
          <p className="body-note">{t('reviewPreviewNoChange')}</p>
        )}
      {!preview.can_apply && (
        <Notice tone="danger">
          <strong>{t('reviewPreviewBlocked')}</strong>
          <ul className="review-problem-list">
            {preview.problems.map((problem) => (
              <li key={problem}>{t(problemKeys[problem])}</li>
            ))}
          </ul>
        </Notice>
      )}
    </section>
  );
}

function ReviewFormFooter({
  action,
  confirmKey,
  onClose,
}: {
  action: ReturnType<typeof useReviewedAction>;
  confirmKey: TranslationKey;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="form-footer review-form-footer">
      <button
        type="button"
        className="button button-secondary"
        disabled={action.busy}
        onClick={onClose}
      >
        {t('cancel')}
      </button>
      {action.preview && (
        <button
          type="button"
          className="button button-secondary"
          disabled={action.busy}
          onClick={action.refresh}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t('reviewPreviewRefresh')}
        </button>
      )}
      <button
        type="submit"
        className="button button-primary"
        disabled={
          action.busy || Boolean(action.preview && (!action.preview.can_apply || !action.confirmed))
        }
      >
        {action.preview ? (
          <Check size={16} aria-hidden="true" />
        ) : (
          <Eye size={16} aria-hidden="true" />
        )}
        {t(
          action.saving
            ? 'saving'
            : action.preparing
              ? 'reviewPreviewing'
              : action.preview
                ? confirmKey
                : 'reviewPreview',
        )}
      </button>
    </div>
  );
}

export function RingReplacementModal({
  rings,
  onClose,
  initialOldRing = '',
  initialNewRing = '',
}: {
  rings: string[];
  onClose: () => void;
  initialOldRing?: string;
  initialNewRing?: string;
}) {
  const { t } = useI18n();
  const listId = useId();
  const [oldRing, setOldRing] = useState(initialOldRing);
  const [newRing, setNewRing] = useState(initialNewRing);
  const [validationError, setValidationError] = useState('');
  const action = useReviewedAction('/api/ring-replacements', 'replacementSaved', onClose);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setValidationError('');
    if (!oldRing || !newRing) return setValidationError(t('requiredFields'));
    if (oldRing === newRing) return setValidationError(t('ringsMustDiffer'));
    action.submit({ type: 'ring_replaced', old_ring: oldRing, new_ring: newRing });
  };
  return (
    <Modal
      wide
      title={t('ringReplacementTitle')}
      description={t('ringReplacementDescription')}
      busy={action.busy}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={submit}>
        <fieldset disabled={action.busy} className="ring-replacement-fields">
          <label className="field">
            <span>{t('oldRing')}</span>
            <input
              required
              autoFocus
              list={listId}
              className="mono"
              value={oldRing}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => {
                setOldRing(event.target.value);
                setValidationError('');
                action.changed();
              }}
            />
            <datalist id={listId}>
              {rings.map((ring) => (
                <option value={ring} key={ring} />
              ))}
            </datalist>
          </label>
          <ArrowRight className="ring-change-arrow" size={22} aria-hidden="true" />
          <label className="field">
            <span>{t('newRing')}</span>
            <input
              required
              className="mono"
              value={newRing}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => {
                setNewRing(event.target.value);
                setValidationError('');
                action.changed();
              }}
            />
          </label>
        </fieldset>
        <Notice tone="warning">{t('reviewReplacementRisk')}</Notice>
        {action.preview && <ImpactPreview preview={action.preview} />}
        {action.preview?.can_apply && (
          <label className="review-confirmation">
            <input
              type="checkbox"
              checked={action.confirmed}
              disabled={action.busy}
              onChange={(event) => action.setConfirmed(event.target.checked)}
            />
            <span>{t('reviewReplacementConfirmation')}</span>
          </label>
        )}
        {validationError && <InlineError error={validationError} />}
        {action.error && <InlineError error={action.error} />}
        <ReviewFormFooter action={action} confirmKey="reviewConfirmReplacement" onClose={onClose} />
      </form>
    </Modal>
  );
}

export function ClockCheckModal({ issue, onClose }: { issue: ReviewIssue; onClose: () => void }) {
  const { t } = useI18n();
  const fieldId = useId();
  const [sequence, setSequence] = useState('');
  const [clock, setClock] = useState('');
  const [reference, setReference] = useState('');
  const [validationError, setValidationError] = useState('');
  const action = useReviewedAction('/api/clock-checks', 'reviewClockSaved', onClose);
  const timer = issue.timer;
  if (!timer) return null;
  const changed = () => {
    setValidationError('');
    action.changed();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setValidationError('');
    const seq = Number(sequence);
    if (
      !sequence ||
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      !validReviewTimestamp(clock) ||
      !validReviewTimestamp(reference)
    )
      return setValidationError(t('reviewInvalidClock'));
    action.submit({
      type: 'clock_check',
      timer_id: timer.timer_id,
      seq,
      clock,
      true_time: reference,
    });
  };
  return (
    <Modal
      wide
      title={t('reviewClockTitle')}
      description={t('reviewClockDescription')}
      busy={action.busy}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={submit}>
        <div className="review-form-context">
          <Clock3 size={18} aria-hidden="true" />
          <strong className="mono">{timer.timer_id}</strong>
          <span>
            {timer.start_seq === null
              ? t('initialInterval')
              : t('fromSequence', { seq: timer.start_seq })}{' '}
            ·{' '}
            {timer.end_seq === null
              ? t('openInterval')
              : t('throughSequence', { seq: timer.end_seq })}
          </span>
        </div>
        <fieldset className="form-grid" disabled={action.busy}>
          <label className="field field-full">
            <span id={fieldId + '-sequence-label'}>{t('reviewClockSequence')}</span>
            <input
              autoFocus
              required
              type="number"
              inputMode="numeric"
              min={timer.start_seq === null ? 0 : timer.start_seq + 1}
              max={timer.end_seq ?? Number.MAX_SAFE_INTEGER}
              step="1"
              aria-labelledby={fieldId + '-sequence-label'}
              aria-describedby={fieldId + '-sequence-hint'}
              value={sequence}
              onChange={(event) => {
                setSequence(event.target.value);
                changed();
              }}
            />
            <small id={fieldId + '-sequence-hint'}>{t('reviewClockSequenceHint')}</small>
          </label>
          <label className="field">
            <span id={fieldId + '-clock-label'}>{t('reviewClockReading')}</span>
            <input
              required
              className="mono"
              maxLength={35}
              aria-labelledby={fieldId + '-clock-label'}
              aria-describedby={fieldId + '-clock-hint'}
              value={clock}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setClock(event.target.value);
                changed();
              }}
            />
            <small id={fieldId + '-clock-hint'}>{t('reviewClockUtcHint')}</small>
          </label>
          <label className="field">
            <span id={fieldId + '-reference-label'}>{t('reviewClockReference')}</span>
            <input
              required
              className="mono"
              maxLength={35}
              aria-labelledby={fieldId + '-reference-label'}
              aria-describedby={fieldId + '-reference-hint'}
              value={reference}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setReference(event.target.value);
                changed();
              }}
            />
            <small id={fieldId + '-reference-hint'}>{t('reviewClockUtcHint')}</small>
          </label>
        </fieldset>
        {action.preview && <ImpactPreview preview={action.preview} />}
        {action.preview?.can_apply && (
          <label className="review-confirmation">
            <input
              type="checkbox"
              checked={action.confirmed}
              disabled={action.busy}
              onChange={(event) => action.setConfirmed(event.target.checked)}
            />
            <span>{t('reviewClockConfirmation')}</span>
          </label>
        )}
        {validationError && <InlineError error={validationError} />}
        {action.error && <InlineError error={action.error} />}
        <ReviewFormFooter action={action} confirmKey="reviewConfirmClock" onClose={onClose} />
      </form>
    </Modal>
  );
}

export function PowerOnModal({ issue, onClose }: { issue: ReviewIssue; onClose: () => void }) {
  const { t } = useI18n();
  const fieldId = useId();
  const [sequence, setSequence] = useState('');
  const [clock, setClock] = useState('');
  const [validationError, setValidationError] = useState('');
  const action = useReviewedAction('/api/power-ons', 'reviewRestartSaved', onClose);
  const timer = issue.timer;
  if (!timer) return null;
  const changed = () => {
    setValidationError('');
    action.changed();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setValidationError('');
    const seq = Number(sequence);
    if (!sequence || !Number.isSafeInteger(seq) || seq < 0 || !validReviewTimestamp(clock))
      return setValidationError(t('reviewInvalidRestart'));
    action.submit({ type: 'power_on', timer_id: timer.timer_id, seq, clock });
  };
  return (
    <Modal
      wide
      title={t('reviewRestartTitle')}
      description={t('reviewRestartDescription')}
      busy={action.busy}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={submit}>
        <div className="review-form-context">
          <Zap size={18} aria-hidden="true" />
          <strong className="mono">{timer.timer_id}</strong>
          <span>
            {timer.start_seq === null
              ? t('initialInterval')
              : t('fromSequence', { seq: timer.start_seq })}{' '}
            ·{' '}
            {timer.end_seq === null
              ? t('openInterval')
              : t('throughSequence', { seq: timer.end_seq })}
          </span>
        </div>
        <fieldset className="form-grid" disabled={action.busy}>
          <label className="field">
            <span id={fieldId + '-sequence-label'}>{t('reviewRestartSequence')}</span>
            <input
              autoFocus
              required
              type="number"
              inputMode="numeric"
              min={timer.start_seq === null ? 0 : timer.start_seq + 1}
              max={timer.end_seq ?? Number.MAX_SAFE_INTEGER}
              step="1"
              aria-labelledby={fieldId + '-sequence-label'}
              aria-describedby={fieldId + '-sequence-hint'}
              value={sequence}
              onChange={(event) => {
                setSequence(event.target.value);
                changed();
              }}
            />
            <small id={fieldId + '-sequence-hint'}>{t('reviewRestartSequenceHint')}</small>
          </label>
          <label className="field">
            <span id={fieldId + '-clock-label'}>{t('reviewRestartClock')}</span>
            <input
              required
              className="mono"
              maxLength={35}
              aria-labelledby={fieldId + '-clock-label'}
              aria-describedby={fieldId + '-clock-hint'}
              value={clock}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setClock(event.target.value);
                changed();
              }}
            />
            <small id={fieldId + '-clock-hint'}>{t('reviewClockUtcHint')}</small>
          </label>
        </fieldset>
        <Notice>{t('reviewRestartEvidenceNote')}</Notice>
        {action.preview && <ImpactPreview preview={action.preview} />}
        {action.preview?.can_apply && (
          <label className="review-confirmation">
            <input
              type="checkbox"
              checked={action.confirmed}
              disabled={action.busy}
              onChange={(event) => action.setConfirmed(event.target.checked)}
            />
            <span>{t('reviewRestartConfirmation')}</span>
          </label>
        )}
        {validationError && <InlineError error={validationError} />}
        {action.error && <InlineError error={action.error} />}
        <ReviewFormFooter action={action} confirmKey="reviewConfirmRestart" onClose={onClose} />
      </form>
    </Modal>
  );
}
