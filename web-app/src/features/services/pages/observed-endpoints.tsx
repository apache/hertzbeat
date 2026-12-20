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

import { Button, Flex } from 'antd';
import type { PropsWithChildren } from 'react';
import { OperationalCommandBar } from '@/shared/operational-page';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { ObservedServiceResources } from '../components/observed-service-resources';
import { useObservedEndpoints } from '../controller/use-observed-endpoints';
import { ServiceEndpointLatency } from './service-endpoint-latency';
import { ServiceEndpointRequests } from './service-endpoint-requests';
import { ServiceRequestTime } from './service-request-time';
import styles from '../components/observed-service.module.css';

export function ObservedEndpoints({ query, children }: PropsWithChildren<{ query: ServicesQuery }>) {
  const { t } = useTranslation();
  const { state, actions, revision, refresh } = useObservedEndpoints(query);
  const selection = query.endpointSelection;
  return (
    <>
      <OperationalCommandBar
        wrap
        alignControls
        primary={
          <Flex className={styles.actions} align="center" wrap>
            {children}
          </Flex>
        }
        secondary={
          <Button onClick={refresh} loading={state.resources.kind === 'loading'}>
            {t('common.refresh')}
          </Button>
        }
      />
      {selection ? (
        <ServiceEndpointRequests {...{ state, actions, revision, selection }} />
      ) : (
        <>
          <ObservedServiceResources {...{ state, actions, revision }} EndpointLatency={ServiceEndpointLatency} />
          <ServiceRequestTime state={state} revision={revision} />
        </>
      )}
    </>
  );
}
