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
import { metricViewFits, type MetricView } from './metric-view';

// A new rank, output or chart option can overflow a previously valid label list.
export function useMetricViewChange(current: MetricView | undefined, onChange?: (next: MetricView) => void) {
  const [rejected, setRejected] = useState<MetricView>();
  function change(next: MetricView) {
    if (!metricViewFits(next)) {
      setRejected(current);
      return;
    }
    setRejected(undefined);
    onChange?.(next);
  }
  return { change, overLimit: rejected !== undefined && rejected === current };
}
