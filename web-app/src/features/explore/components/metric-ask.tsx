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
import { lazy, Suspense, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetricAskProps as Props } from './metric-ask-dialog';

const MetricAskDialog = lazy(async () => ({ default: (await import('./metric-ask-dialog')).MetricAskDialog }));

export function MetricAsk(props: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <>
      <Button ref={trigger} type="text" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t('explore.metricAsk.ask')}
      </Button>
      {open && (
        <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
          <MetricAskDialog {...props} close={close} />
        </Suspense>
      )}
    </>
  );
}
