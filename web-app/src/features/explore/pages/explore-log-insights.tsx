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
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { LogInsightFindings } from '../components/log-insight-findings';
import { useLogPreferenceScope } from '../controller/use-log-preference-scope';
import { logInsightRequest, useLogInsightSample } from '../controller/use-log-insight-sample';
import type { LogExploreQuery } from '../model/explore-query';
import type { LogHistoryEvidence } from '../model/explore-signal-contract';
import { MIN_COMPARISON_LOGS } from '../model/log-pattern-anomalies';
import styles from '../components/log-insight-findings.module.css';

type Props = { page: LogHistoryEvidence['page']; query: LogExploreQuery; window: ExactTimeWindow; revision: number };
type Request = ReturnType<typeof logInsightRequest>;

export function ExploreLogInsights({ page, query, window, revision }: Props) {
  const actor = useLogPreferenceScope();
  const { t } = useTranslation();
  if (!actor || query.live || query.logRecordUid) return null;
  if (query.logCalculatedV2 || query.logSubquery || query.logReferenceJoin)
    return <Notice text={t('explore.logInsights.projected')} />;
  if (!page.totalElements) return <Notice text={t('explore.logInsights.empty')} />;
  if (page.totalElements < 2 * MIN_COMPARISON_LOGS)
    return (
      <Notice text={t('explore.logInsights.small', { count: page.totalElements, minimum: 2 * MIN_COMPARISON_LOGS })} />
    );
  const request = logInsightRequest(actor, query, window, revision, page.totalElements);
  if (page.totalElements > request.limit)
    return <Notice text={t('explore.logInsights.limit', { total: page.totalElements, limit: request.limit })} />;
  return <InsightRead key={JSON.stringify(request.key)} {...{ request, window, timeZone: query.timeZone }} />;
}

type ReadProps = { request: Request; window: ExactTimeWindow; timeZone: string | undefined };
function InsightRead(props: ReadProps) {
  const [requested, setRequested] = useState(false);
  const { t } = useTranslation();
  if (props.request.automatic || requested) return <LoadedInsights {...props} />;
  return (
    <div className={styles.notice}>
      <Button size="small" onClick={() => setRequested(true)}>
        {t('explore.logInsights.analyze', { count: props.request.total })}
      </Button>
    </div>
  );
}

function LoadedInsights({ request, window, timeZone }: ReadProps) {
  const { t } = useTranslation();
  const load = useLogInsightSample(request);
  if (load.isFetching || load.isPending) return <Notice text={t('explore.logInsights.loading')} />;
  if (load.isError || load.data.content.length !== request.total)
    return (
      <div className={styles.notice} role="status">
        {t('explore.logInsights.unavailable')}{' '}
        <Button size="small" onClick={() => void load.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  return <LogInsightFindings rows={load.data.content} window={window} timeZone={timeZone} />;
}

function Notice({ text }: { text: string }) {
  return (
    <p role="status" className={styles.notice}>
      {text}
    </p>
  );
}
