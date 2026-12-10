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
import { useLayoutEffect, useRef, useState } from 'react';
import { Button, Spin } from 'antd';
import { WebRTCTransport } from '@m1k1o/neko';
import type { NekoDiagnostic } from './neko-diagnostics';
import { connectNekoSession, type NekoSession, type NekoViewerStatus } from './neko-session';
import styles from './neko-viewer.module.css';

type ViewerProps = {
  diagnosticTimelineLabel?: string | undefined;
  diagnosticText?: ((value: NekoDiagnostic) => string) | undefined;
  serverUrl: string;
  sessionId: string;
  disabled: boolean;
  labels: Record<Exclude<NekoViewerStatus, 'controlling'> | 'desktop' | 'retry', string>;
  attachDesktop?: ((disconnect: () => void) => () => void) | undefined;
  refresh?: (() => Promise<boolean>) | undefined;
};

export function NekoViewer({
  serverUrl,
  sessionId,
  disabled,
  labels,
  attachDesktop,
  refresh,
  diagnosticText,
  diagnosticTimelineLabel
}: ViewerProps) {
  const supported = WebRTCTransport.supported() && typeof ResizeObserver !== 'undefined';
  const surface = useRef<HTMLDivElement>(null);
  const session = useRef<NekoSession>();
  const [status, setStatus] = useState<NekoViewerStatus>(supported ? 'connecting' : 'unavailable');
  const [diagnostic, setDiagnostic] = useState<NekoDiagnostic>();
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => {
    if (!surface.current || !supported) return;
    setDiagnostic(undefined);
    const connection = connectViewer(surface.current, serverUrl, setStatus, setDiagnostic, attachDesktop);
    const value = connection.session;
    session.current = value;
    return () => {
      connection.disconnect();
      session.current = undefined;
    };
  }, [serverUrl, sessionId, attempt, attachDesktop, supported]);
  useLayoutEffect(() => session.current?.setInteractive(!disabled), [disabled, attempt, serverUrl, sessionId]);
  useLayoutEffect(() => {
    surface.current?.querySelector('textarea')?.setAttribute('aria-label', labels.desktop);
  }, [labels.desktop, serverUrl, sessionId, attempt]);
  const retry = async () => {
    const current = session.current;
    setStatus('connecting');
    let accepted = false;
    try {
      accepted = refresh ? await refresh() : true;
    } catch {
      // Keep the retry control available if the lease check could not finish.
    }
    if (!current || current !== session.current) return;
    if (accepted) setAttempt(value => value + 1);
    else setStatus('disconnected');
  };
  return (
    <div className={styles.viewer} data-desktop-status={status}>
      <div ref={surface} className={styles.surface} role="group" aria-label={labels.desktop} />
      <ViewerStatus
        status={status}
        labels={labels}
        disabled={disabled}
        retry={retry}
        diagnostic={diagnostic}
        diagnosticText={diagnosticText}
        diagnosticTimelineLabel={diagnosticTimelineLabel}
      />
    </div>
  );
}

function ViewerStatus({
  status,
  labels,
  disabled,
  retry,
  diagnostic,
  diagnosticText,
  diagnosticTimelineLabel
}: {
  status: NekoViewerStatus;
  labels: ViewerProps['labels'];
  disabled: boolean;
  retry: () => Promise<void>;
  diagnostic: NekoDiagnostic | undefined;
  diagnosticText: ViewerProps['diagnosticText'];
  diagnosticTimelineLabel: ViewerProps['diagnosticTimelineLabel'];
}) {
  const failure = status === 'authenticationFailed' || status === 'disconnected';
  return (
    <>
      {' '}
      {status !== 'controlling' && (
        <div className={styles.status} role="status" data-blocking={status === 'connecting' || failure || undefined}>
          {status === 'connecting' && <Spin size="small" />}
          <span>{labels[status]}</span>
          {diagnostic && diagnosticText && (
            <div data-neko-stage={diagnostic.stage}>
              <small>{diagnosticText(diagnostic)}</small>
              <DiagnosticTimeline diagnostic={diagnostic} label={diagnosticTimelineLabel} />
            </div>
          )}
          {failure && (
            <Button size="small" disabled={disabled} onClick={() => void retry()}>
              {labels.retry}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

/** Late callbacks from an old SDK attempt cannot replace the current viewer state. */
function connectViewer(
  element: HTMLElement,
  serverUrl: string,
  changed: (status: NekoViewerStatus) => void,
  diagnosticChanged: (value: NekoDiagnostic) => void,
  attachDesktop: ViewerProps['attachDesktop']
) {
  let active = true;
  const session = connectNekoSession(
    element,
    serverUrl,
    status => {
      if (active) changed(status);
    },
    attachDesktop,
    value => {
      if (active) diagnosticChanged(value);
    }
  );
  return {
    session,
    disconnect: () => {
      active = false;
      session.disconnect();
    }
  };
}

function DiagnosticTimeline({ diagnostic, label }: { diagnostic: NekoDiagnostic; label?: string | undefined }) {
  if (!diagnostic.timeline?.length) return null;
  return (
    <details>
      <summary>
        {label ?? 'Neko'} ({diagnostic.dropped ?? 0})
      </summary>
      <ol style={{ maxHeight: 180, overflow: 'auto' }}>
        {diagnostic.timeline.map(row => (
          <li key={row.seq}>
            {row.seq} +{row.elapsedMs}ms {row.event}: media={row.transport}, element={row.elementGeneration},
            sourceObserved={row.sourceGenerationObserved}, ready={row.readyState}, network={row.networkState}, playable=
            {String(row.playable)}, playing={String(row.playing)}, paused={String(row.paused)}, streamKnown=
            {String(row.streamKnown)}, streamActive={String(row.streamActive)}, videoTracks={row.videoTracks}, live=
            {row.liveVideoTracks}, ended={row.endedVideoTracks}, muted={row.mutedVideoTracks}, peerGeneration=
            {row.peerGeneration}, peerConnection={row.peerConnection}, peerIce={row.peerIce}, peerSignaling=
            {row.peerSignaling}
          </li>
        ))}
      </ol>
    </details>
  );
}
