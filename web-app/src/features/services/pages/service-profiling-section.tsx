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

import { ServiceProfilingPanel } from '../components/service-profiling-panel';
import { useServiceProfiling } from '../controller/use-service-profiling';
import { serviceProviderScope } from '../model/service-provider-scope';
import type { ServicesViewModel } from '../model/services-model';

export function ServiceProfilingSection({
  state,
  workspaceId
}: {
  state: Pick<ServicesViewModel, 'query'>;
  workspaceId: string;
}) {
  const scope = serviceProviderScope(state);
  const data = useServiceProfiling(scope?.params, workspaceId);
  return scope ? (
    <ServiceProfilingPanel
      data={data}
      timeWindow={scope.window}
      timeZone={state.query.timeZone ?? 'UTC'}
      viewKey={String(workspaceId)}
    />
  ) : null;
}
