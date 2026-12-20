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
import { useNormalizationAccess } from '../controller/use-normalization-access';
import { useSearchParams } from 'react-router-dom';
import { parseServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceRuntimeSlot } from '../components/service-runtime-section';
import { ObservedServicePage } from './observed-service-page';
import { ServicesView } from '../components/services-view';
import { useServicesController } from '../controller/use-services-controller';

const NormalizationRuleDrawer = lazy(async () => ({
  default: (await import('./normalization-rule-drawer')).NormalizationRuleDrawer
}));

export function ServicesPage({ RuntimeMetrics }: ServiceRuntimeSlot) {
  const [params] = useSearchParams();
  const query = parseServicesQuery(params);
  return query.observed && !query.entityId ? (
    <ObservedServicePage RuntimeMetrics={RuntimeMetrics} query={query} />
  ) : (
    <ServiceDirectoryPage />
  );
}

function ServiceDirectoryPage() {
  const { state, actions } = useServicesController();
  const { owner, editing, edit } = useNormalizationAccess();
  return (
    <>
      <ServicesView state={state} actions={owner ? { ...actions, manageNormalization: () => edit(owner) } : actions} />
      {owner && editing === owner && (
        <Suspense fallback={null}>
          <NormalizationRuleDrawer key={owner} query={state.query} close={() => edit(undefined)} />
        </Suspense>
      )}
    </>
  );
}
