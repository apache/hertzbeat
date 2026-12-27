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

import { createContext, useCallback, useContext } from 'react';
import { type createBrowserRouter, useLocation } from 'react-router-dom';

// Router state can advance before React unmounts the previous page.
// Keep this read lazy so a late response can check its original history entry.
export const ActiveLocationKey = createContext<(() => string) | null>(null);

export function activeLocationKey(router: Pick<ReturnType<typeof createBrowserRouter>, 'state'>) {
  // On Back, the browser already owns the pending URL while its loader is still running.
  return router.state.navigation.location?.key ?? router.state.location.key;
}

// Check at the point of writing, even when React still displays the previous route.
export function useOwnsLocation() {
  const readKey = useContext(ActiveLocationKey);
  const { key } = useLocation();
  return useCallback(() => !readKey || readKey() === key, [readKey, key]);
}
