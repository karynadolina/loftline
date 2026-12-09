import { useQuery } from '@tanstack/react-query';
import type {
  ApiError,
  Overview,
  RaceDetail,
  ReviewQueue,
  SimulationSettings,
} from '../shared/contracts';
import type { TranslationKey } from './i18n';
import { raceApiHref } from './routes';

export class RequestError extends Error {
  status: number;
  code: string | null;
  details: unknown;
  constructor(status: number, message: string, code: string | null = null, details?: unknown) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const externalSignal = options?.signal;
  let timedOut = false;
  const abort = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) abort();
  else externalSignal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15000);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
        ...options?.headers,
      },
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as ApiError | null;
      throw new RequestError(
        response.status,
        body?.message ?? 'Request failed',
        body?.error ?? null,
        body?.details,
      );
    }
    return (await response.json()) as T;
  } catch (error) {
    if (timedOut) throw new RequestError(0, 'Request timed out', 'request_timeout');
    if (externalSignal?.aborted || error instanceof RequestError) throw error;
    throw new RequestError(0, 'Network request failed');
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', abort);
  }
}

export function errorKey(error: unknown): TranslationKey {
  if (!(error instanceof RequestError)) return 'errorUnknown';
  if (error.code === 'request_timeout') return 'errorTimeout';
  if (error.code === 'review_changed') return 'reviewPreviewStale';
  if (error.code === 'review_action_conflict') return 'reviewPreviewBlocked';
  if (error.status === 0) return 'errorNetwork';
  if (error.status === 409) return 'errorConflict';
  if (error.status === 400 || error.status === 422) return 'errorValidation';
  if (error.status === 404) return 'errorNotFound';
  return 'errorUnknown';
}

export function useOverview() {
  return useQuery({
    queryKey: ['overview'],
    queryFn: ({ signal }) => request<Overview>('/api/overview', { signal }),
    refetchInterval: 2500,
    staleTime: 1500,
  });
}

export function useRace(raceId: string) {
  return useQuery({
    queryKey: ['race', raceId],
    queryFn: ({ signal }) => request<RaceDetail>(raceApiHref(raceId), { signal }),
    enabled: raceId.length > 0,
    refetchInterval: 2500,
    staleTime: 1500,
  });
}

export function useSimulation() {
  return useQuery({
    queryKey: ['simulation'],
    queryFn: ({ signal }) => request<SimulationSettings>('/api/simulation', { signal }),
    refetchInterval: 2500,
    staleTime: 1500,
  });
}

export function useReview() {
  return useQuery({
    queryKey: ['review'],
    queryFn: ({ signal }) => request<ReviewQueue>('/api/review', { signal }),
    refetchInterval: 2500,
    staleTime: 1500,
  });
}
