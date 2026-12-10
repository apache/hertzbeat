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
import { Alert, Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { BrowserWorkspaceView } from '../model/browser-workspace';

export function RecordingCaptureBoundary({ state }: { state: BrowserWorkspaceView }) {
  const { t } = useTranslation();
  const boundary = state.recordingBoundary;
  if (!boundary || state.authentication || !state.held) return null;
  return (
    <Alert
      type={boundary.state === 'pending' ? 'warning' : 'info'}
      showIcon
      message={t(`inspection.recorder.capture.${boundary.state}`, { origin: boundary.origin })}
      description={t('inspection.recorder.capture.privacy')}
      action={
        boundary.state === 'pending' ? (
          <Button
            disabled={state.busy}
            onClick={() =>
              void state.perform('captureOrigin', undefined, undefined, {
                origin: boundary.origin,
                documentId: boundary.documentId
              })
            }
          >
            {t('inspection.recorder.capture.allow')}
          </Button>
        ) : undefined
      }
    />
  );
}
