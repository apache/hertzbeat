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

import type { ExploreLogPreferenceScope } from '../model/explore-log-display-preferences';
import type { LogFacetWorkspace } from '../model/explore-log-facet-workspace';
import { ExploreLogFacets, type ExploreLogFacetsProps } from '../components/explore-log-facets';
import { WorkspaceFacetCatalog } from '../components/workspace-facet-catalog';
import { useWorkspaceFacetCatalog } from '../controller/use-workspace-facet-catalog';

export function WorkspaceLogFacetDictionary({
  scope,
  workspace,
  ...props
}: ExploreLogFacetsProps & {
  scope: ExploreLogPreferenceScope;
  workspace: LogFacetWorkspace;
}) {
  const state = useWorkspaceFacetCatalog(scope);
  const observed = props.fields.data?.state === 'ready' ? props.fields.data.fields.map(field => field.id) : [];
  return (
    <ExploreLogFacets
      {...props}
      workspace={workspace}
      definitions={state.data?.definitions}
      catalogAction={<WorkspaceFacetCatalog state={state} observed={observed} visibility={workspace.fieldVisibility} />}
    />
  );
}
