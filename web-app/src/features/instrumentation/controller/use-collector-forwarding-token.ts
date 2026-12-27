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
import { useState } from 'react';
import { useBeforeUnload } from 'react-router-dom';

import { useSession } from '@/core/auth/session-context';
import { useExclusiveOperation } from '@/shared/exclusive-operation';

import { generateCollectorIntakeAccessToken } from '../api/instrumentation-token-api';

import { instrumentationTokenCapability } from '../model/instrumentation-token-capability';
import type { IntakeProfile } from '../model/instrumentation-v2-contract';

export function useForwardingTarget(profile: IntakeProfile | undefined) {
  const { session } = useSession();
  if (
    !session?.authenticated ||
    !session.workspaceId ||
    !instrumentationTokenCapability(session.roles).canGenerateToken
  )
    return null;
  if (profile?.kind !== 'hertzbeat_collector' || profile.availability !== 'available' || !profile.collectorId)
    return null;
  return {
    owner: JSON.stringify([session.username, session.workspaceId, profile.collectorId]),
    collectorId: profile.collectorId,
    workspaceId: session.workspaceId
  };
}

/** This secret belongs to the Collector exporter and is never part of the application's draft. */
export function useCollectorForwardingToken(collectorId: string, workspaceId: string) {
  const [token, setToken] = useState('');
  const [error, setError] = useState(false);
  const [expiry, setExpiry] = useState(604_800);
  const request = useExclusiveOperation('collector-forwarding-token');
  useBeforeUnload(event => {
    if (!token) return;
    event.preventDefault();
    event.returnValue = '';
  });
  const generate = async () => {
    if (token) return;
    const owner = request.begin();
    if (!owner) return;
    setError(false);
    try {
      const receipt = await generateCollectorIntakeAccessToken({ collectorId, workspaceId, expireSeconds: expiry });
      if (request.isCurrent(owner)) setToken(receipt.token);
    } catch {
      if (request.isCurrent(owner)) setError(true);
    } finally {
      request.end(owner);
    }
  };
  return { token, error, expiry, setExpiry, generate, pending: request.pending };
}
