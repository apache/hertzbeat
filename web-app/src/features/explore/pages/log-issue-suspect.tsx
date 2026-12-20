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
import { Link } from 'react-router-dom';
import { LogIssueSuspectDisclosure } from '../components/log-issue-suspect';
import { useLogIssueSuspect, type MatchedCommit } from '../controller/use-log-issue-suspect';
import { buildExplorePath } from '../model/explore-url-model';
import type { LogExploreQuery } from '../model/explore-query';
import type { IssueRequest } from '../controller/use-log-error-issues';

export function LogIssueSuspect({ id, request, query }: { id: string; request: IssueRequest; query: LogExploreQuery }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const read = useLogIssueSuspect(id, request, open);
  return (
    <LogIssueSuspectDisclosure onToggle={setOpen}>
      {open &&
        (read.isError ? (
          <p role="status">
            {t('explore.logIssues.suspect.unavailable')}{' '}
            <Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>
          </p>
        ) : !read.data ? (
          <p role="status">{t('common.loading')}</p>
        ) : read.data.state === 'matched' ? (
          <CommitEvidence evidence={read.data} query={query} />
        ) : (
          <p role="status">{t('explore.logIssues.suspect.' + read.data.state)}</p>
        ))}
    </LogIssueSuspectDisclosure>
  );
}

function CommitEvidence({ evidence, query }: { evidence: MatchedCommit; query: LogExploreQuery }) {
  const { t } = useTranslation();
  const start = Number(BigInt(evidence.firstNs) / 1000000n);
  const path = buildExplorePath({
    signal: 'logs',
    source: query.source,
    timeRange: query.timeRange,
    timeZone: query.timeZone,
    start,
    end: start + 1,
    logRecordUid: evidence.uid,
    returnTo: buildExplorePath(query)
  });
  return (
    <dl>
      <dt>{t('explore.logIssues.suspect.deployment', { release: evidence.release })}</dt>
      <dd>
        <code>{evidence.revision}</code>
        <br />
        <code>
          {evidence.path}:{evidence.line}
        </code>
      </dd>
      <dt>{t('explore.logIssues.suspect.lineOwner')}</dt>
      <dd>
        <code>{evidence.commit}</code>
        <br />
        <time dateTime={evidence.authored}>{evidence.authored}</time>
      </dd>
      <dt>{t('explore.logIssues.suspect.occurrence')}</dt>
      <dd>
        <Link to={path}>{evidence.uid}</Link>
      </dd>
      {evidence.nearby.length > 0 && (
        <>
          <dt>{t('explore.logIssues.suspect.nearby')}</dt>
          <dd>
            <ul>
              {evidence.nearby.map(sha => (
                <li key={sha}>
                  <code>{sha}</code>
                </li>
              ))}
            </ul>
          </dd>
        </>
      )}
    </dl>
  );
}
