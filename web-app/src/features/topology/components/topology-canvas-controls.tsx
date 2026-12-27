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

import { AimOutlined, MinusOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

import styles from './topology-page.module.css';

type Props = {
  embedded?: boolean;
  scale: number;
  refreshing: boolean;
  onFit: () => void;
  onRefresh: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
};

export function TopologyCanvasControls({ embedded, scale, refreshing, onFit, onRefresh, onZoomIn, onZoomOut }: Props) {
  const { t } = useTranslation();
  const scaleText = `${Number((scale * 100).toFixed(1))}%`;
  return (
    <Space.Compact className={embedded ? styles.panelControls : styles.canvasControls}>
      <Button icon={<MinusOutlined />} aria-label={t('topology.canvas.zoomOut')} onClick={onZoomOut} />
      <Typography.Text className={styles.canvasScale!}>{scaleText}</Typography.Text>
      <Button icon={<PlusOutlined />} aria-label={t('topology.canvas.zoomIn')} onClick={onZoomIn} />
      <Button icon={<AimOutlined />} aria-label={t('topology.toolbar.fit')} onClick={onFit} />
      <Button icon={<ReloadOutlined />} aria-label={t('common.refresh')} loading={refreshing} onClick={onRefresh} />
    </Space.Compact>
  );
}
