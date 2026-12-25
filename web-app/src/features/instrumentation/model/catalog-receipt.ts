/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { buildServicesPath } from '@/shared/navigation/services-path';
import { entityRoutePaths } from '@/shared/navigation/app-paths';
import { isDemoRun, type SetupDraft } from './instrumentation-setup';
import { type DetectionResponse } from './instrumentation-v2-contract';

export function catalogReceipt(response: DetectionResponse, timeZone: string, parameters?: SetupDraft) {
  if (
    response.context &&
    isDemoRun(response.context.sourceKind, response.context.recipeId, response.context.environment, parameters)
  )
    return undefined;
  const receipt = eligibleReceipt(response);
  if (!receipt) return undefined;
  const scope = {
    serviceName: receipt.serviceName,
    serviceNamespace: receipt.serviceNamespace || undefined,
    environment: receipt.environment || undefined,
    start: receipt.start,
    end: receipt.end
  };
  return {
    scope,
    timeZone,
    observation: buildServicesPath({ ...scope, observed: true, timeZone }),
    directory: receiptDirectory(scope, timeZone)
  };
}

function eligibleReceipt(response: DetectionResponse) {
  const { context, detectedAt, signals } = response;
  if (!context?.service || !signals) return undefined;
  const start = context.startedAt;
  const end = Math.min(context.windowEndAt, detectedAt);
  if (!validReceiptWindow(context, start, end)) return undefined;
  if (!hasReceivedSignal(signals, start, end)) return undefined;
  return {
    serviceName: context.service.name,
    serviceNamespace: context.service.namespace,
    environment: context.service.environment,
    start,
    end
  };
}

function validReceiptWindow(context: NonNullable<DetectionResponse['context']>, start: number, end: number) {
  return (
    Boolean(context.service.name) &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start > 0 &&
    end - start <= 86_400_000 &&
    end > start
  );
}

function hasReceivedSignal(signals: DetectionResponse['signals'], start: number, end: number) {
  return Object.values(signals).some(
    signal =>
      signal.status === 'received' &&
      signal.lastReceivedAt != null &&
      signal.lastReceivedAt >= start &&
      signal.lastReceivedAt <= end
  );
}

function receiptDirectory(
  scope: { serviceName: string; environment?: string | undefined; start: number; end: number },
  timeZone: string
) {
  const browse = new URLSearchParams({
    type: 'service',
    start: String(Math.max(0, scope.end - 30 * 60_000)),
    end: String(scope.end),
    timeZone
  });
  if (scope.environment) browse.set('environment', scope.environment);
  return `${entityRoutePaths.list}?${browse}`;
}
