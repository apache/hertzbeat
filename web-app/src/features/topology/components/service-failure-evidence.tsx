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

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServiceContext } from '../model/service-context';
import type { ServiceTrendScope } from '../model/service-trend';
import { sampleWindow } from '../navigation/sample-window';
import { SampleTraceLink } from './sample-trace-link';
import styles from './service-context.module.css';

type Props = { data: ServiceContext; scope: ServiceTrendScope };

export function ServiceFailureEvidence({ data, scope }: Props) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(data.failures.length > 0);
  const stamp = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: scope.zone
  });
  return (
    <details className={styles.section} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>
        {t('serviceMap.context.failedOps')}
        <span>{data.failures.length}</span>
      </summary>
      {data.failures.length ? (
        data.failures.map(failure => (
          <div className={styles.item} key={failure.kind + '|' + failure.operation}>
            <div>
              <strong>{failure.operation}</strong>
              <small>
                {failure.kind.replace('SPAN_KIND_', '')} · {stamp.format(failure.seenAt)}
              </small>
            </div>
            <div>
              <b>{failure.occurrences}</b>
              <SampleTraceLink
                traceId={failure.traceId}
                spanId={failure.spanId}
                window={sampleWindow(scope.window, failure.seenAt)}
                timeZone={scope.zone}
              />
            </div>
          </div>
        ))
      ) : (
        <p>{t('serviceMap.context.noFailures')}</p>
      )}
    </details>
  );
}
