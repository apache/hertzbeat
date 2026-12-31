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

import { Badge, Space, theme } from 'antd';
import { useTranslation } from 'react-i18next';

import { runtimeHealthLabel, runtimeHealthStates, runtimeHealthToken } from '@/shared/service-catalog/runtime-health';
import { mapHealthState } from '../model/topology-map-display';
import type { TopologyPresentation } from '../model/topology-view-model';
import styles from './topology-page.module.css';

export function TopologyCanvasLegend({ presentation }: { presentation: TopologyPresentation }) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const observed = new Set(presentation.graph.nodes.map(node => mapHealthState(node.health)));
  return (
    <Space className={styles.canvasLegend!} size={12} wrap>
      {runtimeHealthStates
        .filter(state => observed.has(state))
        .map(state => (
          <Badge key={state} color={token[runtimeHealthToken(state)]} text={runtimeHealthLabel(t, state)} />
        ))}
      {observed.has('warning') && <Badge status="warning" text={t('topology.legend.warning')} />}
      <Badge color="var(--ant-color-primary)" text={t('topology.legend.selected')} />
    </Space>
  );
}
