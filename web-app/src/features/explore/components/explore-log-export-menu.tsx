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

import { DownloadOutlined } from '@ant-design/icons';
import { Button, Dropdown } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { saveBrowserDownload, type BrowserDownloadArtifact } from '@/shared/browser-download';
import { LogExportError, type LogExportScope, type LogExportFormat } from '../model/explore-log-export';

type Props = {
  t: TFunction;
  owner: object;
  enabled?: boolean;
  current: 'page' | 'results' | 'returnedSample';
  all?: 'all' | 'sample' | false;
  download: (
    scope: LogExportScope,
    format: LogExportFormat,
    signal: AbortSignal
  ) => BrowserDownloadArtifact | Promise<BrowserDownloadArtifact>;
};
const exportOptions = (['current', 'all'] as const).flatMap(scope =>
  (['csv', 'json'] as const).map(format => ({ key: scope + '-' + format, scope, format }))
);
type DownloadState = { owner: object; status: 'busy' | 'failed' | LogExportError['reason'] };

export function LogExportMenu({ t, owner, enabled = true, current, all = 'all', download }: Props) {
  const pending = useRef<AbortController | undefined>(undefined);
  const [state, setState] = useState<DownloadState>();
  const status = enabled && state?.owner === owner ? state.status : undefined;
  const busy = status === 'busy';
  useEffect(() => () => pending.current?.abort(), [owner, enabled]);
  async function run(scope: LogExportScope, format: LogExportFormat) {
    if (!enabled || (pending.current && !pending.current.signal.aborted)) return;
    const request = new AbortController();
    pending.current = request;
    setState({ owner, status: 'busy' });
    let failure: DownloadState | undefined;
    try {
      const result = await download(scope, format, request.signal);
      if (!request.signal.aborted) saveBrowserDownload(result);
    } catch (e) {
      if (!request.signal.aborted) failure = { owner, status: e instanceof LogExportError ? e.reason : 'failed' };
    } finally {
      if (pending.current === request) {
        pending.current = undefined;
        setState(failure);
      }
    }
  }
  const options = all ? exportOptions : exportOptions.filter(option => option.scope === 'current');
  const items = options.map(({ key, scope, format }) => {
    const scopeLabel = t('explore.logExport.' + (scope === 'current' ? current : all));
    const formatLabel = format === 'csv' ? 'CSV' : t('explore.logExport.source');
    return { key, label: scopeLabel + ' · ' + formatLabel };
  });
  return (
    <>
      {/* In WebKit the opening scale animation can collapse the pressed item before pointerup. */}
      <Dropdown
        transitionName=""
        trigger={['click']}
        menu={{
          items,
          onClick: ({ key }) => {
            const option = options.find(item => item.key === key);
            if (option) void run(option.scope, option.format);
          }
        }}
        disabled={!enabled || busy}
      >
        <Button
          icon={<DownloadOutlined />}
          disabled={!enabled}
          loading={busy}
          aria-busy={busy}
          aria-disabled={busy || undefined}
          aria-label={t('explore.logExport.action')}
        >
          <span data-result-export-label>{t('explore.logExport.action')}</span>
        </Button>
      </Dropdown>
      {status && !busy && <span role="alert">{t('explore.logExport.' + status)}</span>}
    </>
  );
}
