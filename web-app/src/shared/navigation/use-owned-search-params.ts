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

import { useCallback } from 'react';
import { useSearchParams, type SetURLSearchParams } from 'react-router-dom';
import { useOwnsLocation } from './active-location-key';

// A late page correction or filter normalization must not overwrite the next history entry.
export function useOwnedSearchParams() {
  const [params, write] = useSearchParams();
  const ownsLocation = useOwnsLocation();
  const setParams = useCallback<SetURLSearchParams>(
    (...args) => {
      if (ownsLocation()) write(...args);
    },
    [ownsLocation, write]
  );
  return [params, setParams] as const;
}
