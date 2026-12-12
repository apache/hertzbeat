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

import {
  useClientContext,
  usePlaygroundTools,
  useService,
  WorkflowDragService,
  nanoid
} from '@flowgram.ai/free-layout-editor';
import {
  AppstoreAddOutlined,
  CloseOutlined,
  FullscreenOutlined,
  PartitionOutlined,
  RedoOutlined,
  UndoOutlined,
  PlusOutlined,
  MinusOutlined
} from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InspectionNodeIcon } from './node-identity';

/** Same editor-service boundaries as the official demo-free-layout toolbar. */
export function InspectionCanvasTools({ readonly = false }: { readonly?: boolean }) {
  const { t } = useTranslation();
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [layoutFailed, setLayoutFailed] = useState(false);
  return (
    <>
      {libraryOpen ? <InspectionNodeLibrary onClose={() => setLibraryOpen(false)} /> : null}
      <div className="inspection-flow__tools" role="toolbar" aria-label={t('inspection.canvasTools')}>
        <InspectionViewportTools readonly={readonly} onLayoutFailure={setLayoutFailed} />
        {!readonly && (
          <>
            <span className="inspection-flow__tool-divider" />
            <InspectionHistoryTools />
            <span className="inspection-flow__tool-divider" />
            <Button
              data-hb-action="toolbar"
              color={libraryOpen ? 'primary' : 'default'}
              variant="outlined"
              icon={<AppstoreAddOutlined />}
              aria-label={t('inspection.nodeLibrary')}
              aria-expanded={libraryOpen}
              onClick={() => setLibraryOpen(!libraryOpen)}
            >
              {t('inspection.nodeLibrary')}
            </Button>
          </>
        )}
      </div>
      {layoutFailed ? (
        <div className="inspection-flow__canvas-error" role="alert">
          {t('inspection.layoutFailed')}
        </div>
      ) : null}
    </>
  );
}

const libraryKinds = [
  'signIn',
  'pageReady',
  'stepGroup',
  'naturalCheck',
  'readCheck',
  'childFlow',
  'forEach',
  'language',
  'report',
  'save',
  'mail'
] as const;

function InspectionNodeLibrary({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const drag = useService<WorkflowDragService>(WorkflowDragService);
  const startDrag = (event: React.MouseEvent, type: (typeof libraryKinds)[number]) => {
    const id = nanoid();
    const data =
      type === 'stepGroup'
        ? { title: '', titleKey: 'inspection.node.stepGroup', groupRef: id, operations: [{ kind: 'wait', target: '' }] }
        : { title: '', titleKey: `inspection.node.${type}`, prompt: '' };
    void drag.startDragCard(type, event, { id, type, data, meta: { defaultExpanded: true } });
  };
  return (
    <aside className="inspection-flow__library" aria-label={t('inspection.nodeLibrary')}>
      <header>
        <strong>{t('inspection.nodeLibrary')}</strong>
        <Button
          type="text"
          size="small"
          aria-label={t('inspection.closeLibrary')}
          icon={<CloseOutlined />}
          onClick={onClose}
        />
      </header>
      {libraryKinds.map(type => (
        <button type="button" key={type} onMouseDown={event => startDrag(event, type)}>
          <InspectionNodeIcon type={type} />
          <span>{t(`inspection.node.${type}`)}</span>
        </button>
      ))}
      <p>{t('inspection.nodeLibraryHint')}</p>
    </aside>
  );
}

function InspectionViewportTools({
  onLayoutFailure,
  readonly
}: {
  onLayoutFailure: (failed: boolean) => void;
  readonly: boolean;
}) {
  const { t } = useTranslation();
  const tools = usePlaygroundTools();
  return (
    <>
      {' '}
      <Tooltip title={t('inspection.zoomOut')}>
        <Button
          data-hb-action="toolbar"
          aria-label={t('inspection.zoomOut')}
          icon={<MinusOutlined />}
          onClick={() => tools.zoomout()}
        />
      </Tooltip>
      <output className="inspection-flow__zoom">{Math.round(tools.zoom * 100)}%</output>
      <Tooltip title={t('inspection.zoomIn')}>
        <Button
          data-hb-action="toolbar"
          aria-label={t('inspection.zoomIn')}
          icon={<PlusOutlined />}
          onClick={() => tools.zoomin()}
        />
      </Tooltip>
      <Tooltip title={t('inspection.fitCanvas')}>
        <Button
          data-hb-action="toolbar"
          aria-label={t('inspection.fitCanvas')}
          icon={<FullscreenOutlined />}
          onClick={() => tools.fitView()}
        />
      </Tooltip>
      {!readonly && (
        <Tooltip title={t('inspection.autoLayout')}>
          <Button
            data-hb-action="toolbar"
            aria-label={t('inspection.autoLayout')}
            icon={<PartitionOutlined />}
            onClick={() => {
              onLayoutFailure(false);
              void tools.autoLayout().catch(() => onLayoutFailure(true));
            }}
          />
        </Tooltip>
      )}
    </>
  );
}

function InspectionHistoryTools() {
  const { t } = useTranslation();
  const { history } = useClientContext();
  const [historyState, setHistoryState] = useState({ undo: false, redo: false });
  useEffect(() => {
    const update = () => setHistoryState({ undo: history.canUndo(), redo: history.canRedo() });
    update();
    const subscription = history.undoRedoService.onChange(update);
    return () => subscription.dispose();
  }, [history]);
  return (
    <>
      {' '}
      <Tooltip title={t('inspection.undo')}>
        <Button
          data-hb-action="toolbar"
          aria-label={t('inspection.undo')}
          icon={<UndoOutlined />}
          disabled={!historyState.undo}
          onClick={() => {
            void history.undo();
          }}
        />
      </Tooltip>
      <Tooltip title={t('inspection.redo')}>
        <Button
          data-hb-action="toolbar"
          aria-label={t('inspection.redo')}
          icon={<RedoOutlined />}
          disabled={!historyState.redo}
          onClick={() => {
            void history.redo();
          }}
        />
      </Tooltip>
    </>
  );
}
