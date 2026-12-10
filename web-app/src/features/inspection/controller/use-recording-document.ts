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
import { useLayoutEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import type { RecordingCreatorHandoff, RecordingDraft } from '../model/recording-workspace';

export function useRecordingDocument(owner: string, initial: RecordingDraft, handoff?: RecordingCreatorHandoff) {
  const client = useQueryClient();
  const key = keys.recording(owner, initial.id);
  const draft = client.getQueryData<RecordingDraft>(key) ?? initial;
  const [clientId] = useState(() => {
    const writer = handoff?.writer;
    return writer && writer.owner === owner && writer.id === draft.id && writer.revision === draft.revision
      ? writer.clientId
      : crypto.randomUUID();
  });
  // Consume after commit so a repeated render can initialize the same mount.
  useLayoutEffect(() => {
    handoff?.consumed();
  }, [handoff]);
  const current = () => client.getQueryData<RecordingDraft>(key) ?? draft;
  const publish = (value: RecordingDraft) => client.setQueryData(key, value);
  return { draft, clientId, current, publish };
}
