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
import type { InvestigationBlock, InvestigationEvidenceState } from '../model/explore-investigation-contract';
import { InvestigationBlockState } from './explore-investigation-view-primitives';

export function InvestigationTraceState({
  state,
  reason,
  spanId,
  evidenceCurrent,
  onOpenWholeTrace
}: {
  state: InvestigationEvidenceState;
  reason: InvestigationBlock['reason'];
  spanId: string | null | undefined;
  evidenceCurrent: boolean;
  onOpenWholeTrace: () => void;
}) {
  const { t } = useTranslation();
  if (state === 'empty' && reason === 'outside_retention') {
    return <InvestigationBlockState state="empty" message={t('exploreInvestigation.trace.outsideRetention')} />;
  }
  if (state !== 'empty' || (reason !== 'not_found' && reason !== 'no_data')) {
    return (
      <InvestigationBlockState
        state={state === 'empty' ? 'empty' : 'unavailable'}
        reason={reason}
        noTraceContext={state === 'empty' && reason === 'not_correlated'}
      />
    );
  }
  const missingSpan = reason === 'not_found' && Boolean(spanId);
  return (
    <>
      <InvestigationBlockState
        state="empty"
        message={t(missingSpan ? 'exploreInvestigation.trace.missingSpan' : 'exploreInvestigation.trace.missingTrace', {
          spanId
        })}
      />
      {missingSpan && (
        <Button type="link" size="small" disabled={!evidenceCurrent} onClick={onOpenWholeTrace}>
          {t('exploreInvestigation.actions.openTraceById')}
        </Button>
      )}
    </>
  );
}
