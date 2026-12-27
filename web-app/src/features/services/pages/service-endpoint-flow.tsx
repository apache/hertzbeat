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

import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { useEndpointFlow } from '../controller/use-endpoint-requests';
import type { EndpointFlowVisit } from '../model/endpoint-flow';
import { useEndpointFlowVisit } from '../controller/use-endpoint-flow-visit';
import { EndpointDisclosure } from '../components/endpoint-request-details';

const EndpointFlowExplorer = lazy(async () => ({
  default: (await import('../components/endpoint-flow-explorer')).EndpointFlowExplorer
}));

type Props = { scope: string; revision: number; query: ServicesQuery };

export function EndpointFlowDisclosure(props: Props) {
  const { t } = useTranslation();
  const visit = useEndpointFlowVisit(props.scope, props.query);
  return (
    <EndpointDisclosure
      title={t('services.endpointFlow.title')}
      expanded={visit.position.expanded}
      onExpandedChange={expanded => visit.change({ expanded })}
    >
      <FlowContent {...props} visit={visit} />
    </EndpointDisclosure>
  );
}

function FlowContent({ scope, revision, query, visit }: Props & { visit: EndpointFlowVisit }) {
  const { t } = useTranslation();
  const { result, refreshing } = useEndpointFlow(scope, revision);
  if (result.kind !== 'ready')
    return <p role="status">{t('services.state.' + (result.kind === 'idle' ? 'loading' : result.kind))}</p>;
  return (
    <Suspense fallback={<p role="status">{t('services.state.loading')}</p>}>
      <EndpointFlowExplorer data={result.data} scope={scope} query={query} visit={visit} refreshing={refreshing} />
    </Suspense>
  );
}
