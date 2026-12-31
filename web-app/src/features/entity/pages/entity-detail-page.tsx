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

import { useSearchParams } from 'react-router-dom';
import { buildCatalogIntakePath } from '@/shared/navigation/catalog-intake';
import { readCatalogDeployment } from '@/shared/navigation/catalog-deployment';
import { catalogServiceIdentity } from '../model/catalog-service-identity';
import { ServiceDependencyAction } from './service-dependency-action';
import { EntityDetailView } from '../components';
import { useEntityDetailController } from '../controller';

export function EntityDetailPage() {
  const { state, actions } = useEntityDetailController();
  const [params] = useSearchParams();
  const deployment = readCatalogDeployment(params);
  const service =
    state.evidence.kind === 'ready'
      ? catalogServiceIdentity(state.evidence.detail.entity, state.evidence.detail.identities, deployment)
      : undefined;
  const id = state.evidence.kind === 'ready' ? state.evidence.detail.entity.id : undefined;
  const dependencies =
    id && service && state.canWrite ? (
      <ServiceDependencyAction
        sourceEntityId={id}
        scope={{ serviceName: service.name, serviceNamespace: service.namespace, environment: service.environment }}
        chooseEnvironment={!deployment}
      />
    ) : undefined;
  const intakePath = id && service ? buildCatalogIntakePath(service, id, deployment) : undefined;
  return <EntityDetailView state={state} actions={{ ...actions, dependencies, intakePath }} />;
}
