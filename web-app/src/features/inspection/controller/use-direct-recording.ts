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
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSession } from '@/core/auth/session-context';
import { loadRecordingExecutors } from '../api/recording-workspace-api';
import {
  directRecordingExecutorReady,
  directRecordingTarget,
  type DirectRecordingView
} from '../model/direct-recording';
import { practiceEntryUrl } from '../model/inspection-practice';
import { workflowDraftSignature } from '../model/workflow-draft-signature';
import { workspaceOwner } from '../model/workspace-authoring';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import { invalidDirectAttempt, readDirectAttempt } from './direct-recording-attempt';
import { openDirectRecording, type DirectRecordingOptions } from './direct-recording-operations';

export function useDirectRecording(options: DirectRecordingOptions): DirectRecordingView {
  const form = useDirectRecordingForm(options);
  const retained = readDirectAttempt(form.owner);
  const invalid = invalidDirectAttempt(form.owner);
  const selected = selectedCollector(form, Boolean(retained));
  const start = useDirectRecordingStart(options, {
    ...form,
    target: form.practice || form.target,
    collector: selected
  });
  return {
    open: form.open,
    practice: Boolean(form.practice),
    show: () => {
      if (!options.enabled || options.blocked()) return;
      const old = readDirectAttempt(form.owner);
      form.setPractice('');
      form.setTarget(old?.input.targetUrl ?? directRecordingTarget(options.snapshot()));
      form.setCollector(old?.input.collectorIdentity ?? '');
      form.setError('');
      form.setOpen(true);
    },
    close: () => {
      if (!form.pending) form.setOpen(false);
    },
    pending: form.pending,
    error: form.error || (invalid ? 'inspection.recorder.direct.recoveryInvalid' : ''),
    url: form.url,
    target: form.target,
    setTarget: form.setTarget,
    collector: selected,
    setCollector: form.setCollector,
    executors: form.executors,
    refreshExecutors: async () => {
      if (!form.open || form.pending || !options.enabled || options.blocked()) return;
      await form.executors.refetch({ cancelRefetch: false });
    },
    retained: Boolean(retained) || invalid,
    invalid,
    start
  };
}
function selectedCollector(form: ReturnType<typeof useDirectRecordingForm>, retained: boolean) {
  const available = form.executors.data?.filter(value => value.ready) ?? [];
  if (form.practice && !retained && available.length === 1) return available[0]!.collectorIdentity;
  return form.collector || available[0]?.collectorIdentity || '';
}

function useDirectRecordingForm(options: DirectRecordingOptions) {
  const { session } = useSession();
  const owner = workspaceOwner(session);
  const [search] = useSearchParams();
  const { i18n } = useTranslation();
  const practiceEntry = search.toString() === 'mode=practice' && freshPracticeDraft(options);
  const [practice, setPractice] = useState(() =>
    practiceEntry && !readDirectAttempt(owner) && !invalidDirectAttempt(owner) ? practiceEntryUrl(i18n?.language) : ''
  );
  const [open, setOpen] = useState(
    () => options.enabled && (!search.toString() || search.toString() === 'mode=record' || practiceEntry)
  );
  const [target, setTarget] = useState(() => readDirectAttempt(owner)?.input.targetUrl ?? practice);
  const [collector, setCollector] = useState(() => readDirectAttempt(owner)?.input.collectorIdentity ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const previousOwner = useRef(owner);
  useLayoutEffect(() => {
    if (previousOwner.current === owner) return;
    previousOwner.current = owner;
    setOpen(false);
    setPractice('');
    setPending(false);
    setError('');
    setUrl('');
    setTarget(readDirectAttempt(owner)?.input.targetUrl ?? '');
    setCollector(readDirectAttempt(owner)?.input.collectorIdentity ?? '');
  }, [owner]);
  const executors = useQuery({
    queryKey: keys.recordingExecutors(owner),
    queryFn: loadRecordingExecutors,
    enabled: open && options.enabled,
    retry: false,
    staleTime: 30000
  });
  return {
    owner,
    practice,
    setPractice,
    open,
    setOpen,
    target,
    setTarget,
    collector,
    setCollector,
    pending,
    setPending,
    error,
    setError,
    url,
    setUrl,
    executors
  };
}
function freshPracticeDraft(options: DirectRecordingOptions) {
  if (!options.enabled || !options.freshCanvas) return false;
  const { name, canvas } = options.snapshot();
  return !name && workflowDraftSignature(name, canvas) === workflowDraftSignature(name, options.freshCanvas);
}
function useDirectRecordingStart(options: DirectRecordingOptions, form: ReturnType<typeof useDirectRecordingForm>) {
  const { t } = useTranslation();
  const { owner } = form;
  const latest = useRef({ options, owner });
  const active = useRef(false);
  const epoch = useRef(0);
  useLayoutEffect(() => {
    latest.current = { options, owner };
  }, [options, owner]);
  useLayoutEffect(() => {
    active.current = false;
    epoch.current++;
  }, [owner]);
  return async () => {
    if (active.current || !canStartDirectRecording(options, form)) return;
    if (practiceSourceChanged(form, options)) {
      form.setError('inspection.authoring.conflict');
      return;
    }
    const operation = ++epoch.current;
    active.current = true;
    form.setPending(true);
    form.setError('');
    try {
      const outcome = await openDirectRecording({
        owner,
        options,
        target: form.target,
        collector: form.collector,
        fallbackName: t(form.practice ? 'inspection.practice.title' : 'inspection.recorder.direct.defaultName'),
        latest: () => latest.current,
        created: form.setUrl
      });
      if (outcome && latest.current.owner === owner) {
        form.setError(outcome.error);
        if (outcome.accepted) {
          form.setOpen(false);
          options.showWorkspace(outcome.path, outcome.writer);
        }
      }
    } catch (failure) {
      if (latest.current.owner === owner) form.setError(directRecordingFailure(failure));
    } finally {
      if (operation === epoch.current) {
        active.current = false;
        if (latest.current.owner === owner) form.setPending(false);
      }
    }
  };
}
function canStartDirectRecording(options: DirectRecordingOptions, form: ReturnType<typeof useDirectRecordingForm>) {
  return options.enabled && !options.blocked() && directRecordingExecutorReady(form.executors, form.collector);
}
function practiceSourceChanged(form: ReturnType<typeof useDirectRecordingForm>, options: DirectRecordingOptions) {
  return Boolean(form.practice && !readDirectAttempt(form.owner) && !freshPracticeDraft(options));
}
function directRecordingFailure(failure: unknown) {
  return failure instanceof Error &&
    [
      'inspection.recorder.direct.invalidTarget',
      'inspection.recorder.direct.ambiguousSource',
      'inspection.recorder.direct.recoveryInvalid',
      'inspection.recorder.storageFailed'
    ].includes(failure.message)
    ? failure.message
    : 'inspection.recorder.direct.startUncertain';
}
