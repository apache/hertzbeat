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

import { describe, expect, it } from 'vitest';
import { parseServiceInfrastructureInsights } from './service-infrastructure-insights';

const window = { from: 1000, to: 2000 };
const row = {
  kind: 'CONTAINER_WAITING',
  namespace: 'orders-blue',
  pod: 'canary',
  uid: 'pod-uid',
  container: 'orders',
  reason: 'CrashLoopBackOff',
  samples: 5,
  firstSeenAt: 1250,
  seenAt: 2000,
  query: '{__name__="kube_pod_container_status_waiting_reason",pod="canary"}'
};
const ready = {
  start: 1000,
  end: 2000,
  status: 'READY',
  observedContainers: 2,
  observations: 84,
  totalFindings: 1,
  findings: [row]
};

describe('Kubernetes infrastructure insights', () => {
  it('retains source series, real timestamps and findings with partial coverage', () => {
    for (const status of ['READY', 'INSUFFICIENT_DATA']) {
      const data = { ...ready, status };
      expect(parseServiceInfrastructureInsights(data, window)).toEqual(data);
    }
  });

  it('accepts missing observations separately from observed containers without findings', () => {
    for (const data of [
      { ...ready, status: 'NO_DATA', observedContainers: 0, observations: 0, findings: [], totalFindings: 0 },
      { ...ready, findings: [], totalFindings: 0 },
      { ...ready, status: 'INSUFFICIENT_DATA', findings: [], totalFindings: 0 }
    ]) {
      expect(parseServiceInfrastructureInsights(data, window)).toEqual(data);
    }
  });

  it('rejects stale windows, impossible coverage and ambiguous sample rows', () => {
    for (const invalid of [
      { ...ready, end: 1999 },
      { ...ready, status: 'NO_DATA' },
      { ...ready, totalFindings: 3 },
      { ...ready, observations: 4 },
      { ...ready, findings: [{ ...row, firstSeenAt: 999 }] },
      { ...ready, findings: [{ ...row, seenAt: 2001 }] },
      { ...ready, findings: [{ ...row, firstSeenAt: 2000 }] },
      { ...ready, findings: [{ ...row, uid: ' ' }] },
      { ...ready, findings: [{ ...row, samples: 1 }] },
      { ...ready, findings: [{ ...row, query: '' }] },
      { ...ready, totalFindings: 2, findings: [row, row] }
    ]) {
      expect(() => parseServiceInfrastructureInsights(invalid, window)).toThrow();
    }
  });
});
