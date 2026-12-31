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

export type Capability = 'percentiles' | 'historical';
export type GovernanceChange = 'enable' | 'disable' | 'restore';
export type GovernanceDraft = {
  kind: Capability;
  setting: GovernanceChange;
  prefix: string;
  start: number;
  end: number;
};
type GovernanceSetting = 'inherit' | Exclude<GovernanceChange, 'restore'>;
export type GovernancePreview = {
  state: 'ready' | 'empty' | 'narrow_prefix';
  matched: number;
  applicable: boolean;
  receipt: string | null;
  rows: {
    metric: string;
    key: string;
    current: GovernanceSetting;
    previous: GovernanceSetting | null;
    proposed: GovernanceSetting | null;
  }[];
};
