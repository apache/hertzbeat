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
import { Link } from 'react-router-dom';
import { buildEntityInvestigationPath } from '@/shared/navigation/entity-investigation-path';
import type { ExactTimeWindow } from '@/shared/query-context';
import { formatShortLocalTime } from '@/shared/time';
import { useLogResourceContext } from '../controller/use-log-resource-context';
import { buildLogInvestigationPath, buildTraceInvestigationPath } from '../model/explore-investigation-model';
import type { LogResourceContext } from '../model/explore-log-resource-context';
import type { LogExploreQuery } from '../model/explore-query';
import type { LogRow } from '../model/explore-signal-contract';
import styles from '../components/explore-log-context-pane.module.css';

type Props = { uid: string; query: LogExploreQuery; row: LogRow; window: ExactTimeWindow };

export function ExploreLogResourceContext(props: Props) {
  const { t } = useTranslation();
  const request = useLogResourceContext(props.uid, props.window, props.query.source);
  if (request.isFetching)
    return (
      <p className={styles.related} role="status">
        {t('explore.logContext.loadingRelated')}
      </p>
    );
  const retry = () => void request.refetch();
  if (request.isError)
    return (
      <div className={styles.related}>
        <RelatedUnavailable retry={retry} />
      </div>
    );
  if (request.isPlaceholderData || !request.data) return null;
  return <ResourceLinks {...props} data={request.data} retry={retry} />;
}

function ResourceLinks({
  uid,
  query,
  row,
  window,
  data,
  retry
}: Props & { data: LogResourceContext; retry: () => void }) {
  const { t } = useTranslation();
  const session = data.browserSession;
  const targets = catalogTargets(data);
  const unavailable = data.catalogUnavailable || data.sessionUnavailable;
  if (!targets.length && !session && !unavailable) return null;
  const zone = query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const exact = {
    ...query,
    start: window.from,
    end: window.to,
    windowMode: undefined,
    autoRefreshMs: undefined,
    live: false
  };
  const entityWindow = { ...window, timeZone: zone, source: query.source === 'self' ? ('self' as const) : undefined };
  const back = buildLogInvestigationPath(
    exact,
    {
      logRecordUid: uid,
      timeUnixNano: row.timeUnixNano,
      traceId: row.traceId,
      spanId: row.spanId
    },
    window,
    zone
  );
  return (
    <div className={styles.related}>
      {targets.map(({ kind, target }) => (
        <Link key={kind} to={buildEntityInvestigationPath(Number(target.id), entityWindow, back)}>
          {t(kind === 'host' ? 'explore.logContext.hostResource' : 'explore.logContext.containerResource', {
            name: target.name
          })}
        </Link>
      ))}
      {session && <BrowserActivity key={session.id} session={session} exact={exact} window={window} zone={zone} />}
      {unavailable && <RelatedUnavailable retry={retry} />}
    </div>
  );
}

function catalogTargets(data: LogResourceContext) {
  return (['host', 'container'] as const).flatMap(kind => {
    const target = data[kind];
    return target && Number.isSafeInteger(Number(target.id)) ? [{ kind, target }] : [];
  });
}

function BrowserActivity({
  session,
  exact,
  window,
  zone
}: {
  session: NonNullable<LogResourceContext['browserSession']>;
  exact: LogExploreQuery;
  window: ExactTimeWindow;
  zone: string;
}) {
  const { t } = useTranslation();
  return (
    <details className={styles.session}>
      <summary>{t('explore.logContext.browserSession', { id: session.id })}</summary>
      <ul>
        {session.activities.map(item => {
          const href = buildTraceInvestigationPath(
            exact,
            {
              traceId: item.traceId,
              selectedSpanId: item.spanId,
              startTime: null,
              durationNanos: null
            },
            window,
            zone
          );
          const instant = new Date(Number(BigInt(item.timeUnixNano) / 1_000_000n));
          return (
            <li key={item.traceId + item.spanId}>
              <time dateTime={instant.toISOString()}>
                {formatShortLocalTime(instant.getTime(), { milliseconds: true, timeZone: zone })}
              </time>
              <Link to={href}>{[item.service, item.name].filter(Boolean).join(' · ') || item.spanId}</Link>
            </li>
          );
        })}
      </ul>
      {session.truncated && <p>{t('explore.logContext.sessionLimit')}</p>}
    </details>
  );
}

function RelatedUnavailable({ retry }: { retry: () => void }) {
  const { t } = useTranslation();
  return (
    <p role="status">
      {t('explore.logContext.relatedUnavailable')}{' '}
      <Button size="small" onClick={retry}>
        {t('explore.logContext.retry')}
      </Button>
    </p>
  );
}
