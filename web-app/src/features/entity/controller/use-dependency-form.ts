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
import type { DependencyChange, DependencyDecisionRow, ServiceDependencyProps } from '../model/service-dependency';
import { useCatalogServiceOptions } from './use-catalog-service-options';
import { useServiceDependencyDecisions } from './use-service-dependency-decisions';

export function useDependencyForm({
  scope,
  sourceEntityId,
  edge,
  operator,
  close
}: ServiceDependencyProps & { operator: string; close: () => void }) {
  const [environment, setEnvironment] = useState(scope.environment ?? '');
  const [targetChoice, setTarget] = useState<number>();
  const [modeChoice, setMode] = useState<'ignore' | 'retarget'>();
  const deployment = { ...scope, environment: environment.trim() || null };
  const { read, write, requiresReview } = useServiceDependencyDecisions(deployment, operator, close);
  const existing = edge ? read.data?.find(row => row.edgeId === edge.id) : undefined;
  const mode = modeChoice ?? (existing?.mode === 'retarget' ? 'retarget' : 'ignore');
  const target = targetChoice ?? existing?.targetEntityId ?? undefined;
  const canChoose = edge ? mode === 'retarget' : !!sourceEntityId;
  const choices = useCatalogServiceOptions(canChoose);
  const reviewPending = dependencyReviewPending(requiresReview, read);
  const apply = () => {
    if (reviewPending) return;
    write.mutate(dependencyChange({ edge, sourceEntityId, existing, mode, target }));
  };
  return {
    environment,
    setEnvironment,
    target,
    setTarget,
    mode,
    setMode,
    canChoose,
    choices,
    read,
    write,
    requiresReview: reviewPending,
    apply
  };
}

function dependencyReviewPending(
  requiresReview: boolean,
  read: { isFetching: boolean; isError: boolean; isSuccess: boolean }
) {
  return requiresReview && (read.isFetching || read.isError || !read.isSuccess);
}

function dependencyChange({
  edge,
  sourceEntityId,
  existing,
  mode,
  target
}: {
  edge: ServiceDependencyProps['edge'];
  sourceEntityId: number | undefined;
  existing: DependencyDecisionRow | undefined;
  mode: 'ignore' | 'retarget';
  target: number | undefined;
}): DependencyChange {
  if (!edge) return { mode: 'declare', sourceEntityId, targetEntityId: target };
  const change: DependencyChange = {
    mode,
    edgeId: edge.id,
    start: edge.start,
    end: edge.end,
    revision: existing?.revision
  };
  if (mode === 'retarget') change.targetEntityId = target;
  return change;
}
