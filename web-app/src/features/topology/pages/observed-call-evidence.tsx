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
    if (selected.kind === 'edge') {
      const { source, target, edge } = selected;
      if (!source || !target || edge.relationSource !== serviceCallSource) return null;
      return <ServiceMapTrendPanel {...scope} source={source} target={target} />;
    }
    if (selected.node.entityType !== 'service') return null;
    return (
      <>
        <ServiceMapTrendPanel {...scope} source={selected.node} />
        <ObservedServiceContext edit={edit} key={selected.node.id} source={selected.node} {...scope}>
          <ObservedCalls selected={selected} query={query} />
        </ObservedServiceContext>
      </>
    );
  };
