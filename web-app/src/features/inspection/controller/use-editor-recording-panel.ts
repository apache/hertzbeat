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
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  matchPath,
  NavigationType,
  useLocation,
  useNavigate,
  useNavigationType,
  useSearchParams
} from 'react-router-dom';
import { inspectionRoutePaths } from '@/shared/navigation/app-paths';
import type { RecordingCreator } from '../model/recording-workspace';

export function useEditorRecordingPanel() {
  const [search, setSearch] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const [openedHere, setOpenedHere] = useState('');
  const routeState: unknown = location.state;
  // Browser Back can revisit a history key after its original launch has expired.
  const visit = useMemo(() => Symbol(location.key), [location.key]);
  const activeVisit = useRef<symbol | undefined>(undefined);
  useLayoutEffect(() => {
    activeVisit.current = visit;
    return () => {
      activeVisit.current = undefined;
    };
  }, [visit]);
  const id = search.get('workspaceRecording') || '';
  const [launch, setLaunch] = useState<{ writer: RecordingCreator; visit: symbol; destination?: string }>();
  // Only the push from the launching editor can deliver this writer, even if the draft is still loading on Back.
  if (launch && launch.visit !== visit) {
    const arrived =
      navigationType === NavigationType.Push &&
      launch.destination === location.pathname + location.search + location.hash;
    setLaunch(arrived ? { writer: launch.writer, visit } : undefined);
  }
  const open = (path: string, writer?: RecordingCreator) => {
    const next = matchPath(inspectionRoutePaths.recording, path)?.params.recordingId;
    if (activeVisit.current !== visit || !next || next === id) return;
    setOpenedHere(next);
    const params = new URLSearchParams(search);
    params.set('workspaceRecording', next);
    setLaunch(
      writer?.id === next ? { writer, visit, destination: `${location.pathname}?${params.toString()}` } : undefined
    );
    setSearch(params, { state: routeState });
  };
  const back = (selectedId?: string) => {
    if (selectedId === id) {
      void navigate(-1);
      return;
    }
    const params = new URLSearchParams(search);
    params.delete('workspaceRecording');
    params.set('recording', id);
    setSearch(params, { replace: true, state: routeState });
  };
  const handoff =
    launch && !launch.destination && launch.visit === visit
      ? { writer: launch.writer, consumed: () => setLaunch(current => (current === launch ? undefined : current)) }
      : undefined;
  return { id, open, handoff, visitKey: location.key, back: id && id === openedHere ? back : undefined };
}
