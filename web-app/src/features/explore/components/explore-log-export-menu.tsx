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
import type { TFunction } from 'i18next';
import { useState } from 'react';

import { saveBrowserDownload } from '@/shared/browser-download';
import { resultDownload } from '../model/explore-log-export';

type Props = {
  source: object;
  scope: 'page' | 'results';
  csv: () => string;
  t: TFunction;
};

/** Only the visible page or returned analysis is available. Never query a wider scope on export. */
export function LogExportMenu({ source, scope, csv, t }: Props) {
  const [openedFor, setOpenedFor] = useState<object>();
  const [failedFor, setFailedFor] = useState<object>();
  const label = t('explore.logExport.action');
  const prefix = t('explore.logExport.' + scope) + ' · ';
  function download(key: string) {
    if (source !== openedFor || (key !== 'csv' && key !== 'json')) return;
    setOpenedFor(undefined);
    setFailedFor(undefined);
    try {
      saveBrowserDownload(resultDownload(scope, key, source, csv));
    } catch {
      setFailedFor(source);
    }
  }
  return (
    <>
      <Dropdown
        open={openedFor === source}
        onOpenChange={open => setOpenedFor(open ? source : undefined)}
        destroyOnHidden
        placement="bottomRight"
        transitionName=""
        autoFocus
        trigger={['click']}
        menu={{
          items: [
            { key: 'csv', label: prefix + 'CSV' },
            { key: 'json', label: prefix + t('explore.logExport.source') }
          ],
          onClick: ({ key }) => download(key)
        }}
      >
        <Button icon={<DownloadOutlined aria-hidden />} aria-label={label}>
          <span data-result-export-label>{label}</span>
        </Button>
      </Dropdown>
      {failedFor === source && <span role="alert">{t('explore.logExport.failed')}</span>}
    </>
  );
}
