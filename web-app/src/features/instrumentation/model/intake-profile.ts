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

import type { IntakeProfile, IntakeProfilesResponse } from './instrumentation-v2-contract';

// Keep the operator's shortest-to-most-managed route order independent of backend response order.
export const INTAKE_PROFILE_KINDS = ['server', 'hertzbeat_collector', 'external_otel_collector'] as const;

export type IntakeProfileKind = (typeof INTAKE_PROFILE_KINDS)[number];

type Profile = IntakeProfile;
type Transport = keyof Profile['endpoints'];
type Endpoint = NonNullable<Profile['endpoints'][Transport]>;

export function intakeEndpointEntries(profile: Profile): Array<[Transport, Endpoint]> {
  const entries: Array<[Transport, Endpoint]> = [];
  if (profile.endpoints.http_protobuf) entries.push(['http_protobuf', profile.endpoints.http_protobuf]);
  if (profile.endpoints.grpc) entries.push(['grpc', profile.endpoints.grpc]);
  return entries;
}

export function profileRequiresToken(profile: Profile | undefined) {
  return profile?.availability === 'available' && profile.authentication === 'bearer_token';
}

const hybridSenders = new Set([
  'hertzbeat_hybrid_collector',
  'hertzbeat_host_metrics',
  'hertzbeat_file_logs',
  'nginx',
  'hertzbeat_prometheus'
]);
const httpSenders = new Set(['ruby_sdk', 'rust_sdk', 'elixir_sdk', 'cpp_sdk', 'swift_sdk', ...hybridSenders, 'vector']);

export function guideTransports(recipeId: string | undefined, profile: IntakeProfile | undefined) {
  if (profile?.availability !== 'available' || intakeIssue(recipeId, profile)) return [];
  return intakeEndpointEntries(profile)
    .map(([transport]) => transport)
    .filter(transport => transport === 'http_protobuf' || !httpSenders.has(recipeId ?? ''));
}

export function intakeIssue(recipeId: string | undefined, profile: IntakeProfile | undefined) {
  if (!recipeId || profile?.availability !== 'available') return undefined;
  if (!profile.endpoints.http_protobuf && httpSenders.has(recipeId)) return 'httpRequired' as const;
  if (hybridSenders.has(recipeId) && profile.authentication !== 'bearer_token') return 'hybridAuthRequired' as const;
  return undefined;
}

export function profileCanRender(profile: Profile | undefined, token: string) {
  if (profile?.availability !== 'available') return false;
  if (profile.authentication === 'none') return true;
  return profile.authentication === 'bearer_token' && validIntakeToken(token);
}

export function profilesForKind(profiles: IntakeProfilesResponse, kind: IntakeProfileKind) {
  return profiles.profiles.filter(profile => profile.kind === kind);
}

export function validIntakeToken(token: string) {
  return /^[A-Za-z0-9._~-]{8,4096}$/.test(token.trim());
}

export function sameIntakeTarget(selected: IntakeProfile | undefined, rendered: IntakeProfile) {
  if (selected?.availability !== 'available' || rendered.availability !== 'available') return false;
  return (
    selected.id === rendered.id &&
    selected.kind === rendered.kind &&
    selected.collectorId === rendered.collectorId &&
    selected.authentication === rendered.authentication &&
    selected.authorizationHeader === rendered.authorizationHeader &&
    (['http_protobuf', 'grpc'] as const).every(
      protocol =>
        selected.endpoints[protocol]?.url === rendered.endpoints[protocol]?.url &&
        selected.endpoints[protocol]?.security === rendered.endpoints[protocol]?.security
    )
  );
}
