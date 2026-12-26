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

import { useState, type ReactNode } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { MetricGovernanceEditor } from './metric-governance-editor';

type Scope = { owner: string; window: ExactTimeWindow; workspace: string };
export function MetricGovernanceEntry({
  scope,
  children
}: {
  scope: Scope | undefined;
  children: (action: ReactNode) => ReactNode;
}) {
  if (!scope) return children(null);
  return (
    <GovernanceCatalog key={scope.owner} window={scope.window} workspace={scope.workspace}>
      {children}
    </GovernanceCatalog>
  );
}

function GovernanceCatalog({
  window,
  workspace,
  children
}: {
  window: ExactTimeWindow;
  workspace: string;
  children: (action: ReactNode) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  if (open) return <MetricGovernanceEditor window={window} workspace={workspace} close={() => setOpen(false)} />;
  return children(<Button onClick={() => setOpen(true)}>{t('explore.governance.title')}</Button>);
}
