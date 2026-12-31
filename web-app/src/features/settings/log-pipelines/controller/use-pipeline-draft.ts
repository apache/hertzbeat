/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { previewPipelines } from '../api/log-pipeline-api';
import { draftPipeline, pipelineValues, type DraftPipeline, type Pipeline } from '../model/log-pipeline';
import { pipelineError } from './use-pipeline-policy';

export function usePipelineDraft(workspace: string, initial: Pipeline[]) {
  const [rows, setRows] = useState(() => initial.map(draftPipeline));
  const [sample, setSample] = useState('');
  const preview = useMutation({
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    mutationFn: (args: { pipelines: Pipeline[]; sample: string }) =>
      previewPipelines(workspace, args.pipelines, args.sample)
  });
  const values = pipelineValues(rows);
  return {
    rows,
    values,
    sample,
    result: preview.data,
    pending: preview.isPending,
    error: pipelineError(preview.error, 'logPipelines.previewFailed'),
    update: (next: DraftPipeline[]) => {
      preview.reset();
      setRows(next);
    },
    setSample: (text: string) => {
      preview.reset();
      setSample(text);
    },
    run: () => {
      if (sample.trim() && !preview.isPending) preview.mutate({ pipelines: values, sample });
    }
  };
}
