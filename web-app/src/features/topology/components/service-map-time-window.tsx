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

import { ClockCircleOutlined } from '@ant-design/icons';
import { Button, Dropdown } from 'antd';
import { useTranslation } from 'react-i18next';
import { createGlobalTimeState, globalTimeRanges, globalTimeWindow, updateGlobalRange } from '@/shared/time';
import type { TopologyPageActions } from '../model/topology-page-contract';
import type { TopologyQuery } from '../model/topology-model';
import { formatTopologyWindow } from '../model/topology-display';
import styles from './topology-page.module.css';

export function ServiceMapTimeWindow({
  query,
  changeScope
}: {
  query: TopologyQuery;
  changeScope: TopologyPageActions['changeScope'];
}) {
  const { t, i18n } = useTranslation();
  const value = formatTopologyWindow(query.window, i18n.resolvedLanguage || i18n.language, query.timeZone);
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: globalTimeRanges.map(range => ({
          key: range,
          label: t('shell.time.rangeOption', { range }),
          onClick: () => {
            const now = Date.now();
            changeScope({ window: globalTimeWindow(updateGlobalRange(createGlobalTimeState(now), range, now)) });
          }
        }))
      }}
    >
      <Button
        className={styles.windowControl ?? ''}
        icon={<ClockCircleOutlined />}
        aria-label={t('services.timeRange') + ' · ' + value}
        aria-haspopup="menu"
      >
        {value}
      </Button>
    </Dropdown>
  );
}
