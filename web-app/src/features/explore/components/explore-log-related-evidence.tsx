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

import { Button, Typography } from 'antd';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HertzBeatTracingGanttChartResult } from '@/platform/perses';
import type { LogInvestigationViewState } from '../model/explore-investigation-contract';
import { investigationPrimitiveMessages } from './explore-investigation-messages';
import { InvestigationMetrics } from './explore-investigation-metrics';
import { InvestigationTraceState } from './explore-investigation-trace-state';
import styles from './explore-log-context-pane.module.css';

type ReadyState = Extract<LogInvestigationViewState, { kind: 'ready' }>;
type Props = {
  state: ReadyState;
  evidenceCurrent: boolean;
  onOpenWholeTrace: () => void;
  onOpenMetrics?: (() => void) | undefined;
  onOpenTopology?: (() => void) | undefined;
};

export function LogRelatedEvidence(props: Props) {
  const { t } = useTranslation();
  const { snapshot, perses } = props.state;
  const log = snapshot.selectedLog.log;
  if (!log || snapshot.selectedLog.state !== 'ready') return null;
  const hasMetrics =
    snapshot.metrics.state === 'ready' && perses.metrics.some(panel => panel.outcome.state === 'ready');
  if (!props.onOpenMetrics && !props.onOpenTopology && !log.traceId && !hasMetrics) return null;
  return (
    <div className={styles.related}>
      {props.onOpenMetrics && (
        <Button data-hb-action="toolbar" disabled={!props.evidenceCurrent} onClick={props.onOpenMetrics}>
          {t('exploreInvestigation.actions.openMetrics')}
        </Button>
      )}
      {props.onOpenTopology && (
        <Button data-hb-action="toolbar" disabled={!props.evidenceCurrent} onClick={props.onOpenTopology}>
          {t('exploreInvestigation.actions.openTopology')}
        </Button>
      )}
      {log.traceId && <LogTracePreview {...props} />}
      {hasMetrics && (
        <LogEvidencePreview label={t('explore.signals.metrics')}>
          <InvestigationMetrics
            metricBlock={snapshot.metrics}
            panels={perses.metrics}
            messages={investigationPrimitiveMessages(t)}
          />
        </LogEvidencePreview>
      )}
    </div>
  );
}

function LogTracePreview({ state, evidenceCurrent, onOpenWholeTrace }: Props) {
  const { t } = useTranslation();
  const trace = state.snapshot.trace;
  const panel = state.perses.gantt;
  return (
    <LogEvidencePreview label={t('exploreInvestigation.logs.tracePreview')}>
      {trace.state === 'ready' && panel?.outcome.state === 'ready' ? (
        <>
          {panel.outcome.truncated && (
            <Typography.Text type="warning" role="note">
              {t('exploreInvestigation.trace.loadedSpanLimitNotice')}
            </Typography.Text>
          )}
          <HertzBeatTracingGanttChartResult
            title={t('exploreInvestigation.logs.exactTrace')}
            ariaLabel={t('exploreInvestigation.logs.exactTrace')}
            messages={investigationPrimitiveMessages(t)}
            query={panel.query}
            outcome={panel.outcome}
          />
        </>
      ) : (
        <InvestigationTraceState
          state={trace.state}
          reason={trace.reason}
          spanId={state.snapshot.selectedLog.log?.spanId}
          evidenceCurrent={evidenceCurrent}
          onOpenWholeTrace={onOpenWholeTrace}
        />
      )}
    </LogEvidencePreview>
  );
}

export function LogEvidencePreview({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className={styles.session} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{label}</summary>
      {open && children}
    </details>
  );
}
