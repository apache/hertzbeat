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

import { z } from 'zod';

export const endpointChartView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('latency') }).strict(),
  z
    .object({
      kind: z.literal('request-time'),
      mode: z.enum(['average', 'total', 'share']),
      group: z.enum(['service', 'resource'])
    })
    .strict()
]);

export type EndpointChartView = z.infer<typeof endpointChartView>;
export type EndpointTimeView = Extract<EndpointChartView, { kind: 'request-time' }>;
export type EndpointChartScope = {
  version: 1;
  serviceName: string;
  serviceNamespace?: string;
  environment?: string;
  resource: string;
  view: EndpointChartView;
};
