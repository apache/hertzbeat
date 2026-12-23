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

export type DependencyScope = {
  serviceName: string;
  serviceNamespace?: string | null | undefined;
  environment?: string | null | undefined;
};
export type DependencyChange = {
  mode: 'ignore' | 'retarget' | 'declare' | 'restore';
  id?: number;
  edgeId?: string | undefined;
  revision?: number | null | undefined;
  sourceEntityId?: number | undefined;
  targetEntityId?: number | undefined;
  start?: number | undefined;
  end?: number | undefined;
};

export type ServiceDependencyProps = {
  scope: DependencyScope;
  sourceEntityId?: number | undefined;
  edge?: { id: string; peer: string; start: number; end: number } | undefined;
  chooseEnvironment?: boolean;
};

export type DependencyDecisionRow = {
  id: number;
  edgeId?: string | null | undefined;
  mode: 'ignore' | 'retarget' | 'declare';
  peerName?: string | null | undefined;
  targetEntityId?: number | null | undefined;
  targetName?: string | null | undefined;
  revision: number;
};

export type DependencyFormState = {
  environment: string;
  setEnvironment: (value: string) => void;
  target: number | undefined;
  setTarget: (value: number | undefined) => void;
  mode: 'ignore' | 'retarget';
  setMode: (value: 'ignore' | 'retarget') => void;
  canChoose: boolean;
  choices: {
    search: (value: string) => void;
    loading: boolean;
    failed: boolean;
    refetch: () => void;
    options: Array<{ value: number; label: string }>;
  };
  read: {
    data?: DependencyDecisionRow[] | null | undefined;
    isError: boolean;
    isFetching: boolean;
    isSuccess: boolean;
    refetch: () => unknown;
  };
  write: {
    isPending: boolean;
    isError: boolean;
    variables?: DependencyChange | undefined;
    mutate: (change: DependencyChange) => void;
  };
  requiresReview: boolean;
};
