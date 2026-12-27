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

import { serviceMapDisplayKeys } from '../model/service-map-query';
import { serviceMapFacetLabel } from '@/shared/navigation/service-map-panel';
import type { TopologyPageActions } from '../model/topology-page-contract';
import type { TopologyQuery } from '../model/topology-model';
import { Select, Space, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ServiceMapDisplay } from '@/shared/navigation/service-map-panel';
import type { TopologyInteraction, TopologyPresentation } from '../model/topology-view-model';
import styles from './topology-page.module.css';

type Props = {
  groupBy: ServiceMapDisplay['groupBy'];
  nodes: TopologyPresentation['graph']['nodes'];
  selected: TopologyInteraction['selected'];
  select: (id: string) => void;
};
// The group navigator selects real nodes; never replace observed calls with synthetic edges.
export function ServiceMapGroups({ groupBy, nodes, selected, select }: Props) {
  const { t } = useTranslation();
  if (!groupBy || !nodes.length) return null;
  const groups = new Map<string, { label: string; value: string }[]>();
  for (const node of nodes) {
    const name = node.observation?.profile[groupBy] || t('serviceMap.otherServices');
    const items = groups.get(name) ?? [];
    items.push({ label: node.displayLabel ?? node.observation?.name ?? node.entityName, value: node.id });
    groups.set(name, items);
  }
  const label = t('serviceMap.groupBy') + ' · ' + t('serviceMap.' + groupBy);
  return (
    <Select
      className={styles.mapGroups!}
      aria-label={label}
      placeholder={label}
      value={selected.kind === 'node' ? selected.nodeId : null}
      options={Array.from(groups, ([name, options]) => ({ label: name, options }))}
      popupMatchSelectWidth={false}
      onChange={select}
    />
  );
}

export function MapDisplayTags({
  query,
  changeScope
}: {
  query: TopologyQuery;
  changeScope: TopologyPageActions['changeScope'];
}) {
  const { t } = useTranslation();
  const active = serviceMapDisplayKeys.filter(field => query[field]);
  if (!active.length) return null;
  return (
    <Space wrap size={4}>
      {active.map(field => {
        const value = query[field]!;
        const label =
          field === 'groupBy'
            ? 'serviceMap.' + value
            : field === 'search'
              ? undefined
              : serviceMapFacetLabel(field, value);
        const name = field === 'search' ? 'explore.serviceName' : 'serviceMap.' + field;
        return (
          <Tag
            key={field}
            closable
            onClose={event => {
              event.preventDefault();
              changeScope({ [field]: undefined });
            }}
          >
            {t(name)} · {label ? t(label) : value}
          </Tag>
        );
      })}
    </Space>
  );
}
