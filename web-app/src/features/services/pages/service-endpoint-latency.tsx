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

import { EndpointLatencyEvidence } from '../components/endpoint-latency-evidence';
import type { ReactNode } from 'react';
import { useEndpointLatency } from '../controller/use-endpoint-latency';
import { endpointSampleParams } from '../model/service-provider-scope';
import type { EndpointLatencyProps } from '../model/services-model';

export function ServiceEndpointLatency({
  state,
  sample,
  revision,
  action
}: EndpointLatencyProps & { action?: ReactNode }) {
  const params = endpointSampleParams(state, sample);
  const data = useEndpointLatency(params?.toString(), revision);
  return <EndpointLatencyEvidence data={data} action={action} />;
}
