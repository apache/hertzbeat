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
import { useState, type ReactNode } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';

export function WorkspaceLayout({
  request,
  children,
  requestOpen,
  openRequest
}: {
  request: ReactNode;
  children: ReactNode;
  requestOpen: boolean;
  openRequest: () => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState('request');
  const visible = tab === 'request' && !requestOpen ? 'flow' : tab;
  return (
    <>
      <div className="inspection-flow__mobile-tabs" role="group" aria-label={t('inspection.title')}>
        {['request', 'flow'].map(value => (
          <Button
            aria-pressed={visible === value}
            key={value}
            onClick={() => {
              if (value === 'request') openRequest();
              setTab(value);
            }}
          >
            {t(`inspection.workspace.${value}`)}
          </Button>
        ))}
      </div>
      <div className="inspection-flow__workspace-body" data-tab={visible}>
        {request}
        {children}
      </div>
    </>
  );
}
