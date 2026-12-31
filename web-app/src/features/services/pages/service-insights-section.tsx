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

import { Modal } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ServiceInsightPanel } from '../components/service-insight-panel';
import { insightSource } from '../components/service-insight-source';
import { ServiceProfileInsightResults } from '../components/service-profile-insight-results';
import { ServiceInfrastructureInsightResults } from '../components/service-infrastructure-insight-results';
import { ServiceProfileChart } from '../components/service-profile-chart';
import { useServiceInsights } from '../controller/use-service-insights';
import { useServiceProfileGraph } from '../controller/use-service-profiling';
import { buildInfrastructureSamplePath } from '../model/service-infrastructure-sample';
import type { ServiceProfileInsights } from '../model/service-profile-insights';
import type { ServicesViewModel } from '../model/services-model';

type StackSelection = { type: string; frame: string };

function profileCount(data: ServiceProfileInsights) {
  if (data.findings.length) return data.findings.length;
  return Object.values(data.coverage).includes('MEASURED') ? 0 : undefined;
}

export function ServiceInsightsSection({
  state,
  workspaceId
}: {
  state: Pick<ServicesViewModel, 'query'>;
  workspaceId: string;
}) {
  const { scope, result, logs, profiles, infrastructure } = useServiceInsights(state, workspaceId);
  const [selection, select] = useState<StackSelection>();
  if (!scope) return null;
  const extraSources = [
    insightSource('profiling', profiles, profileCount, data => (
      <ServiceProfileInsightResults data={data} openProfile={(type, frame) => select({ type, frame })} />
    )),
    insightSource(
      'infrastructure',
      infrastructure,
      data => (data.status === 'READY' || data.totalFindings ? data.totalFindings : undefined),
      data => (
        <ServiceInfrastructureInsightResults
          data={data}
          timeZone={state.query.timeZone ?? 'UTC'}
          samplePath={row => buildInfrastructureSamplePath(state.query, scope.params, row)}
        />
      )
    )
  ];
  return (
    <>
      <ServiceInsightPanel result={result} logs={logs} query={state.query} extraSources={extraSources} />
      <InsightStack
        scope={scope.params}
        workspaceId={workspaceId}
        selection={selection}
        close={() => select(undefined)}
      />
    </>
  );
}

function InsightStack({
  scope,
  workspaceId,
  selection,
  close
}: {
  scope: string;
  workspaceId: string;
  selection: StackSelection | undefined;
  close: () => void;
}) {
  const { t } = useTranslation();
  const graph = useServiceProfileGraph(scope, workspaceId, selection?.type);
  return (
    <Modal
      open={Boolean(selection)}
      onCancel={close}
      footer={null}
      width={720}
      title={t('services.profiling.flameGraph')}
      centered
    >
      {selection && graph.kind === 'ready' && graph.data.total > 0 ? (
        <ServiceProfileChart graph={graph.data} unit="nanoseconds" focusFrame={selection.frame} />
      ) : (
        <p role="status">{t(graph.kind === 'ready' ? 'services.profiling.empty' : 'services.state.' + graph.kind)}</p>
      )}
    </Modal>
  );
}
