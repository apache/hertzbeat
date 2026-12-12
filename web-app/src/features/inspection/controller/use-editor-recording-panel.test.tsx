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
import { act, cleanup, render } from '@testing-library/react';
import { createRef, useImperativeHandle } from 'react';
import { createMemoryRouter, RouterProvider, type Location } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import {
  buildInspectionRecordingPath,
  buildInspectionWorkflowEditPath,
  inspectionRoutePaths
} from '@/shared/navigation/app-paths';
import { useEditorRecordingPanel } from './use-editor-recording-panel';

const recordingId = '11111111-1111-4111-8111-111111111111';
const checkpointId = '22222222-2222-4222-8222-222222222222';
const previousId = '33333333-3333-4333-8333-333333333333';
const recordingPath = buildInspectionRecordingPath(recordingId);
const writer = { owner: 'fixture', id: recordingId, revision: 4, clientId: '44444444-4444-4444-8444-444444444444' };
const editorEntry = {
  pathname: inspectionRoutePaths.create,
  search: `?checkpoint=${checkpointId}`,
  state: { authorizationSourceRecordingId: previousId }
};

afterEach(cleanup);

function mountEditor(initialEntries: Partial<Location>[] = [editorEntry]) {
  const panel = createRef<ReturnType<typeof useEditorRecordingPanel>>();
  function Editor() {
    const value = useEditorRecordingPanel();
    useImperativeHandle(panel, () => value, [value]);
    return null;
  }
  const router = createMemoryRouter(
    [
      { path: inspectionRoutePaths.create, element: <Editor /> },
      { path: inspectionRoutePaths.edit, element: <Editor /> },
      { path: inspectionRoutePaths.list, element: <p>Inspections</p> }
    ],
    { initialEntries }
  );
  const { unmount } = render(<RouterProvider router={router} />);
  const query = () => Object.fromEntries(new URLSearchParams(router.state.location.search));
  return { router, panel, query, unmount };
}

function pendingLaunch(open: ReturnType<typeof useEditorRecordingPanel>['open']) {
  let resolvePath!: (path: string) => void;
  const completed = new Promise<string>(resolve => {
    resolvePath = resolve;
  }).then(path => open(path, writer));
  return () =>
    act(async () => {
      resolvePath(recordingPath);
      await completed;
    });
}

it('opens the workbench on the editor route and returns to the original editor entry', () => {
  const { router, panel, query } = mountEditor();
  const original = router.state.location;
  act(() => panel.current!.open(recordingPath));
  expect(router.state.location).toMatchObject({ pathname: original.pathname, state: original.state });
  expect(query()).toEqual({ checkpoint: checkpointId, workspaceRecording: recordingId });
  expect(panel.current!.id).toBe(recordingId);

  act(() => panel.current!.back?.(recordingId));
  expect(router.state.location).toEqual(original);
  expect(panel.current!.id).toBe('');
});

it('restores a saved workflow run and its embedded workbench with browser Back and Forward', async () => {
  const runId = '44444444-4444-4444-8444-444444444444';
  const { router, panel, query } = mountEditor([
    {
      ...editorEntry,
      pathname: buildInspectionWorkflowEditPath('55555555-5555-4555-8555-555555555555'),
      search: `?run=${runId}`
    }
  ]);
  const editor = router.state.location;
  act(() => panel.current!.open(recordingPath));
  const workbench = router.state.location;
  expect(workbench.pathname).toBe(editor.pathname);
  expect(query()).toEqual({ run: runId, workspaceRecording: recordingId });

  await act(() => router.navigate(-1));
  expect(router.state.location).toEqual(editor);
  expect(panel.current!.id).toBe('');
  await act(() => router.navigate(1));
  expect(router.state.location).toEqual(workbench);
  expect(panel.current!.id).toBe(recordingId);
  act(() => panel.current!.back?.(recordingId));
  expect(router.state.location).toEqual(editor);
});

