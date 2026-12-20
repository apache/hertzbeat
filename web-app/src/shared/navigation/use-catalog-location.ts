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

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { z } from 'zod';
import { entityRoutePaths } from './app-paths';

export const catalogStateSchema = z.object({
  serviceMapSearch: z
    .string()
    .max(8192)
    .startsWith('?')
    .refine(search => new URLSearchParams(search).get('sourceKind') === 'otlp-trace-call')
    .optional()
    .catch(undefined),
  serviceListSearch: z.string().max(8192).startsWith('?').optional().catch(undefined),
  catalogDrawerEntry: z.literal(true).optional().catch(undefined),
  catalogReturn: z
    .string()
    .max(8192)
    .refine(path => path === entityRoutePaths.list || path.startsWith(entityRoutePaths.list + '?'))
    .optional()
    .catch(undefined)
});

export function useCatalogLocation() {
  const location = useLocation();
  const state = useMemo(() => catalogStateSchema.safeParse(location.state).data, [location.state]);
  return { ...location, state };
}
