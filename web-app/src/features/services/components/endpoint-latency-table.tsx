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
import type { TFunction } from 'i18next';
import type { ServiceResourcePage } from '@/shared/service-catalog/service-resource-api';
import type { EndpointViewProps } from '../model/services-model';
import styles from './services-view.module.css';

type Resource = ServiceResourcePage['rows'][number];
export type LatencyControl = { open: string | undefined; toggle: (row: Resource) => void };

export function latencyExpansion(
  state: EndpointViewProps['state'],
  Latency: EndpointViewProps['EndpointLatency'],
  revision: number,
  open: string | undefined,
  setOpen: (key: string | undefined) => void
) {
  if (!Latency || state.query.resourceView === 'database') return { latency: undefined, table: {} };
  const latency: LatencyControl = {
    open,
    toggle: row => {
      const key = resourceKey(row);
      setOpen(open === key ? undefined : key);
    }
  };
  return {
    latency,
    table: {
      expandable: {
        showExpandColumn: false,
        expandedRowKeys: open ? [open] : [],
        expandedRowRender: (row: Resource, _index: number, _indent: number, expanded: boolean) =>
          expanded ? <Latency state={state} sample={row} revision={revision} /> : null
      }
    }
  };
}

export function resourceKey(row: Resource) {
  return JSON.stringify([row.databaseSystem, row.databaseName, row.operation, row.resource]);
}

export function latencyCell(value: number | null, row: Resource, t: TFunction, control: LatencyControl | undefined) {
  if (value === null) return t('services.unknown');
  const label = `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ms`;
  if (!control) return label;
  return (
    <Button
      type="link"
      className={styles.serviceLink ?? ''}
      aria-label={`${t('services.endpointLatency.title')} · ${row.resource ?? row.operation ?? t('services.unnamedOperation')} · ${label}`}
      aria-expanded={control.open === resourceKey(row)}
      onClick={() => control.toggle(row)}
    >
      {label}
    </Button>
  );
}
