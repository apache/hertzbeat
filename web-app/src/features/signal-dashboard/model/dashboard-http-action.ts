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

export type DashboardActionTarget = {
  url: string;
  methods: string[];
  headers: string[];
  credentialRefs: string[];
};
export type DashboardHttpAction = {
  type: 'webhook';
  name: string;
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  contentType: 'none' | 'json' | 'text';
  batchMode: 'individual';
  credentialRef?: string;
  headers?: Record<string, string>;
  bodyTemplate?: string;
  enabled?: boolean;
  confirmMessage?: string;
};
export type DashboardActions = {
  enabled?: boolean;
  actionsList: DashboardHttpAction[];
  displayInHeader?: boolean;
  displayWithItem?: boolean;
};
type Row = Record<string, string | number | boolean | null>;
export type RowRequest =
  | { action: DashboardHttpAction; row: Row }
  | { dashboardKey: string; revision: number; panelId: string; actionIndex: number; row: Row };
