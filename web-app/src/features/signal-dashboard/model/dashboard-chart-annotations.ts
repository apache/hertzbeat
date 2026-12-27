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

import type { AnnotationSpec } from '@/platform/perses';
import type { DashboardViewProps } from './signal-dashboard-view-model';

export function chartAnnotations(
  kind: string,
  state: DashboardViewProps['state'],
  panelId: string,
  localRevision: number
): AnnotationSpec[] {
  return kind === 'TimeSeriesChart'
    ? (state.document?.spec.annotations ?? [])
        .filter(a => !a.display.hidden)
        .map((a): AnnotationSpec => ({
          display: {
            name: a.display.name,
            ...(a.display.color && { color: a.display.color }),
            ...(a.display.description && { description: a.display.description })
          },
          plugin: {
            kind: a.plugin.kind,
            spec: {
              scope: state.runtimeIdentity,
              revision: state.refreshRevision,
              ...(localRevision ? { panelId, localRevision } : {})
            }
          }
        }))
    : [];
}
