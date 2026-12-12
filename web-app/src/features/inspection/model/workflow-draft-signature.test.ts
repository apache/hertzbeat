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
import { describe, it, expect } from 'vitest';
import { workflowDraftSignature } from './workflow-draft-signature';
import { inspectionQueryKeys } from './inspection-query-keys';
import { mergeWorkflow } from '../flowgram/workflow';
import { themedReport } from './workflow-report-theme';
describe('workflow presentation boundaries', () => {
  it('tracks authored data but ignores renderer dimensions', () => {
    const canvas = {
      nodes: [{ id: 'a', type: 'report', data: { title: 'Report' }, meta: { size: { width: 100, height: 50 } } }],
      edges: []
    };
    const original = workflowDraftSignature('Draft', canvas);
    canvas.nodes[0]!.meta.size.width = 200;
    expect(workflowDraftSignature('Draft', canvas)).toBe(original);
    canvas.nodes[0]!.data.title = 'Changed';
    expect(workflowDraftSignature('Draft', canvas)).not.toBe(original);
  });
  it('retains fixed shared references when merging a renderer snapshot', () => {
    const current = {
      nodes: [
        {
          id: 'start',
          type: 'login',
          data: {
            editorVariables: [{ name: 'count', text: '42', sharedRef: 'var:00000000-0000-4000-8000-000000000001@1' }]
          }
        }
      ],
      edges: [],
      variables: { count: 42 },
      sharedVariables: { count: 'var:00000000-0000-4000-8000-000000000001@1' },
      reusableGroups: []
    };
    const renderer = { nodes: current.nodes, edges: current.edges };
    expect(workflowDraftSignature('Draft', mergeWorkflow(renderer, current))).toBe(
      workflowDraftSignature('Draft', current)
    );
  });
  it('separates report language and run status in the cache', () => {
    expect(inspectionQueryKeys.workflowHtml('run', 'en-US', 'RUNNING')).not.toEqual(
      inspectionQueryKeys.workflowHtml('run', 'zh-CN', 'RUNNING')
    );
    expect(inspectionQueryKeys.workflowHtml('run', 'en-US', 'RUNNING')).not.toEqual(
      inspectionQueryKeys.workflowHtml('run', 'en-US', 'SUCCEEDED')
    );
  });
  it('uses trusted theme tokens without altering evidence or allowing style injection', () => {
    const html = '<style>body{background:white}</style><p>Recorded result</p>';
    const colors = {
      colorBgContainer: '#141414',
      colorText: '#fff',
      colorTextSecondary: '#aaa',
      colorBorderSecondary: '#333',
      colorSuccess: '#1a1',
      colorError: '#a11'
    };
    expect(themedReport(html, { ...colors, fontFamily: '"Arial"' } as typeof colors)).toContain('background:#141414');
    expect(html).toContain('background:white');
    expect(themedReport(html, { ...colors, colorText: '</style>' })).toBe(html);
  });
});
