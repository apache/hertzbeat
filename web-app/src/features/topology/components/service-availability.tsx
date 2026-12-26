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

import { Segmented } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ObjectiveMode, ServiceContext } from '../model/service-context';
import { objectiveResult } from '../model/service-objective';
import type { ServiceTrendScope } from '../model/service-trend';
import { ServiceObjectiveDetail } from './service-objective-detail';
import styles from './service-context.module.css';

export function ServiceAvailability({ data, scope }: { data: ServiceContext; scope: ServiceTrendScope }) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<number>();
  const additional = data.additionalObjectives ?? [];
  const window = additional.find(item => item.target.windowDays === selected);
  const { evidence, target: configuredTarget } = window ?? { evidence: data, target: data.settings };
  const { targetBasisPoints: target, windowDays: days } = configuredTarget;
  const mode = data.settings.objective?.mode ?? 'REQUESTS';
  const result = target === null ? null : objectiveResult(evidence, target, mode);
  return (
    <details className={styles.section}>
      <ObjectiveSummary mode={mode} secondaryDays={window ? days : null} result={result} />
      {target === null || days === null ? (
        <p>{t('serviceMap.context.unconfigured')}</p>
      ) : (
        <>
          {additional.length > 0 && (
            <Segmented<number>
              size="small"
              aria-label={t('serviceMap.context.targetWindows')}
              value={days}
              options={[data.settings.windowDays, ...additional.map(item => item.target.windowDays)]
                .filter(day => day !== null)
                .map(day => ({ value: day, label: t('serviceMap.context.days', { count: day }) }))}
              onChange={setSelected}
            />
          )}
          <ServiceObjectiveDetail
            data={evidence}
            scope={scope}
            mode={mode}
            target={target}
            days={days}
            result={result}
          />
        </>
      )}
    </details>
  );
}

function ObjectiveSummary({
  mode,
  secondaryDays,
  result
}: {
  mode: ObjectiveMode;
  secondaryDays: number | null;
  result: ReturnType<typeof objectiveResult>;
}) {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 3 });
  return (
    <summary>
      {t(
        'serviceMap.context.' +
          { REQUESTS: 'slo', METRIC: 'metricSlo', MONITOR: 'monitorSlo', TIME_SLICE: 'sliceSlo' }[mode]
      )}
      {secondaryDays !== null && ' · ' + t('serviceMap.context.days', { count: secondaryDays })}
      <span data-missed={result?.met === false}>{result ? format.format(result.values.successRate) : '—'}</span>
    </summary>
  );
}
