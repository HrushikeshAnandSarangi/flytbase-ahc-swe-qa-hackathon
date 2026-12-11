import type { ParticipantRole } from '@cockpit/protocol';
import { safeStorageGet, safeStorageRemove, safeStorageSet } from './outbox';

export interface StoredIdentity {
  incidentId: string;
  participantId: string;
  participantKey: string;
  name: string;
  joinToken: string;
}

export function saveIdentity(identity: StoredIdentity): void {
  safeStorageSet(`lir.identity.${identity.incidentId}`, JSON.stringify(identity));
  safeStorageSet(`lir.token.${identity.joinToken}`, identity.incidentId);
}

export function loadIdentityForToken(joinToken: string): StoredIdentity | null {
  const incidentId = safeStorageGet(`lir.token.${joinToken}`);
  if (!incidentId) return null;
  const raw = safeStorageGet(`lir.identity.${incidentId}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredIdentity;
    if (!parsed?.participantId || !parsed?.participantKey) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearIdentityForToken(joinToken: string): void {
  const incidentId = safeStorageGet(`lir.token.${joinToken}`);
  if (incidentId) {
    safeStorageRemove(`lir.identity.${incidentId}`);
  }
  safeStorageRemove(`lir.token.${joinToken}`);
}

export function loadIdentityForIncident(incidentId: string): StoredIdentity | null {
  const raw = safeStorageGet(`lir.identity.${incidentId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredIdentity;
  } catch {
    return null;
  }
}

export function saveReviewKey(incidentId: string, reviewKey: string): void {
  safeStorageSet(`lir.review.${incidentId}`, reviewKey);
}

export function loadReviewKey(incidentId: string): string | null {
  return safeStorageGet(`lir.review.${incidentId}`);
}

export interface LastProfile {
  name: string;
  org: string;
  role: ParticipantRole;
}

export function saveLastProfile(profile: LastProfile): void {
  safeStorageSet('lir.lastProfile', JSON.stringify(profile));
}

export function loadLastProfile(): LastProfile {
  const raw = safeStorageGet('lir.lastProfile');
  if (!raw) return { name: '', org: '', role: 'field' };
  try {
    const p = JSON.parse(raw) as Partial<LastProfile>;
    return {
      name: typeof p.name === 'string' ? p.name : '',
      org: typeof p.org === 'string' ? p.org : '',
      role: p.role === 'operator' || p.role === 'remote' || p.role === 'field' ? p.role : 'field',
    };
  } catch {
    return { name: '', org: '', role: 'field' };
  }
}
