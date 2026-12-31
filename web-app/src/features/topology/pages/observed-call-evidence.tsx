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

import { Fragment } from 'react';
import { peerBasis } from '../model/topology-contract';
import { serviceDeploymentLink } from '../model/topology-navigation-model';
import { DeploymentLink } from '../components/map-navigation-link';
import { ObservedServiceContext, type ServiceSettingsRequest } from './observed-service-context';
import type { CallEvidence } from '../components/topology-inspector-elements';
import { serviceCallSource } from '../model/topology-service-source';
import { ServiceMapTrendPanel } from './service-map-trend-panel';
import { ObservedCalls } from './service-map-dependency-table';

export const callEvidenceFor =
  (edit: (request: ServiceSettingsRequest) => void): CallEvidence =>
  (selected, query) => {
    if (query.sourceKind !== serviceCallSource || !query.window) return null;
    const scope = { window: query.window, zone: query.timeZone, hideInternal: query.hideInternal };
    const selectionId = selected.kind === 'edge' ? selected.edge.id : selected.node.id;
    const key = JSON.stringify([
      selectionId,
      scope.window.from,
      scope.window.to,
      scope.zone,
      scope.hideInternal !== false
    ]);
    if (selected.kind === 'edge') {
      const { source, target, edge } = selected;
      if (!source || !target || edge.relationSource !== serviceCallSource) return null;
      return <ServiceMapTrendPanel key={key} {...scope} source={source} target={target} />;
    }
    const calls = <ObservedCalls selected={selected} query={query} />;
    // A peer has observed calls but no service deployment or context of its own.
    if (selected.node.entityType !== 'service' || peerBasis(selected.node))
      return <Fragment key={key}>{calls}</Fragment>;
    return (
      <Fragment key={key}>
        <DeploymentLink link={serviceDeploymentLink(selected.node, query)} />
        <ServiceMapTrendPanel {...scope} source={selected.node} />
        <ObservedServiceContext edit={edit} source={selected.node} {...scope}>
          {calls}
        </ObservedServiceContext>
      </Fragment>
    );
  };
