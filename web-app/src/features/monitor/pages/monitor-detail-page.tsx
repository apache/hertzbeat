/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { MonitorDetailView } from '../components/monitor-detail-view';
import { MonitorMetricWorkbench } from '../components/monitor-metric-workbench';
import { MonitorReadPermissionState } from '../components/monitor-read-permission-state';
import { MonitorSignalView } from '../components/monitor-signal-view';
import { useMonitorCapabilities } from '../controller/use-monitor-capabilities';
import { useMonitorDetailController } from '../controller/use-monitor-detail-controller';
import { useMonitorMetricWorkbenchController } from '../controller/use-monitor-metric-workbench-controller';
import { buildMonitorInvestigationEntityPath } from '../model/monitor-investigation-model';
import { useNavigate } from 'react-router-dom';

export function MonitorDetailPage() {
  const capabilities = useMonitorCapabilities();
  if (!capabilities.canRead) return <MonitorReadPermissionState />;
  // Keeping both detail and metric controllers in this child makes one access
  // transition retire their queries and cached presentation together.
  return <MonitorDetailWorkspace />;
}

function MonitorDetailWorkspace() {
  const navigate = useNavigate();
  const detail = useMonitorDetailController();
  const ready = detail.state.detail.kind === 'ready' ? detail.state.detail.detail : undefined;
  const metrics = useMonitorMetricWorkbenchController(ready?.monitor, ready?.metrics ?? [], {
    refreshDetail: detail.actions.refresh,
    refreshControl: {
      refreshSeconds: detail.state.refreshSeconds,
      setRefreshSeconds: detail.actions.setRefreshSeconds
    }
  });
  return (
    <MonitorDetailView
      {...detail}
      signalView={
        ready ? (
          <MonitorSignalView
            state={metrics.state.investigation}
            nativeMetrics={metrics.state.catalog}
            retry={metrics.actions.retryInvestigation}
            openSignal={metrics.actions.openInvestigationSignal}
            openEntity={(entityId, window) => void navigate(buildMonitorInvestigationEntityPath(entityId, window))}
          >
            <MonitorMetricWorkbench {...metrics} />
          </MonitorSignalView>
        ) : undefined
      }
    />
  );
}
