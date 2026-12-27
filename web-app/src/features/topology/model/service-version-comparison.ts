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

export type VersionPair = { baseline: string; comparison: string };
type VersionRequests = { version: string; requests: number; errors: number };
type VersionLatency = VersionRequests & { latencyP95Ms: number | null };
type VersionEndpoint = VersionLatency & { name: string };
export type VersionError = {
  version: string;
  name: string;
  requests: number;
  traceId: string;
  spanId: string;
  seenAt: number;
};
export type ServiceVersionComparison = {
  totals: VersionLatency[];
  traffic: (VersionRequests & { start: number })[];
  endpoints: VersionEndpoint[];
  errorTypes: VersionError[];
  endpointTotal: number;
  errorTypeTotal: number;
};

export function comparableVersions(versions: string[]) {
  return versions.filter(version => {
    if (version.length > 128 || !version.trim()) return false;
    return Array.from(version).every(character => {
      const code = character.charCodeAt(0);
      return code > 31 && (code < 127 || code > 159);
    });
  });
}

export function pairVersionEvidence<T extends { name: string; version: string }>(items: T[], pair: VersionPair) {
  const groups = new Map<string, { name: string; baseline?: T; comparison?: T }>();
  for (const item of items) {
    const group = groups.get(item.name) ?? { name: item.name };
    const side = item.version === pair.baseline ? 'baseline' : 'comparison';
    group[side] = item;
    groups.set(item.name, group);
  }
  return [...groups.values()];
}