it('selects the viewed retained recording on return and preserves the prior editor selection in history', async () => {
  const { router, panel, query } = mountEditor([
    { ...editorEntry, search: `${editorEntry.search}&recording=${previousId}` }
  ]);
  const priorSelection = router.state.location;
  act(() => panel.current!.open(recordingPath));
  act(() => panel.current!.back?.(previousId));
  expect(panel.current!.id).toBe('');
  expect(query()).toEqual({ checkpoint: checkpointId, recording: recordingId });
  expect(router.state.location).toMatchObject({ pathname: priorSelection.pathname, state: priorSelection.state });
  const returned = router.state.location;

  await act(() => router.navigate(-1));
  expect(router.state.location).toEqual(priorSelection);
  await act(() => router.navigate(1));
  expect(router.state.location).toEqual(returned);
  expect(panel.current!.id).toBe('');
});

it('loads the panel from its URL after reload and leaves return to the standalone checkpoint link', () => {
  const original = mountEditor();
  const editor = original.router.state.location;
  act(() => original.panel.current!.open(recordingPath, writer));
  const workbench = original.router.state.location;
  expect(original.panel.current!.handoff?.writer).toBe(writer);
  expect(JSON.stringify(workbench).includes(writer.clientId)).toBe(false);
  expect(original.panel.current!.back).toBeTypeOf('function');
  const duplicate = mountEditor([editor, workbench]);
  expect(duplicate.panel.current!.handoff).toBeUndefined();
  duplicate.unmount();
  act(original.panel.current!.handoff!.consumed);
  expect(original.panel.current!.handoff).toBeUndefined();
  expect(original.router.state.location).toEqual(workbench);
  original.unmount();

  const reloaded = mountEditor([editor, workbench]);
  expect(reloaded.router.state.location).toEqual(workbench);
  expect(reloaded.panel.current!.id).toBe(recordingId);
  expect(reloaded.panel.current!.handoff).toBeUndefined();
  expect(reloaded.panel.current!.back).toBeUndefined();
});

it('expires an unconsumed writer when leaving its visit before the workspace loads', async () => {
  const { panel, router } = mountEditor();
  act(() => panel.current!.open(recordingPath, writer));
  expect(panel.current!.handoff?.writer).toBe(writer);
  const workbench = router.state.location;
  await act(() => router.navigate(-1));
  expect(panel.current!.handoff).toBeUndefined();
  await act(() => router.navigate(1));
  expect(router.state.location).toEqual(workbench);
  expect(panel.current!.handoff).toBeUndefined();
  await act(() => router.navigate(-1));
  act(() => panel.current!.open(recordingPath));
  expect(panel.current!.handoff).toBeUndefined();
});

it('ignores a late launch after navigation within the mounted editor', async () => {
  const { router, panel } = mountEditor();
  const finishLaunch = pendingLaunch(panel.current!.open);
  await act(() => router.navigate(`${editorEntry.pathname}?mode=record`));
  const next = router.state.location;

  await finishLaunch();
  expect(router.state.location).toEqual(next);
  expect(panel.current!.id).toBe('');
});

it('ignores a late launch after browser Back revisits the original editor history entry', async () => {
  const { router, panel } = mountEditor();
  const original = router.state.location;
  const finishLaunch = pendingLaunch(panel.current!.open);
  await act(() => router.navigate(`${original.pathname}?mode=record`));
  await act(() => router.navigate(-1));
  expect(router.state.location).toEqual(original);

  await finishLaunch();
  expect(router.state.location).toEqual(original);
  expect(panel.current!.id).toBe('');
  act(() => panel.current!.open(recordingPath));
  expect(panel.current!.id).toBe(recordingId);
  expect(panel.current!.handoff).toBeUndefined();
});

it('keeps the destination route when a pending launch resolves after the editor unmounts', async () => {
  const { router, panel } = mountEditor();
  const finishLaunch = pendingLaunch(panel.current!.open);
  await act(() => router.navigate(inspectionRoutePaths.list));
  expect(panel.current).toBeNull();
  const destination = router.state.location;

  await finishLaunch();
  expect(router.state.location).toEqual(destination);
});
