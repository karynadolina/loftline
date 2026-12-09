import type { ProtocolEvent } from '../shared/contracts';
import { compareText } from './canonical';

export type BirdIdentity = {
  id: string;
  ring: string;
  aliases: string[];
  ambiguous: boolean;
};

export type IdentityIndex = {
  byRing: Map<string, BirdIdentity>;
  identities: BirdIdentity[];
};

export function buildIdentities(events: readonly ProtocolEvent[]): IdentityIndex {
  const neighbors = new Map<string, Set<string>>();
  const successors = new Map<string, Set<string>>();
  const predecessors = new Map<string, Set<string>>();
  const addRing = (ring: string) => {
    if (!neighbors.has(ring)) {
      neighbors.set(ring, new Set());
      successors.set(ring, new Set());
      predecessors.set(ring, new Set());
    }
  };

  for (const event of events) {
    if (event.type === 'race') {
      event.entries.forEach((entry) => addRing(entry.ring));
    } else if (event.type === 'arrival') {
      addRing(event.ring);
    } else if (event.type === 'ring_replaced') {
      addRing(event.old_ring);
      addRing(event.new_ring);
      neighbors.get(event.old_ring)?.add(event.new_ring);
      neighbors.get(event.new_ring)?.add(event.old_ring);
      successors.get(event.old_ring)?.add(event.new_ring);
      predecessors.get(event.new_ring)?.add(event.old_ring);
    }
  }

  const byRing = new Map<string, BirdIdentity>();
  const identities: BirdIdentity[] = [];
  const visited = new Set<string>();
  for (const origin of [...neighbors.keys()].sort(compareText)) {
    if (visited.has(origin)) continue;
    const pending = [origin];
    const aliases: string[] = [];
    while (pending.length > 0) {
      const ring = pending.pop();
      if (ring === undefined || visited.has(ring)) continue;
      visited.add(ring);
      aliases.push(ring);
      for (const neighbor of neighbors.get(ring) ?? []) pending.push(neighbor);
    }
    aliases.sort(compareText);
    const id = aliases[0];
    if (id === undefined) continue;
    const endpoints = aliases.filter((ring) => successors.get(ring)?.size === 0);
    const edgeCount = aliases.reduce((total, ring) => total + (successors.get(ring)?.size ?? 0), 0);
    const ambiguous =
      edgeCount !== aliases.length - 1 ||
      endpoints.length !== 1 ||
      aliases.some(
        (ring) => (successors.get(ring)?.size ?? 0) > 1 || (predecessors.get(ring)?.size ?? 0) > 1,
      );
    const identity: BirdIdentity = {
      id,
      ring: ambiguous ? id : (endpoints[0] ?? id),
      aliases,
      ambiguous,
    };
    identities.push(identity);
    aliases.forEach((ring) => byRing.set(ring, identity));
  }

  return { byRing, identities };
}
