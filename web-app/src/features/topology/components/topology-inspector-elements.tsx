/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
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

import { ExportOutlined, LineChartOutlined } from '@ant-design/icons';
import { Button, Divider, Space, Tag, Typography } from 'antd';

import type { ExactTimeWindow } from '@/shared/query-context';

import type { TopologyPageActions } from '../model/topology-page-contract';
import type { TopologyQuery } from '../model/topology-model';
import type { TopologyInspectorSelection } from '../model/topology-inspector-model';
import styles from './topology-inspector.module.css';

export type CallEvidence = (selected: TopologyInspectorSelection, query: TopologyQuery) => React.ReactNode;

export type TopologyInspectorProps = {
  evidence?: React.ReactNode;
  selected: TopologyInspectorSelection;
  window: ExactTimeWindow | undefined;
  actions: Pick<TopologyPageActions, 'openEntity' | 'querySignals'>;
};

export type NodeInspectorSelection = Extract<TopologyInspectorSelection, { kind: 'node' }>;
export type EdgeInspectorSelection = Extract<TopologyInspectorSelection, { kind: 'edge' }>;

type TitleProps = { title: string; tags: string[]; titleRef?: React.Ref<HTMLElement> | undefined };

export function InspectorTitle({ title, tags, titleRef }: TitleProps) {
  return (
    <div className={styles.inspectorTitle}>
      <Typography.Title level={4} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>
        {title}
      </Typography.Title>
      <Space size={4} wrap>
        {tags.filter(Boolean).map(tag => (
          <Tag key={tag}>{tag}</Tag>
        ))}
      </Space>
    </div>
  );
}

export function InspectorSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={styles.inspectorSection}>
      <Typography.Text strong>{title}</Typography.Text>
      {children}
    </section>
  );
}

export function InspectorActions({
  openLabel,
  queryLabel,
  canQuery,
  onOpen,
  onQuery,
  alternatives
}: {
  openLabel: string;
  queryLabel: string;
  canQuery: boolean;
  onOpen: (() => void) | undefined;
  onQuery: () => void;
  alternatives?: { label: string; open: () => void }[];
}) {
  return (
    <div className={styles.inspectorActions}>
      <Divider />
      {onOpen && (
        <Button type="primary" block icon={<ExportOutlined />} aria-label={openLabel} onClick={onOpen}>
          {openLabel}
        </Button>
      )}
      <Button block icon={<LineChartOutlined />} aria-label={queryLabel} disabled={!canQuery} onClick={onQuery}>
        {queryLabel}
      </Button>
      {alternatives?.length ? (
        <Space wrap>
          {alternatives.map(action => (
            <Button key={action.label} onClick={action.open}>
              {action.label}
            </Button>
          ))}
        </Space>
      ) : null}
    </div>
  );
}
