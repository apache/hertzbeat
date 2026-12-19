/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
import { z } from 'zod';
import { TRACE_OPERATION_CONTRACT } from '../model/explore-trace-operation';
export const operationIdentity = {
  field: 'span.operationName',
  source: 'physical.span_name',
  normalization: 'identity',
  caseSensitive: true
} as const;
const identity = z
  .object({
    field: z.literal(operationIdentity.field),
    source: z.literal(operationIdentity.source),
    normalization: z.literal('identity'),
    caseSensitive: z.literal(true)
  })
  .strict();
const text = z.string().nullable();
const count = z.number().int().nonnegative().safe();
const map = z.record(
  z.string(),
  z.array(z.string()).refine(v => v.length > 0 && new Set(v).size === v.length)
);
const window = z.object({ start: count.positive(), end: count.positive(), endExclusive: z.boolean() }).strict();
const coverage = z
  .object({ mode: z.literal('bounded'), rowLimit: count.positive(), scannedRows: count, truncated: z.boolean() })
  .strict()
  .refine(v => v.scannedRows <= v.rowLimit && (!v.truncated || v.scannedRows === v.rowLimit));
const effectiveScopeSchema = z
  .object({
    workspaceId: z.string().min(1),
    entityId: count.positive().nullable(),
    entityType: text,
    instance: text,
    collectorId: text,
    endpoint: text,
    entityResolved: z.boolean(),
    identityValues: map,
    serviceName: text,
    serviceNamespace: text,
    environment: text,
    traceId: text,
    spanId: z
      .string()
      .regex(/^[0-9a-f]{16}$/u)
      .optional(),
    errorOnly: z.boolean(),
    resourceIncludes: map,
    resourceExcludes: map,
    attributeIncludes: map,
    attributeExcludes: map,
    operationName: text,
    minDurationNanos: count.nullable(),
    maxDurationNanos: count.nullable(),
    spanScope: z.enum(['all', 'root', 'entrypoint']).nullable(),
    hideInternal: z.boolean()
  })
  .strict();
const selection = identity
  .extend({
    match: z.enum(['include', 'exclude']),
    values: z.array(z.string()).min(1).max(100),
    missingMatches: z.boolean()
  })
  .strict();
export const traceOperationReceiptSchema = z
  .object({
    contract: z.literal(TRACE_OPERATION_CONTRACT),
    requestId: z.string().min(1).max(128),
    shape: z.enum(['list', 'spans', 'facets', 'groups', 'histogram']),
    applied: z
      .object({
        operationIdentity: identity,
        operationSet: selection.nullable(),
        stage: z.literal('same-span-before-population'),
        options: z.record(z.string(), z.union([z.string(), count])),
        effectiveScope: effectiveScopeSchema,
        window,
        population: z.enum(['matched_traces', 'matched_spans']),
        coverage
      })
      .strict()
      .nullable(),
    evidence: z
      .object({
        state: z.enum(['ready', 'unavailable']),
        window,
        population: z.enum(['matched_traces', 'matched_spans']),
        coverage: coverage.nullable(),
        data: z.unknown()
      })
      .strict()
  })
  .strict();
export type TraceOperationReceipt = z.infer<typeof traceOperationReceiptSchema>;
