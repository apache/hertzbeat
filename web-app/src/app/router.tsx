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

import { createBrowserRouter, RouterProvider } from 'react-router-dom';

import { ActiveLocationKey, activeLocationKey } from '@/shared/navigation/active-location-key';
import { appRoutes } from './app-routes';

const router = createBrowserRouter(appRoutes);

const readLocationKey = () => activeLocationKey(router);

export function AppRouter() {
  return (
    <ActiveLocationKey.Provider value={readLocationKey}>
      <RouterProvider router={router} />
    </ActiveLocationKey.Provider>
  );
}
