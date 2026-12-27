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

import type { TFunction } from 'i18next';
import { resultDownload } from '../model/explore-log-export';
import { LogExportMenu } from './explore-log-export-menu';

export function LogGroupExport<T extends object>({
  data,
  kind,
  current = 'results',
  csv,
  all,
  source,
  t
}: {
  data: T;
  kind: string;
  current?: 'results' | 'returnedSample';
  csv: (data: T) => string;
  all?: boolean | ((data: T, signal: AbortSignal) => Promise<T>) | undefined;
  source?: (data: T) => unknown;
  t: TFunction;
}) {
  return (
    <LogExportMenu
      owner={data}
      current={current}
      all={all ? 'all' : false}
      t={t}
      download={async (scope, format, signal) => {
        const result = scope === 'all' && typeof all === 'function' ? await all(data, signal) : data;
        return resultDownload(
          scope === 'all' ? kind + '-all' : kind,
          format,
          format === 'json' && source ? source(result) : result,
          () => csv(result)
        );
      }}
    />
  );
}
