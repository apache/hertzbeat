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

import { useEffect, useState } from 'react';
import { loadWorkflowArtifact } from '../api/workflow-api';
export function useWorkflowArtifact(runId: string, file: string): { url?: string; html?: string; failed?: boolean } {
  const key = `${runId}/${file}`;
  const [artifact, setArtifact] = useState<{ key: string; url?: string; html?: string; failed?: boolean }>();
  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    const load = async () => {
      try {
        const blob = await loadWorkflowArtifact(runId, file);
        const document = file.endsWith('.html') ? await blob.text() : undefined;
        if (!active) return;
        if (document !== undefined) setArtifact({ key, html: document });
        else {
          objectUrl = URL.createObjectURL(blob);
          setArtifact({ key, url: objectUrl });
        }
      } catch {
        if (active) setArtifact({ key, failed: true });
      }
    };
    void load();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [runId, file, key]);
  return artifact?.key === key ? artifact : {};
}
export function useWorkflowDownload(runId: string, file: string) {
  const [failed, setFailed] = useState(false);
  const download = async () => {
    try {
      const blob = await loadWorkflowArtifact(runId, file);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setFailed(true);
    }
  };
  return { failed, download };
}
