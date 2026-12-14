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

const statusClause = /^hertzbeat\.http\.status_(?:code=([1-5]\d{2})|class=([1-5]xx))(?:\s+AND\s+|$)/iu;

const classes = ['1xx', '2xx', '3xx', '4xx', '5xx'];
export const traceHttpStatusOptions = [
  ...classes,
  ...Array.from({ length: 500 }, (_, index) => String(index + 100))
].map(value => ({ label: value, value }));

export function traceHttpStatusFilter(expression: string) {
  const match = statusClause.exec(expression);
  if (!match) return { status: '', attributes: expression };
  return { status: (match[1] ?? match[2]!).toLowerCase(), attributes: expression.slice(match[0].length) };
}

export function withTraceHttpStatus(attributes: string, status: string) {
  if (!status) return attributes;
  const key = status.endsWith('xx') ? 'class' : 'code';
  return ['hertzbeat.http.status_' + key + '=' + status, attributes].filter(Boolean).join(' AND ');
}
