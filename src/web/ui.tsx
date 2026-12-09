import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bird,
  Check,
  CheckCircle2,
  Clock3,
  Flag,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  TimerReset,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { EventType, ProtocolEvent, StoredEvent } from '../shared/contracts';
import { errorKey } from './api';
import { useI18n, type TranslationKey } from './i18n';

export function PageHeading({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="page-description">{description}</p>
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </header>
  );
}

export function SectionHeading({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}

export function StatusBadge({ status, dot = true }: { status: string; dot?: boolean }) {
  const { t } = useI18n();
  const tone = ['counted', 'arrived', 'synchronized', 'finished'].includes(status)
    ? 'success'
    : ['live'].includes(status)
      ? 'live'
      : ['awaiting_clock_check', 'awaiting_check', 'ambiguous_identity'].includes(status)
        ? 'warning'
        : ['conflicting_clock_checks', 'conflicting_checks', 'invalid_duration'].includes(status)
          ? 'danger'
          : 'neutral';
  return (
    <span className={'status-badge status-' + tone}>
      {dot && <span className="status-dot" aria-hidden="true" />}
      {t(('status_' + status) as TranslationKey)}
    </span>
  );
}

export function StatCard({
  label,
  value,
  icon: Icon,
  footnote,
  accent = false,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
  footnote?: ReactNode;
  accent?: boolean;
}) {
  return (
    <article className={'stat-card' + (accent ? ' stat-accent' : '')}>
      <div className="stat-top">
        <span>{label}</span>
        <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
      </div>
      <strong className="stat-value">{value}</strong>
      {footnote && <div className="stat-footnote">{footnote}</div>}
    </article>
  );
}

export function EmptyState({
  title,
  description,
  icon: Icon = Bird,
  children,
  compact = false,
}: {
  title: string;
  description: string;
  icon?: LucideIcon;
  children?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={'empty-state' + (compact ? ' empty-compact' : '')}>
      <div className="empty-icon">
        <Icon size={30} strokeWidth={1.3} aria-hidden="true" />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}

export function LoadingState({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={'loading-state' + (compact ? ' loading-compact' : '')} role="status">
      <div className="loading-mark">
        <Bird size={26} strokeWidth={1.5} />
      </div>
      <p>{t('loadingData')}</p>
      <div className="skeleton-grid" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="panel">
      <EmptyState title={t('errorTitle')} description={t(errorKey(error))} icon={AlertCircle}>
        <button className="button button-primary" onClick={retry}>
          <RefreshCw size={16} aria-hidden="true" />
          {t('tryAgain')}
        </button>
      </EmptyState>
    </div>
  );
}

export function InlineError({ error }: { error: unknown }) {
  const { t } = useI18n();
  return (
    <div className="notice notice-danger" role="alert">
      <AlertCircle size={18} aria-hidden="true" />
      <span>{typeof error === 'string' ? error : t(errorKey(error))}</span>
    </div>
  );
}

export function RefreshNotice({ show }: { show: boolean }) {
  const { t } = useI18n();
  if (!show) return null;
  return (
    <div className="notice notice-warning" role="status">
      <Radio size={17} aria-hidden="true" />
      <span>{t('refreshError')}</span>
    </div>
  );
}

export function Notice({
  children,
  tone = 'info',
  icon: Icon = ShieldCheck,
}: {
  children: ReactNode;
  tone?: 'info' | 'warning' | 'danger';
  icon?: LucideIcon;
}) {
  return (
    <div className={'notice notice-' + tone}>
      <Icon size={18} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

export function Modal({
  title,
  description,
  children,
  onClose,
  wide = false,
  busy = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  busy?: boolean;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const descriptionId = useId();
  const reference = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = reference.current;
    const opener =
      document.activeElement instanceof HTMLElement && !dialog?.contains(document.activeElement)
        ? document.activeElement
        : null;
    dialog?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      dialog?.close();
      document.body.style.overflow = previous;
      const target = opener?.isConnected ? opener : document.getElementById('main-content');
      target?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={reference}
      className={'modal' + (wide ? ' modal-wide' : '')}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (busy || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onClose();
      }}
    >
      <div className="modal-heading">
        <div>
          <h2 id={titleId}>{title}</h2>
          {description && <p id={descriptionId}>{description}</p>}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={t('close')}
          onClick={onClose}
          disabled={busy}
        >
          <X size={20} />
        </button>
      </div>
      <div className="modal-content">{children}</div>
    </dialog>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  id?: string;
}) {
  return (
    <div className="search-input">
      <Search size={17} aria-hidden="true" />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
    </div>
  );
}

export function Progress({
  value,
  max,
  label,
  light = false,
}: {
  value: number;
  max: number;
  label: string;
  light?: boolean;
}) {
  const percentage = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      className={'progress-track' + (light ? ' progress-light' : '')}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max || 1}
      aria-valuenow={value}
      aria-label={label}
    >
      <span style={{ width: percentage + '%' }} />
    </div>
  );
}

const eventIcons: Record<EventType, LucideIcon> = {
  race: Flag,
  arrival: Bird,
  power_on: Zap,
  clock_check: Clock3,
  ring_replaced: RefreshCw,
};

export function EventIcon({ type }: { type: EventType }) {
  const Icon = eventIcons[type];
  return (
    <span className={'event-icon event-icon-' + type}>
      <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
    </span>
  );
}

export function EventSubject({ event }: { event: ProtocolEvent }) {
  const { t } = useI18n();
  switch (event.type) {
    case 'race':
      return <>{t('raceEventSummary', { count: event.entries.length, race: event.race_id })}</>;
    case 'arrival':
      return (
        <>
          <span className="mono">{event.ring}</span>
          <span className="dot-separator">·</span>
          {event.timer_id}
        </>
      );
    case 'power_on':
      return (
        <>
          {event.timer_id}
          <span className="dot-separator">·</span>#{event.seq}
        </>
      );
    case 'clock_check':
      return (
        <>
          {event.timer_id}
          <span className="dot-separator">·</span>#{event.seq}
        </>
      );
    case 'ring_replaced':
      return (
        <>
          <span className="mono">{event.old_ring}</span>
          <ArrowRight size={13} aria-hidden="true" />
          <span className="mono">{event.new_ring}</span>
        </>
      );
  }
}

export function RecentEvents({ events }: { events: StoredEvent[] }) {
  const { t, date } = useI18n();
  if (!events.length)
    return (
      <EmptyState compact title={t('noEvents')} description={t('noEventsText')} icon={Radio} />
    );
  return (
    <div className="recent-events">
      {events.map((item) => (
        <Link to="/activity" className="recent-event" key={item.id}>
          <EventIcon type={item.event.type} />
          <div className="event-content">
            <strong>{t(('event_' + item.event.type) as TranslationKey)}</strong>
            <span className="event-subject">
              <EventSubject event={item.event} />
            </span>
          </div>
          <time dateTime={item.received_at}>
            {date(item.received_at, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </time>
        </Link>
      ))}
    </div>
  );
}

type Notification = { message: string; tone: 'success' | 'error'; id: number };
const NotificationContext = createContext<
  ((message: string, tone?: 'success' | 'error') => void) | null
>(null);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [notification, setNotification] = useState<Notification | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timeout.current) clearTimeout(timeout.current);
    },
    [],
  );
  const notify = (message: string, tone: 'success' | 'error' = 'success') => {
    if (timeout.current) clearTimeout(timeout.current);
    setNotification({ message, tone, id: Date.now() });
    timeout.current = setTimeout(() => setNotification(null), 6000);
  };
  return (
    <NotificationContext.Provider value={notify}>
      {children}
      <div className="toast-region" aria-live="polite" aria-atomic="true">
        {notification && (
          <div className={'toast toast-' + notification.tone} key={notification.id}>
            {notification.tone === 'success' ? (
              <CheckCircle2 size={19} aria-hidden="true" />
            ) : (
              <AlertCircle size={19} aria-hidden="true" />
            )}
            <span>{notification.message}</span>
            <button
              type="button"
              className="icon-button"
              onClick={() => setNotification(null)}
              aria-label={t('close')}
            >
              <X size={17} />
            </button>
          </div>
        )}
      </div>
    </NotificationContext.Provider>
  );
}

export function useNotify() {
  const notify = useContext(NotificationContext);
  if (!notify) throw new Error('NotificationProvider is required');
  return notify;
}

export function DataPair({
  label,
  children,
  mono = false,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="data-pair">
      <dt>{label}</dt>
      <dd className={mono ? 'mono' : undefined}>{children}</dd>
    </div>
  );
}

export function VerifiedMark() {
  return (
    <span className="verified-mark" aria-hidden="true">
      <Check size={12} strokeWidth={2.5} />
    </span>
  );
}

export const timerStatusIcons = {
  synchronized: ShieldCheck,
  awaiting_check: TimerReset,
  conflicting_checks: AlertCircle,
};
