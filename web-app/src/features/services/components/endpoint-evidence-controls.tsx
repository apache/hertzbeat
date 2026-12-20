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

import { Button, Segmented, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import type { EndpointRequestsProps } from '../model/services-model';

import type { EndpointRequest } from '../model/endpoint-requests';
import { buildResourceSamplePath } from '../model/services-navigation';
import styles from './services-view.module.css';
import observed from './observed-service.module.css';

type Controls = Pick<EndpointRequestsProps, 'actions' | 'selection'>;
type View = NonNullable<Controls['selection']['direction']> | 'all' | 'errors';

export function EndpointViews({ selection, actions }: Controls) {
  const { t } = useTranslation();
  return (
    <Segmented<View>
      className={observed.views ?? ''}
      aria-label={t('services.endpointRequests.view')}
      value={selection.direction ?? (selection.errorsOnly ? 'errors' : 'all')}
      options={[
        { value: 'all', label: t('services.requests') },
        { value: 'errors', label: t('services.errorRequests') },
        { value: 'upstream', label: t('serviceMap.upstream') },
        { value: 'downstream', label: t('serviceMap.downstream') }
      ]}
      onChange={view =>
        actions.selectEndpoint({
          ...selection,
          direction: view === 'upstream' || view === 'downstream' ? view : undefined,
          errorsOnly: view === 'errors',
          page: 0
        })
      }
    />
  );
}

export function EndpointPageButtons({ selection, actions, hasNext }: Controls & { hasNext: boolean }) {
  const { t } = useTranslation();
  const { page } = selection;
  if (page === 0 && !hasNext) return null;
  const change = (next: number) => actions.selectEndpoint({ ...selection, page: next });
  return (
    <Space>
      <Button type="text" size="small" disabled={page === 0} onClick={() => change(page - 1)}>
        {t('serviceMap.previousResources')}
      </Button>
      <Button type="text" size="small" disabled={!hasNext} onClick={() => change(page + 1)}>
        {t('serviceMap.nextResources')}
      </Button>
    </Space>
  );
}

type SampleLinkProps = {
  query: EndpointRequestsProps['state']['query'];
  sample: Pick<EndpointRequest, 'traceId' | 'spanId' | 'sampleTime'>;
  open: EndpointRequestsProps['actions']['open'];
  related?: boolean;
};

export function EndpointSampleLink({ query, sample, open, related }: SampleLinkProps) {
  const { t } = useTranslation();
  const path = buildResourceSamplePath(query, sample, related ? 'related' : 'endpoint');
  return (
    path && (
      <Button
        type="link"
        className={styles.serviceLink ?? ''}
        onClick={() => open(path)}
        aria-label={t('exploreLog.openTrace') + ' · ' + sample.spanId}
      >
        {t('exploreLog.openTrace')}
      </Button>
    )
  );
}
