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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { buildExplorePath } from '@/features/explore';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { TopologyEdge } from '../model/topology-contract';
import { parseTopologyQuery, writeTopologyQuery, writeTopologySelection } from '../model/topology-model';
import { sampleWindow } from '../navigation/sample-window';

export function ServiceCallSample({ edge, window }: { edge: TopologyEdge; window: ExactTimeWindow }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const route = parseTopologyQuery(new URLSearchParams(location.search));
  if (!edge.sampleTraceId || !edge.sampleSpanId || edge.sampleTime === undefined) return null;
  const range = sampleWindow(window, edge.sampleTime);
  const timeZone = route.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const params = writeTopologyQuery({ ...route, window, timeZone });
  const returnTo = `${location.pathname}?${writeTopologySelection(params, { kind: 'edge', edgeId: edge.id }).toString()}`;
  const to = buildExplorePath({
    signal: 'traces',
    timeRange: 'last-30m',
    traceId: edge.sampleTraceId,
    spanId: edge.sampleSpanId,
    start: range.from,
    end: range.to,
    timeZone,
    returnTo
  });
  return (
    <Button type="primary" onClick={() => void navigate(to)}>
      {t('topology.detail.openSample')}
    </Button>
  );
}
