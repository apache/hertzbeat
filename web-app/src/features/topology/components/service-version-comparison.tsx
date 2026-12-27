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

import { Button, Drawer, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTimeRange } from '@/shared/time';
import type { ServiceTrendScope } from '../model/service-trend';
import type { ServiceVersionComparison, VersionPair } from '../model/service-version-comparison';
import { ServiceVersionEvidence } from './service-version-evidence';
import styles from './service-version-comparison.module.css';

type Props = {
  scope: ServiceTrendScope;
  versions: string[];
  pair: VersionPair;
  data?: ServiceVersionComparison | undefined;
  failure?: string | undefined;
  close: () => void;
  change: (pair: VersionPair) => void;
  retry: () => void;
};

export function ServiceVersionComparisonDrawer({ scope, versions, pair, data, failure, close, change, retry }: Props) {
  const { t } = useTranslation();
  const name = scope.source.observation?.name ?? scope.source.entityName;
  return (
    <Drawer
      open
      onClose={close}
      width="min(1000px, 94vw)"
      title={t('serviceMap.context.compareVersions') + ' · ' + name}
    >
      <div className={styles.scope}>
        <time>
          {formatShortLocalTimeRange(scope.window.from, scope.window.to, { date: true, timeZone: scope.zone })}
        </time>
        <div className={styles.versions}>
          <VersionChoice
            label={t('serviceMap.context.baselineVersion')}
            value={pair.baseline}
            versions={versions}
            change={baseline =>
              change({ baseline, comparison: baseline === pair.comparison ? pair.baseline : pair.comparison })
            }
          />
          <VersionChoice
            label={t('serviceMap.context.comparisonVersion')}
            value={pair.comparison}
            versions={versions}
            change={comparison =>
              change({ baseline: comparison === pair.baseline ? pair.comparison : pair.baseline, comparison })
            }
          />
        </div>
      </div>
      {!failure && data?.totals.length ? (
        <ServiceVersionEvidence scope={scope} data={data} pair={pair} />
      ) : (
        <p role="status">
          {t(failure ? 'topology.evidence.' + failure : data ? 'serviceMap.noSamples' : 'topology.evidence.loading')}
        </p>
      )}
      {failure && <Button onClick={retry}>{t('common.retry')}</Button>}
    </Drawer>
  );
}

function VersionChoice({
  label,
  value,
  versions,
  change
}: {
  label: string;
  value: string;
  versions: string[];
  change: (version: string) => void;
}) {
  return (
    <label className={styles.versionControl}>
      <span>{label}</span>
      <Select
        aria-label={label}
        value={value}
        options={versions.map(version => ({ value: version, label: version }))}
        onChange={change}
        virtual={false}
        popupMatchSelectWidth={false}
        classNames={{ popup: { root: styles.versionMenu ?? '' } }}
      />
    </label>
  );
}
