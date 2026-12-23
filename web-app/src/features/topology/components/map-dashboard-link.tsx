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

import { serviceMapHistoryMs } from '@/shared/navigation/service-map-history';
import { Link } from 'react-router-dom';
import { signalDashboardPath } from '@/shared/navigation/signal-dashboard-paths';
import { serviceMapPath } from '../navigation/service-map-handoff';
import { useTranslation } from 'react-i18next';
import type { TopologyQuery } from '../model/topology-model';
import type { TopologyInteraction } from '../model/topology-view-model';
export function MapDashboardLink({
  query,
  selected
}: {
  query: TopologyQuery;
  selected: TopologyInteraction['selected'];
}) {
  const { t } = useTranslation();
  if (
    query.sourceKind !== 'otlp-trace-call' ||
    !query.window ||
    query.window.to - query.window.from > serviceMapHistoryMs
  )
    return null;
  return (
    <Link
      to={signalDashboardPath}
      state={{
        dashboardPanelHandoff: {
          version: 1,
          serviceMapTitle: t('signalDashboard.kinds.HertzBeatServiceMap'),
          returnTo: serviceMapPath(
            { ...query, timeZone: query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone },
            selected
          ),
          timeWindow: query.window
        }
      }}
    >
      {t('signalDashboard.addFromExplore')}
    </Link>
  );
}
