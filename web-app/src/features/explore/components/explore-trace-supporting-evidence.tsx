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

import { Button, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { TraceInvestigationViewState } from '../model/explore-investigation-contract';
import type { TraceServiceEvidenceControls, TraceServiceMetrics } from '../model/trace-service-evidence';
import { InvestigationMetrics } from './explore-investigation-metrics';
import { investigationPrimitiveMessages } from './explore-investigation-messages';
import { InvestigationBlockState, InvestigationSection } from './explore-investigation-view-primitives';
import traceStyles from './explore-investigation-trace.module.css';
import workspaceStyles from './explore-trace-workspace.module.css';
import metricsStyles from './explore-investigation-metrics.module.css';

type ReadyState = Extract<TraceInvestigationViewState, { kind: 'ready' }>;
type Props = {
  state: ReadyState;
  evidenceCurrent: boolean;
  onOpenMetrics?: (() => void) | undefined;
  onOpenTopology?: (() => void) | undefined;
  supportingEvidence?: TraceServiceEvidenceControls | undefined;
};

function TraceServiceActions(props: Pick<Props, 'onOpenMetrics' | 'onOpenTopology' | 'evidenceCurrent'>) {
  const { t } = useTranslation();
  if (!props.onOpenMetrics && !props.onOpenTopology) return null;
  return (
    <div className={workspaceStyles.supportingActions}>
      {props.onOpenMetrics && (
        <Button disabled={!props.evidenceCurrent} onClick={props.onOpenMetrics}>
          {t('exploreInvestigation.actions.openMetrics')}
        </Button>
      )}
      {props.onOpenTopology && (
        <Button disabled={!props.evidenceCurrent} onClick={props.onOpenTopology}>
          {t('exploreInvestigation.actions.openTopology')}
        </Button>
      )}
    </div>
  );
}

export function TraceSupportingEvidence(props: Props) {
  const { t } = useTranslation();
  return (
    <section className={workspaceStyles.supportingEvidence}>
      <TraceServiceActions {...props} />
      <details onToggle={event => props.supportingEvidence?.setExpanded?.(event.currentTarget.open)}>
        <summary>
          {t('exploreInvestigation.sections.metrics')} · {t('exploreInvestigation.sections.topology')}
        </summary>
        <MetricsSection
          state={props.state}
          evidenceCurrent={props.evidenceCurrent}
          supportingEvidence={props.supportingEvidence}
          messages={investigationPrimitiveMessages(t)}
        />
        <TopologySection state={props.state} evidenceCurrent={props.evidenceCurrent} />
      </details>
    </section>
  );
}

function MetricsSection({
  state,
  evidenceCurrent,
  supportingEvidence,
  messages
}: {
  state: ReadyState;
  evidenceCurrent: boolean;
  supportingEvidence?: TraceServiceEvidenceControls | undefined;
  messages: ReturnType<typeof investigationPrimitiveMessages>;
}) {
  const { t } = useTranslation();
  const related = supportingEvidence?.metrics;
  const observedRed = supportingEvidence?.red;
  return (
    <InvestigationSection title={t('exploreInvestigation.sections.metrics')} evidenceCurrent={evidenceCurrent}>
      <div aria-busy={!evidenceCurrent}>
        {evidenceCurrent ? (
          <InvestigationMetrics
            red={observedRed ?? state.snapshot.red}
            observedRed={observedRed !== undefined}
            {...traceMetricDisplay(state, related?.state)}
            metricControls={related && <TraceMetricSelection metrics={related} />}
            messages={messages}
          />
        ) : (
          <p role="status" className={workspaceStyles.pendingLabel}>
            {t('exploreInvestigation.trace.updatingSelection')}
          </p>
        )}
      </div>
    </InvestigationSection>
  );
}

function traceMetricDisplay(state: ReadyState, result: TraceServiceMetrics['state'] | undefined) {
  if (!result) return { metricBlock: state.snapshot.metrics, panels: state.perses.metrics };
  if (result.state === 'loading') return { metricBlock: state.snapshot.metrics, panels: [], metricLoading: true };
  return {
    metricBlock: { state: result.state, reason: result.state === 'unavailable' ? result.reason : undefined },
    panels: result.state === 'ready' ? [result.panel] : []
  };
}

function TraceMetricSelection({ metrics }: { metrics: TraceServiceMetrics }) {
  const { t } = useTranslation();
  const { serviceName, serviceNamespace, environment } = metrics.scope;
  return (
    <>
      <p className={metricsStyles.metricScope}>
        {t('exploreInvestigation.metrics.selectedService', {
          service: [serviceName, serviceNamespace, environment].filter(Boolean).join(' · ')
        })}
      </p>
      {metrics.candidates.length > 0 && (
        <Select
          aria-label={t('exploreInvestigation.metrics.service')}
          className={metricsStyles.metricSelect!}
          showSearch
          optionFilterProp="label"
          value={metrics.selected ?? null}
          onChange={metrics.select}
          virtual={false}
          options={metrics.candidates.map(name => ({ label: name, value: name, title: name }))}
        />
      )}
    </>
  );
}

function TopologySection({ state, evidenceCurrent }: { state: ReadyState; evidenceCurrent: boolean }) {
  const { t } = useTranslation();
  const block = state.snapshot.dependencies;
  return (
    <InvestigationSection title={t('exploreInvestigation.sections.topology')} evidenceCurrent={evidenceCurrent}>
      {block.state === 'ready' ? (
        <div className={traceStyles.dependencies}>
          <p>{t('exploreInvestigation.topology.scope')}</p>
          <ul>
            {block.edges.map(edge => (
              <li key={`${edge.spanId}-${edge.sourceServiceName}-${edge.targetServiceName}`}>
                <strong>{`${edge.sourceServiceName} → ${edge.targetServiceName}`}</strong>
                <span>
                  {t('exploreInvestigation.topology.downstream')} · {edge.status} · {edge.durationMillis} ms
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <InvestigationBlockState state={block.state} reason={block.reason} />
      )}
    </InvestigationSection>
  );
}
