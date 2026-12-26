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

import { Button } from 'antd';
import { useRef, useState, type ComponentProps } from 'react';
import { DEFAULT_LOG_ANALYSIS, validLogAnalysis } from '@/platform/perses';
import { TransactionEditor } from '../components/explore-log-transaction-editor';
import type { ExploreSubmissionViewModel, LogExploreSubmissionDraft } from '../model/explore-submission-model';
import { readLogAnalysisDraft } from '../model/explore-log-analysis';
type GroupActionsProps = Pick<ComponentProps<typeof TransactionEditor>, 'fields' | 't'> & {
  submission: ExploreSubmissionViewModel;
  draft: LogExploreSubmissionDraft;
};

export function LogGroupActions({ submission, draft, fields, t }: GroupActionsProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = draft.logAnalysis === undefined ? DEFAULT_LOG_ANALYSIS : readLogAnalysisDraft(draft.logAnalysis);
  if (!available(draft) || current?.representation !== 'logs' || current.querySet || current.comparison) return null;
  const raw = draft.logTransactions;
  return (
    <>
      <Button onClick={() => submission.updateField({ field: 'logAggregation', value: 'patterns' })}>
        {t('explore.logPatterns.mode')}
      </Button>
      <Button
        ref={trigger}
        aria-label={t('explore.logTransactions.transactions')}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t('explore.logTransactions.transactions')}
      </Button>
      {open && (
        <TransactionEditor
          raw={raw}
          fields={fields}
          t={t}
          onClose={() => {
            setOpen(false);
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
          }}
          onApply={value => {
            setOpen(false);
            submission.updateField({ field: 'logTransactions', value });
            submission.updateField({ field: 'logAggregation', value: 'transactions' });
          }}
        />
      )}
    </>
  );
}

function available(draft: LogExploreSubmissionDraft) {
  return (
    (!draft.logAggregation || draft.logAggregation === 'fields') &&
    !draft.logCalculatedV2 &&
    !draft.logSubquery &&
    !draft.logReferenceJoin &&
    !draft.logCalculated &&
    validLogAnalysis(draft.logAnalysis)
  );
}
