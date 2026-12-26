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

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import { buildExplorePath, type TraceExploreQuery } from '@/features/explore';
import type { ExactTimeWindow } from '@/shared/query-context';
import { useSharedTimeOptional } from '@/shared/time';
import {
  parseTopologyQuery,
  writeTopologyQuery,
  parseTopologySelection,
  writeTopologySelection
} from '../model/topology-model';

type SampleTraceQuery = TraceExploreQuery & { timeZone: string };

export function SampleTraceLink({
  traceId,
  spanId,
  window,
  timeZone,
  children
}: {
  traceId: string;
  spanId: string | null;
  window: ExactTimeWindow;
  timeZone?: string | undefined;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const routed = useInRouterContext();
  const trace: SampleTraceQuery = {
    signal: 'traces',
    timeRange: 'last-30m',
    traceId,
    ...(spanId && { spanId }),
    start: window.from,
    end: window.to,
    timeZone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  };
  const label = children ?? t('explore.perses.openTraceAction');
  return routed ? (
    <RoutedSampleTraceLink trace={trace}>{label}</RoutedSampleTraceLink>
  ) : (
    <a href={buildExplorePath(trace)}>{label}</a>
  );
}

function RoutedSampleTraceLink({ trace, children }: { trace: SampleTraceQuery; children: ReactNode }) {
  const location = useLocation();
  const effectiveWindow = useSharedTimeOptional()?.window;
  const params = new URLSearchParams(location.search);
  const query = parseTopologyQuery(params);
  const window = query.window ?? effectiveWindow;
  const search = writeTopologyQuery({ ...query, ...(window ? { window } : {}), timeZone: trace.timeZone });
  const returnTo = location.pathname + '?' + writeTopologySelection(search, parseTopologySelection(params)).toString();
  const { dependencyResources, serviceVersionComparison } = (location.state ?? {}) as {
    dependencyResources?: unknown;
    serviceVersionComparison?: unknown;
  };
  return (
    <Link
      to={buildExplorePath({ ...trace, returnTo })}
      state={
        dependencyResources || serviceVersionComparison
          ? { serviceMapReturn: { path: returnTo, dependencyResources, serviceVersionComparison } }
          : undefined
      }
    >
      {children}
    </Link>
  );
}
