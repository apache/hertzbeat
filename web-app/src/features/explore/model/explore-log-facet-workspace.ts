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

import type { LogFacetField } from './explore-log-facets';

export type LogFacetWorkspace = {
  visible: boolean;
  toggle: () => void;
  coreOpen: boolean;
  setCoreOpen: (open: boolean) => void;
  availableFacetIds: string[];
  displayedFacetIds: string[];
  fieldVisibility?: { hidden: string[]; hide: (id: string) => void; show: (id: string) => void };
  addedFacetIds: string[];
  expandedFacetIds: string[];
  setAvailableFacetIds: (ids: readonly string[]) => void;
  onAddFacet: (field: LogFacetField) => boolean;
  removeFacet: (id: string) => boolean;
  toggleFacet: (id: string) => void;
};
