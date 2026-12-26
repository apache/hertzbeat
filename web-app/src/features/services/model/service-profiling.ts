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

import type { ServiceRead } from './services-model';

export type ServiceProfileType = { id: string; sample: string; unit: string };

export type ServiceProfileGraph = {
  total: number;
  frames: { name: string; depth: number; start: number; total: number; self: number }[];
};

export type ServiceProfileInventory = { configured: boolean; types: ServiceProfileType[] };

export type ServiceRetainedProfileSeries = { points: { timestamp: number; value: number }[] };

export type ServiceProfilingView = {
  open: boolean;
  setOpen: (open: boolean) => void;
  setChoice: (id: string) => void;
  selected: ServiceProfileType | undefined;
  inventory: ServiceRead<ServiceProfileInventory>;
  graph: ServiceRead<ServiceProfileGraph>;
  retainedSeries: ServiceRead<ServiceRetainedProfileSeries>;
  types: ServiceProfileType[];
};
