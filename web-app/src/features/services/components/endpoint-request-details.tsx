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

import { Button, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { TFunction } from 'i18next';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { OperationalCommandBar, OperationalSection } from '@/shared/operational-page';
import { formatShortLocalTime } from '@/shared/time';
import type { EndpointDependencyPage, EndpointRequest, EndpointRequestPage } from '../model/endpoint-requests';
import type { EndpointRequestsProps, ServiceRead } from '../model/services-model';
import { EndpointDependencyTable } from './endpoint-dependency-table';
import { EndpointPageButtons, EndpointSampleLink, EndpointViews } from './endpoint-evidence-controls';
import styles from './observed-service.module.css';

type RequestDetailsProps = EndpointRequestsProps & {
  requests: ServiceRead<EndpointRequestPage>;
  dependencies: ServiceRead<EndpointDependencyPage>;
  requestTime?: ReactNode;
  dependencyMap?: ReactNode;
  children?: ReactNode;
};

export function EndpointRequestDetails(props: RequestDetailsProps) {
  const { state, actions, selection, requests, dependencies, children } = props;
  const { t } = useTranslation();
  const heading = useRef<HTMLSpanElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const title = endpointTitle(props, t);
  const scope = [state.query.serviceNamespace, state.timeLabel].filter(Boolean).join(' · ');
  const active = selection.direction ? dependencies : requests;
  const showRequestTime = requests.kind === 'loading' || (requests.kind === 'ready' && requests.data.observed);
  return (
    <OperationalSection
      title={
        <span ref={heading} tabIndex={-1}>
          {title}
        </span>
      }
      description={scope}
      actions={
        <Button type="text" onClick={() => actions.selectEndpoint(undefined)}>
          {t('services.endpointRequests.back')}
        </Button>
      }
    >
      <OperationalCommandBar wrap primary={<EndpointViews selection={selection} actions={actions} />} />
      <EndpointEvidence {...props} />
      <EndpointPageButtons
        selection={selection}
        actions={actions}
        hasNext={active.kind === 'ready' && active.data.hasNext}
      />
      {state.validWindow && (
        <EndpointDisclosure title={t('services.endpointLatency.title')}>{children}</EndpointDisclosure>
      )}
      {state.validWindow && showRequestTime && props.requestTime}
      {state.validWindow && showRequestTime && props.dependencyMap}
    </OperationalSection>
  );
}

function EndpointEvidence(props: RequestDetailsProps) {
  const { requests, actions, state, selection, dependencies } = props;
  const { t } = useTranslation();
  if (!state.validWindow) return <p role="status">{t('services.invalidWindow')}</p>;
  if (requests.kind !== 'ready') return <p role="status">{t(`services.state.${requests.kind}`)}</p>;
  if (!requests.data.observed) return <p role="status">{t('services.state.empty')}</p>;
  if (selection.direction) return <EndpointDependencyTable {...props} result={dependencies} />;
  return (
    <Table<EndpointRequest>
      size="small"
      rowKey={row => row.traceId + '/' + row.spanId}
      dataSource={requests.data.rows}
      columns={requestColumns(t, state.query, actions.open)}
      pagination={false}
      scroll={{ x: 420 }}
      locale={{ emptyText: t('services.endpointRequests.empty') }}
    />
  );
}

type DisclosureProps = {
  title: string;
  children?: ReactNode;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

export function EndpointDisclosure({ title, children, expanded, onExpandedChange }: DisclosureProps) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = expanded ?? localOpen;
  return (
    <details open={open} className={styles.evidenceSection}>
      <summary
        onClick={event => {
          // A native toggle can arrive after the next navigation and replace its history entry.
          event.preventDefault();
          (onExpandedChange ?? setLocalOpen)(!open);
        }}
      >
        {title}
      </summary>
      {open && children}
    </details>
  );
}

function requestColumns(
  t: TFunction,
  query: EndpointRequestsProps['state']['query'],
  open: EndpointRequestsProps['actions']['open']
): ColumnsType<EndpointRequest> {
  return [
    {
      title: t('explore.time'),
      key: 'time',
      render: (_, row) => (
        <time dateTime={new Date(row.sampleTime).toISOString()}>
          {formatShortLocalTime(row.sampleTime, { milliseconds: true, timeZone: query.timeZone ?? 'UTC' })}
        </time>
      )
    },
    {
      title: t('services.endpointRequests.duration'),
      dataIndex: 'durationMs',
      align: 'right',
      render: (value: EndpointRequest['durationMs']) =>
        value === null ? t('services.unknown') : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ms`
    },
    {
      title: t('exploreTrace.status'),
      key: 'error',
      render: (_, row) => (row.error ? t('serviceMap.sampleError') : '—')
    },
    {
      title: t('explore.trace'),
      key: 'trace',
      render: (_, row) => <EndpointSampleLink query={query} sample={row} open={open} />
    }
  ];
}

function endpointTitle({ state, selection, requests }: RequestDetailsProps, t: TFunction) {
  const endpoint =
    state.resources?.kind === 'ready'
      ? state.resources.data.rows.find(row => row.traceId === selection.traceId && row.spanId === selection.spanId)
      : undefined;
  return requests.kind === 'ready' && requests.data.observed
    ? (requests.data.resource ?? t('services.unnamedOperation'))
    : (endpoint?.resource ?? endpoint?.operation ?? t('services.endpoints'));
}
