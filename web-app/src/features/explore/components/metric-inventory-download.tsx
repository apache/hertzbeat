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

import { Button } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveBrowserDownload } from '@/shared/browser-download';
import type { MetricInventory } from '../model/explore-metric-inventory';
import type { InventoryColumn } from '../model/metric-inventory-columns';
import {
  buildInventoryDownload,
  InventoryExportTooLarge,
  type InventoryNextPage
} from '../model/metric-inventory-export';

type Props = { data: MetricInventory | undefined; columns: InventoryColumn[]; next: InventoryNextPage };

export function MetricInventoryDownload({ data, columns, next }: Props) {
  const { t } = useTranslation();
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'large'>('idle');
  useEffect(() => () => active.current?.abort(), [data]);
  async function download() {
    if (!data?.items.length || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setState('busy');
    try {
      const blob = await buildInventoryDownload(
        data,
        next,
        columns,
        id => t('explore.metricInventory.fields.' + id),
        controller.signal
      );
      controller.signal.throwIfAborted();
      saveBrowserDownload({ data: blob, filename: 'metric-catalog.csv' });
      setState('idle');
    } catch (error) {
      if (controller.signal.aborted) setState('idle');
      else setState(error instanceof InventoryExportTooLarge ? 'large' : 'failed');
    } finally {
      active.current = null;
    }
  }
  return (
    <>
      <Button
        disabled={!data?.items.length || state === 'busy'}
        loading={state === 'busy'}
        onClick={() => void download()}
      >
        {t('explore.metricInventory.download')}
      </Button>
      {state === 'failed' && <span role="alert">{t('explore.metricInventory.exportFailed')}</span>}
      {state === 'large' && <span role="alert">{t('explore.metricInventory.exportLarge')}</span>}
    </>
  );
}
