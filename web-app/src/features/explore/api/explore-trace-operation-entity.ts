/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
import { z } from 'zod';
import { ApiMessageError, apiMessageGet } from '@/core/http/api-message';
import { TraceOperationIncompatibleError } from '../model/explore-trace-operation-error';
export type TraceOperationEntityResolution = {
  resolved: boolean;
  identityValues: Record<string, string[]>;
  serviceFallback: string | null;
};
const canonicalKeys = new Set([
  'service.name',
  'service.namespace',
  'service.version',
  'service.instance.id',
  'deployment.environment.name',
  'host.name',
  'host.id',
  'k8s.namespace.name',
  'k8s.deployment.name',
  'k8s.pod.name',
  'container.name',
  'cloud.provider',
  'cloud.region',
  'cloud.resource_id'
]);
const schema = z.object({
  entity: z.object({
    entity: z.object({ id: z.number().int().positive().safe(), type: z.string(), name: z.string() }),
    identities: z.array(z.object({ identityKey: z.string(), identityValue: z.string() })).nullish()
  })
});
const NO_TRACE_ENTITY: TraceOperationEntityResolution = {
  resolved: false,
  identityValues: {},
  serviceFallback: null
};
export function parseTraceOperationEntity(raw: unknown, entityId: number): TraceOperationEntityResolution {
  const result = schema.safeParse(raw);
  if (!result.success || result.data.entity.entity.id !== entityId) throw new TraceOperationIncompatibleError();
  const { entity, identities } = result.data.entity;
  const identityValues = canonicalIdentityValues(identities ?? [], entityId);
  return {
    resolved: true,
    identityValues,
    serviceFallback: entity.type.trim().toLowerCase() === 'service' ? entity.name.trim() || null : null
  };
}
function canonicalIdentityValues(identities: Array<{ identityKey: string; identityValue: string }>, entityId: number) {
  const identityValues: Record<string, string[]> = { 'hertzbeat.entity_id': [String(entityId)] };
  for (const identity of identities) {
    const key = identity.identityKey.trim(),
      value = identity.identityValue.trim();
    if (!canonicalKeys.has(key) || !value) continue;
    const values = (identityValues[key] ??= []);
    if (!values.includes(value)) values.push(value);
  }
  if (
    Object.keys(identityValues).length > 1 &&
    !identities.some(item => item.identityKey.trim() === 'hertzbeat.entity_id')
  )
    delete identityValues['hertzbeat.entity_id'];
  return identityValues;
}
export async function resolveTraceOperationEntity(entityId: number | null, signal?: AbortSignal) {
  if (entityId === null) return NO_TRACE_ENTITY;
  try {
    const raw = await apiMessageGet(`/api/entities/${entityId}/detail`, { signal: signal ?? null });
    return raw === null ? NO_TRACE_ENTITY : parseTraceOperationEntity(raw, entityId);
  } catch (error) {
    if (error instanceof ApiMessageError && error.status === 404) return NO_TRACE_ENTITY;
    throw error;
  }
}
