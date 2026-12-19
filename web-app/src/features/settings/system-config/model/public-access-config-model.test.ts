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

import {
  buildPublicAccessConfigPayload,
  createPublicAccessConfigDraft,
  derivePublicAccessEndpoints,
  publicAccessConfigDraftValid,
  samePublicAccessConfig
} from './public-access-config-model';

describe('public access config model', () => {
  it('round-trips nullable persisted addresses through an editable draft', () => {
    const config = {
      publicBaseUrl: 'https://hertzbeat.example.test/base',
      serverOtlpHttpEndpoint: null,
      serverOtlpGrpcEndpoint: 'https://otel.example.test:4317'
    };

    const draft = createPublicAccessConfigDraft(config);

    expect(draft.serverOtlpHttpEndpoint).toBe('');
    expect(buildPublicAccessConfigPayload(draft)).toEqual(config);
    expect(samePublicAccessConfig(buildPublicAccessConfigPayload(draft), config)).toBe(true);
  });

  it('accepts empty optional addresses and rejects malformed public URLs', () => {
    expect(
      publicAccessConfigDraftValid({ publicBaseUrl: '', serverOtlpHttpEndpoint: '', serverOtlpGrpcEndpoint: '' })
    ).toBe(true);
    expect(
      publicAccessConfigDraftValid({
        publicBaseUrl: 'ftp://hertzbeat.example.test',
        serverOtlpHttpEndpoint: '',
        serverOtlpGrpcEndpoint: ''
      })
    ).toBe(false);
    expect(
      publicAccessConfigDraftValid({
        publicBaseUrl: 'https://user:secret@hertzbeat.example.test',
        serverOtlpHttpEndpoint: '',
        serverOtlpGrpcEndpoint: ''
      })
    ).toBe(false);
    expect(
      publicAccessConfigDraftValid({
        publicBaseUrl: 'https://hertzbeat.example.test/base?tenant=one',
        serverOtlpHttpEndpoint: '',
        serverOtlpGrpcEndpoint: ''
      })
    ).toBe(false);
    expect(
      publicAccessConfigDraftValid({
        publicBaseUrl: 'http://0.0.0.0:1157',
        serverOtlpHttpEndpoint: '',
        serverOtlpGrpcEndpoint: ''
      })
    ).toBe(false);
    expect(
      publicAccessConfigDraftValid({
        publicBaseUrl: '',
        serverOtlpHttpEndpoint: 'ftp://otel.example.test:4318',
        serverOtlpGrpcEndpoint: ''
      })
    ).toBe(false);
  });

  it('suggests the actual HTTP receiver behind the public origin and optional proxy path', () => {
    expect(derivePublicAccessEndpoints('https://hertzbeat.example.test/ops/')).toEqual({
      http: 'https://hertzbeat.example.test/ops/api/otlp'
    });
    expect(derivePublicAccessEndpoints('http://127.0.0.1:1157')).toEqual({
      http: 'http://127.0.0.1:1157/api/otlp'
    });
    expect(derivePublicAccessEndpoints('https://[::1]:1157/ops//')?.http).toBe('https://[::1]:1157/ops/api/otlp');
  });

  it.each([
    'http://user:pass@example.test',
    'http://app:0',
    'https://app/new path',
    'https://app/api/otlp/v1/metrics',
    'https://app/otlp/v1/traces/',
    'http://app/otlp/v1/logs',
    'https://app/path?'
  ])('rejects unsafe or signal-specific OTLP bases before saving %s', serverOtlpHttpEndpoint => {
    expect(
      publicAccessConfigDraftValid({ publicBaseUrl: '', serverOtlpHttpEndpoint, serverOtlpGrpcEndpoint: '' })
    ).toBe(false);
  });

  it.each([
    ['http://grpc.receiver', true],
    ['https://[::1]:4317/', true],
    ['https://grpc.receiver/api/otlp', false],
    ['http://grpc.receiver:4317/v1/traces', false],
    ['http://grpc.receiver:4317/..', false]
  ] as const)('checks the gRPC authority before publishing %s', (serverOtlpGrpcEndpoint, valid) => {
    expect(
      publicAccessConfigDraftValid({ publicBaseUrl: '', serverOtlpHttpEndpoint: '', serverOtlpGrpcEndpoint })
    ).toBe(valid);
  });

  it('does not advertise derived OTLP defaults from an empty or invalid public base', () => {
    expect(derivePublicAccessEndpoints('')).toBeNull();
    expect(derivePublicAccessEndpoints('http://0.0.0.0:1157')).toBeNull();
    expect(derivePublicAccessEndpoints('not-a-url')).toBeNull();
  });
});
