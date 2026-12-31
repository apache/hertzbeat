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

import type { ComponentType, ReactNode } from 'react';
import type { ReferenceDialogProps } from './metric-reference-control';
import type { MetricPlan, MetricQueryRow } from '@/platform/perses';
import type { MetricDiscoveryProps } from './metric-label-discovery';
export type MetricPlanEditorProps = MetricDiscoveryProps & {
  ask?: ((row: MetricQueryRow) => ReactNode) | undefined;
  referenceDialog?: ComponentType<ReferenceDialogProps> | undefined;
  percentileMenu?: {
    values: readonly string[];
    loading: boolean;
    unavailable?: boolean;
    open: (value: boolean) => void;
  };
  pristine?: boolean | undefined;
  plan: MetricPlan;
  onChange: (plan: MetricPlan) => void;
  activeRef: string;
  onActiveRefChange: (ref: string) => void;
};
