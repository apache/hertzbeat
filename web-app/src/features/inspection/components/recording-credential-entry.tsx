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
import { useEffect, useRef, useState } from 'react';
import { Alert, Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
export function RecordingCredentialEntry({
  state,
  disabled,
  open
}: {
  state: RecordingWorkspaceView;
  disabled: boolean;
  open: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const recording = state.draft.content.recording.phase === 'recording';
  const begin = async () => {
    if (disabled || writing.current) return;
    writing.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (recording) {
        const reply = await state.browser.perform('stop');
        if (!reply || reply.error || reply.recordingError) {
          if (mounted.current) setFailed(true);
          return;
        }
      }
      if (mounted.current) open();
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <>
      <Button size="small" disabled={disabled || busy} loading={busy} onClick={() => void begin()}>
        {t(
          recording
            ? 'inspection.recorder.authentication.stopAndLinkCredential'
            : 'inspection.recorder.authentication.linkCredential'
        )}
      </Button>
      {failed && <Alert type="error" message={t('inspection.recorder.authentication.stopFailed')} />}
    </>
  );
}
