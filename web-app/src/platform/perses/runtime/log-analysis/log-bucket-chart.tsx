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

import { useCallback, type ComponentProps } from 'react';
import type { ExactTimeWindow } from '@/shared/query-context';
import { HertzBeatMetricTimeSeriesResult } from '../hertzbeat-perses-primitives';
import { LogBucketIntervalContext } from './log-bucket-grid';

export function LogBucketChart({
  intervalMs,
  onTimeWindowChange,
  ...props
}: ComponentProps<typeof HertzBeatMetricTimeSeriesResult> & { intervalMs: number }) {
  const { from, to } = props.query.timeWindow;
  const zoomBars = useCallback(
    (selection: ExactTimeWindow) => {
      if (!Number.isSafeInteger(selection.from) || !Number.isSafeInteger(selection.to)) return;
      // ECharts pads a time axis for grouped bars. Only the overlapping interval was queried.
      const start = Math.max(from, selection.from);
      const end = Math.min(to, selection.to);
      if (start < end && (start !== from || end !== to)) onTimeWindowChange?.({ from: start, to: end });
    },
    [from, to, onTimeWindowChange]
  );
  return (
    <LogBucketIntervalContext.Provider value={intervalMs}>
      <HertzBeatMetricTimeSeriesResult
        {...props}
        onTimeWindowChange={onTimeWindowChange && props.timeSeriesDisplay === 'bar' ? zoomBars : onTimeWindowChange}
      />
    </LogBucketIntervalContext.Provider>
  );
}
