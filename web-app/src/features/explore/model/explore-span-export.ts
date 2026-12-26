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

import { serializeResultCsv } from './explore-result-csv';
import type { TraceSpanRow } from './explore-trace-analytics';

export function spanPageCsv(rows: readonly TraceSpanRow[]) {
  return serializeResultCsv([
    [
      'trace_id',
      'span_id',
      'service',
      'operation',
      'status',
      'start_time_unix_nano',
      'duration_nano',
      'http_status_code',
      'execution_state',
      'service_execution_ns',
      'http_method'
    ],
    ...rows.map(row => [
      row.traceId,
      row.spanId,
      row.serviceName,
      row.operationName,
      row.status,
      row.startTimeUnixNano,
      row.durationNanos,
      row.display?.httpStatus ?? null,
      row.display?.execution.state ?? null,
      row.display?.execution.state === 'complete' ? JSON.stringify(row.display.execution.services) : null,
      row.display?.httpMethod ?? null
    ])
  ]);
}
