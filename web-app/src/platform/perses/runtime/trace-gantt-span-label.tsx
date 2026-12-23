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

import { DatabaseOutlined, GlobalOutlined } from '@ant-design/icons';
import type { Span } from '@perses-dev/tracing-gantt-chart-plugin/lib/TracingGanttChart/trace';
import { TraceHttpStatus } from './trace-http-status';
import { TracePaletteMark } from './trace-palette-mark';
import styles from './hertzbeat-tracing-gantt-adapter.module.css';

function spanStatus(attributes: Span['attributes']) {
  for (const key of ['http.response.status_code', 'http.status_code']) {
    const value = attributes.find(item => item.key === key)?.value;
    if (!value) continue;
    const code = 'intValue' in value ? value.intValue : 'stringValue' in value ? value.stringValue : '';
    if (/^[1-5]\d{2}$/u.test(code)) return Number(code);
  }
  return undefined;
}

export function renderTraceSpanLabel(span: Span) {
  const service = span.resource.serviceName ?? null;
  const status = spanStatus(span.attributes);
  const database = span.attributes.some(
    attribute => attribute.key === 'db.system.name' || attribute.key === 'db.system'
  );
  return (
    <span className={styles.spanLabel}>
      <TracePaletteMark value={service} mode="categorical" />
      {database ? <DatabaseOutlined aria-hidden /> : status !== undefined && <GlobalOutlined aria-hidden />}
      <span className={styles.operation} title={span.name}>
        {span.name || '—'}
      </span>
      {service && <strong title={service}>{service}</strong>}
      {status !== undefined && <TraceHttpStatus value={status} />}
    </span>
  );
}
