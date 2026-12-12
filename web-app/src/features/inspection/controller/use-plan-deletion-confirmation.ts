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
import { useState } from 'react';
import type { DeletionPreview } from '../model/workflow-maintenance';

export function usePlanDeletionConfirmation(
  open: boolean,
  preview: {
    data: DeletionPreview | undefined;
    isFetching: boolean;
    isError: boolean;
  }
) {
  const [snapshot, setSnapshot] = useState<DeletionPreview>();
  const [invalidated, setInvalidated] = useState(false);
  const [consent, setConsent] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const changed = previewChanged(snapshot, preview.data);
  const stale = invalidated || changed;
  if (open !== wasOpen) {
    setWasOpen(open);
    setSnapshot(undefined);
    setInvalidated(false);
    setConsent(false);
  } else if (open && changed && !invalidated) {
    setInvalidated(true);
    setConsent(false);
  } else if (open && !snapshot && ready(preview)) {
    setSnapshot(preview.data);
  }
  const stopSchedule = open && !stale && consent;
  const blocked = !canConfirm(open, stale, ready(preview), snapshot, stopSchedule);
  return {
    deletionSnapshot: snapshot,
    confirmationInvalidated: stale,
    deletionBlocked: blocked,
    stopSchedule,
    setStopSchedule: setConsent
  };
}

function ready(preview: { data: DeletionPreview | undefined; isFetching: boolean; isError: boolean }) {
  return Boolean(preview.data) && !preview.isFetching && !preview.isError;
}
function canConfirm(
  open: boolean,
  stale: boolean,
  loaded: boolean,
  snapshot: DeletionPreview | undefined,
  consent: boolean
) {
  return open && !stale && loaded && Boolean(snapshot) && (!snapshot?.scheduleEnabled || consent);
}
function previewChanged(snapshot: DeletionPreview | undefined, latest: DeletionPreview | undefined) {
  if (!snapshot || !latest) return false;
  return (Object.keys(snapshot) as (keyof DeletionPreview)[]).some(key => snapshot[key] !== latest[key]);
}
