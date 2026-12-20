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

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './metric-plot-panel.module.css';

type Props = { panelId: string; tabId: string | undefined; children: ReactNode };

export function MetricPlotPanel({ panelId, tabId, children }: Props) {
  const { t } = useTranslation();
  return (
    <div
      className={styles.plot}
      data-metric-plot
      id={panelId}
      tabIndex={0}
      role={tabId ? 'tabpanel' : 'region'}
      aria-label={t('exploreMetric.resultDisplay')}
      aria-labelledby={tabId}
    >
      {children}
    </div>
  );
}
