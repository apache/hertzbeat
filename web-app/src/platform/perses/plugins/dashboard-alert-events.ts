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

import type { AnnotationPlugin } from '@perses-dev/plugin-system';
import { apiMessageGet } from '@/core/http/api-message';
import { z } from 'zod';

const timeline = z.object({
  events: z.array(z.object({ start: z.number().int().positive(), title: z.string() })).max(200),
  truncated: z.boolean()
});

export const HertzBeatAlertEvents: AnnotationPlugin = {
  createInitialOptions: () => ({}),
  getAnnotationData: async (_spec, { absoluteTimeRange }, signal) => {
    const query = new URLSearchParams({
      start: String(absoluteTimeRange.start.getTime()),
      end: String(absoluteTimeRange.end.getTime())
    });
    const data = timeline.parse(
      await apiMessageGet('/api/signal/dashboard-alert-events?' + query.toString(), signal ? { signal } : undefined)
    );
    return data.events.map(event => (data.truncated ? { ...event, tags: { coverage: 'first-200' } } : event));
  }
};
