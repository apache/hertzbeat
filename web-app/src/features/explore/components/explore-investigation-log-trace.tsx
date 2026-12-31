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

import { useTranslation } from 'react-i18next';
import { Typography } from 'antd';

import { HertzBeatTracingGanttChartResult, type HertzBeatPersesPrimitiveMessages } from '@/platform/perses';

import type {
  InvestigationEvidenceState,
  InvestigationPersesResults,
  LogInvestigationViewState
} from '../model/explore-investigation-contract';
import traceStyles from './explore-investigation-trace.module.css';
import { LogEvidencePreview } from './explore-log-related-evidence';
import { InvestigationTraceState } from './explore-investigation-trace-state';
import { InvestigationSection } from './explore-investigation-view-primitives';

type ReadyState = Extract<LogInvestigationViewState, { kind: 'ready' }>;
type Props = {
  state: ReadyState;
  evidenceCurrent: boolean;
  messages: HertzBeatPersesPrimitiveMessages;
  onFocusTrace: (target: 'trace' | 'span') => void;
};

export function InvestigationLogTrace(props: Props) {
  const { t } = useTranslation();
  const trace = props.state.snapshot.trace;
  const panel = readyGantt(trace.state, props.state.perses.gantt);
  const log = props.state.snapshot.selectedLog.log;
  return (
    <InvestigationSection title={t('exploreInvestigation.sections.traces')} evidenceCurrent={props.evidenceCurrent}>
      {panel ? (
        <>
          {panel.outcome.truncated === true ? (
            <Typography.Text type="warning" role="note">
              {t('exploreInvestigation.trace.loadedSpanLimitNotice')}
            </Typography.Text>
          ) : null}
          <LogEvidencePreview label={t('exploreInvestigation.logs.tracePreview')}>
            <HertzBeatTracingGanttChartResult
              className={traceStyles.ganttRuntime}
              title={t('exploreInvestigation.logs.exactTrace')}
              ariaLabel={t('exploreInvestigation.logs.exactTrace')}
              messages={props.messages}
              query={panel.query}
              outcome={panel.outcome}
            />
          </LogEvidencePreview>
        </>
      ) : (
        <InvestigationTraceState
          state={trace.state}
          reason={trace.reason}
          spanId={log?.traceId ? log.spanId : null}
          evidenceCurrent={props.evidenceCurrent}
          onOpenWholeTrace={() => props.onFocusTrace('trace')}
        />
      )}
    </InvestigationSection>
  );
}

function readyGantt(blockState: InvestigationEvidenceState, panel: InvestigationPersesResults['gantt']) {
  return blockState === 'ready' && panel?.outcome.state === 'ready' ? { ...panel, outcome: panel.outcome } : undefined;
}
