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
import { Suspense, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export function AskTrigger({ children }: { children: (close: () => void) => ReactNode }) {
  const { t } = useTranslation();
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const close = () => {
    setTrigger(null);
    trigger?.focus();
  };
  return (
    <>
      <Button
        type="text"
        aria-haspopup="dialog"
        data-log-command-skip-submit
        onClick={event => setTrigger(event.currentTarget)}
      >
        {t('explore.metricAsk.ask')}
      </Button>
      {trigger && <Suspense fallback={<span role="status">{t('common.loading')}</span>}>{children(close)}</Suspense>}
    </>
  );
}
