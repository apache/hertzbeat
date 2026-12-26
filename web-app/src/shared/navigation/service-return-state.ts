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

import { z } from 'zod';
import { canonicalServicesReturnPath } from './services-path';
import { catalogStateSchema } from './use-catalog-location';

const serviceReturn = z.object({
  serviceMapReturn: z.object({
    path: z.string(),
    catalog: catalogStateSchema.optional(),
    endpointFlow: z.record(z.string(), z.unknown())
  })
});

export function serviceReturnState(path: string, state: unknown) {
  const pending = serviceReturn.safeParse(state).data?.serviceMapReturn;
  if (!pending || pending.path !== path || !canonicalServicesReturnPath(path)) return;
  // The destination validates the flow selection against its user, workspace and endpoint scope.
  return { ...pending.catalog, endpointFlow: pending.endpointFlow };
}
