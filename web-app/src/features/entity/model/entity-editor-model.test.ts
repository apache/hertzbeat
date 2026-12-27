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

import type { EditableEntityDto } from './entity-editor-contract';
import {
  buildEntityCreatePayload,
  buildEntityUpdatePayload,
  emptyEntityEditorDraft,
  validateEntityEditorDraft
} from './entity-editor-model';

describe('entity editor payload boundary', () => {
  it('creates the minimum resource payload and delegates identity derivation to the server', () => {
    expect(buildEntityCreatePayload({ ...emptyEntityEditorDraft, type: 'service', name: 'checkout' })).toEqual({
      entity: { type: 'service', name: 'checkout' },
      identities: [],
      monitorBinds: [],
      relations: []
    });
  });

  it('creates one explicit manual binding when discovery owns the source monitor', () => {
    expect(
      buildEntityCreatePayload({ ...emptyEntityEditorDraft, type: 'database', name: 'primary-db' }, 3)
    ).toMatchObject({
      entity: { type: 'database', name: 'primary-db' },
      monitorBinds: [{ monitorId: 3, bindType: 'manual', bindSource: 'manual', status: 'active', score: 100 }]
    });
    expect(
      buildEntityCreatePayload({ ...emptyEntityEditorDraft, type: 'database', name: 'primary-db' }, -1)
    ).toMatchObject({ monitorBinds: [] });
  });

  it('sends only changed management fields during basic edits', () => {
    const original: EditableEntityDto = {
      entity: {
        id: 7,
        type: 'service',
        name: 'checkout',
        subtype: 'web-service',
        status: 'degraded',
        source: 'discovery',
        workspaceId: 'team-a',
        componentOf: ['system:commerce'],
        extensions: { protected: true }
      },
      identities: [{ id: 9, identityKey: 'service.name', identityValue: 'checkout', identityType: 'otlp' }],
      monitorBinds: [{ id: 4, monitorId: 3, extra: 'keep' }],
      relations: [{ id: 5, targetEntityId: 8, relationType: 'depends_on' }]
    };
    const initial = {
      ...emptyEntityEditorDraft,
      type: 'service',
      name: 'checkout',
      displayName: 'Checkout'
    };
    const draft = {
      ...initial,
      name: 'checkout-api',
      displayName: 'Checkout API'
    };

    expect(buildEntityUpdatePayload(original, initial, draft)).toEqual({
      entityId: 7,
      patch: { name: 'checkout-api', displayName: 'Checkout API' }
    });
  });

  it('distinguishes clearing a field from leaving it untouched', () => {
    const original: EditableEntityDto = {
      entity: { id: 7, type: 'service', name: 'checkout', description: 'Keep me', tags: ['keep'] },
      identities: [],
      monitorBinds: [],
      relations: []
    };
    const initial = {
      ...emptyEntityEditorDraft,
      type: 'service',
      name: 'checkout',
      description: 'Keep me',
      tags: 'keep'
    };
    const draft = { ...initial, description: '', tags: '' };

    expect(buildEntityUpdatePayload(original, initial, draft)).toEqual({
      entityId: 7,
      patch: { description: null, tags: [] }
    });
  });

  it('omits service-only edits after a kind switch and preserves existing host metadata', () => {
    const service = { ...emptyEntityEditorDraft, type: 'service', name: 'node', namespace: 'shop', tier: '1' };
    const host = { ...service, type: 'host', namespace: 'other', tier: '2', lifecycle: 'live' };
    expect(buildEntityCreatePayload(host).entity).toEqual({ type: 'host', name: 'node' });
    const original = {
      entity: { id: 7, name: 'node', type: 'service' },
      identities: [],
      monitorBinds: [],
      relations: []
    };
    expect(buildEntityUpdatePayload(original, service, host)?.patch).toEqual({ type: 'host' });
    expect(
      buildEntityUpdatePayload({ ...original, entity: { ...original.entity, type: 'host' } }, host, {
        ...host,
        tier: '',
        namespace: 'updated'
      })?.patch
    ).toEqual({ tier: null, namespace: 'updated' });
  });

  it('rejects blank names and types outside the versioned server catalog', () => {
    expect(validateEntityEditorDraft(emptyEntityEditorDraft)).toMatchObject({ type: 'required', name: 'required' });
    expect(validateEntityEditorDraft({ ...emptyEntityEditorDraft, type: 'custom', name: 'resource' })).toMatchObject({
      type: 'unsupported'
    });
  });
});
