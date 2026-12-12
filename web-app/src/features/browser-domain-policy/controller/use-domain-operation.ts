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
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { domainPolicyFailure } from '../api/domain-policy-api';
import type { DomainFailure } from '../model/domain-policy';

type OperationState = { scope: { identity: string }; busy: boolean; failure: DomainFailure | undefined };

export function useDomainOperation(key: string) {
  const generation = useRef(0);
  const scope = useMemo(() => ({ identity: key }), [key]);
  const activeScope = useRef<typeof scope | undefined>(scope);
  const running = useRef<object | undefined>(undefined);
  const [state, setState] = useState<OperationState>({ scope, busy: false, failure: undefined });
  useLayoutEffect(() => {
    const revision = ++generation.current;
    activeScope.current = scope;
    running.current = undefined;
    return () => {
      generation.current = revision + 1;
      activeScope.current = undefined;
      running.current = undefined;
    };
  }, [scope]);
  const isCurrent = () => activeScope.current === scope;
  const report = (failure?: DomainFailure) => {
    if (!isCurrent()) return;
    setState(current => ({ scope, busy: current.scope === scope && current.busy, failure }));
  };
  const clearFailure = (kind: DomainFailure['kind']) => {
    if (!isCurrent()) return;
    setState(current =>
      current.scope === scope && current.failure?.kind === kind ? { ...current, failure: undefined } : current
    );
  };
  const run = async <T>(
    request: () => Promise<T>,
    complete: (value: T) => void,
    failed?: (failure: DomainFailure) => void
  ) => {
    if (running.current || !isCurrent()) return;
    const ticket = {};
    const revision = generation.current;
    running.current = ticket;
    setState({ scope, busy: true, failure: undefined });
    const current = () => isCurrent() && revision === generation.current && running.current === ticket;
    try {
      const result = await request();
      if (current()) complete(result);
    } catch (error) {
      if (current()) reportDomainFailure(error, report, failed);
    } finally {
      if (current()) {
        running.current = undefined;
        setState(value => ({ ...value, busy: false }));
      }
    }
  };
  return {
    busy: state.scope === scope && state.busy,
    failure: state.scope === scope ? state.failure : undefined,
    scope,
    isCurrent,
    report,
    clearFailure,
    run
  };
}

function reportDomainFailure(
  error: unknown,
  report: (failure: DomainFailure) => void,
  failed?: (failure: DomainFailure) => void
) {
  const failure = domainPolicyFailure(error);
  report(failure);
  failed?.(failure);
}
