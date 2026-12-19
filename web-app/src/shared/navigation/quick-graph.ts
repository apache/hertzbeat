/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
const quickGraphKey = 'quick-graph';
export const QUICK_GRAPH_TITLE_LIMIT = 120;

export function quickGraphHash(title: string) {
  return '#' + new URLSearchParams({ [quickGraphKey]: title.trim() }).toString();
}

export function readQuickGraphTitle(hash: string) {
  if (!hash.startsWith('#')) return undefined;
  const params = new URLSearchParams(hash.slice(1));
  const title = params.get(quickGraphKey);
  return title !== null && title.length <= QUICK_GRAPH_TITLE_LIMIT ? title : undefined;
}
