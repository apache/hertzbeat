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
import { useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { NodePropertiesHost } from './node-properties-context';

export function NodePropertiesLayout({ readonly, children }: { readonly: boolean; children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return (
    <NodePropertiesHost.Provider value={host}>
      <div className="inspection-flow__canvas-layout">
        <div className="inspection-flow__canvas-main">{children}</div>
        {!readonly && <div ref={setHost} className="inspection-flow__properties-host" />}
      </div>
    </NodePropertiesHost.Provider>
  );
}

export function NodeProperties({
  selected,
  close,
  children
}: {
  selected: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const host = useContext(NodePropertiesHost);
  const { t } = useTranslation();
  if (!selected || !host) return null;
  return createPortal(
    <aside
      className="inspection-flow__properties"
      aria-label={t('inspection.workspace.properties')}
      onPointerDown={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape') close();
      }}
    >
      <header>
        <strong>{t('inspection.workspace.properties')}</strong>
        <Button
          type="text"
          icon={<CloseOutlined />}
          aria-label={t('inspection.workspace.closePanel')}
          onClick={close}
        />
      </header>
      {children}
    </aside>,
    host
  );
}
