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
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';

const LogMetricsDialog = lazy(async () => ({ default: (await import('./log-metrics-dialog')).LogMetricsDialog }));

export function LogGeneratedMetricsAction({ canWrite, source }: { canWrite: boolean; source?: string | undefined }) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  if (!canWrite || source === 'self') return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t('explore.logGenerated.title')}</Button>
      {open && (
        <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
          <LogMetricsDialog close={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
