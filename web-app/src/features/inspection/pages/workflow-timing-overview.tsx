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
import { useTranslation } from 'react-i18next';
import { entryTitle, executionDuration, executionTime } from '../model/workflow-presentation';
import { traceLane, traceLanes } from '../model/trajectory-layout';
import type { ReportEntry } from '../model/workflow-report-contract';

export function TimingOverview({
  entries,
  selected,
  select
}: {
  entries: ReportEntry[];
  selected: string | undefined;
  select: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  if (!entries.length) return null;
  const start = Math.min(...entries.map(entry => entry.createdAt));
  const end = Math.max(...entries.map(entry => entry.createdAt + (entry.durationMs ?? 0)));
  const duration = Math.max(1, end - start);
  return (
    <div className="inspection-trace__overview" aria-label={t('inspection.execution.timing')}>
      {traceLanes.map(lane => (
        <div className="inspection-trace__lane" key={lane} data-tone={lane}>
          <span>{t(`inspection.trace.lane.${lane}`)}</span>
          <div>
            {entries
              .filter(entry => traceLane(entry) === lane)
              .map(entry => (
                <button
                  type="button"
                  key={entry.nodeRunId}
                  aria-pressed={selected === entry.nodeRunId}
                  title={`${entryTitle(t, entry)} · ${executionTime(i18n.language, entry.createdAt, true)} · ${executionDuration(i18n.language, entry.durationMs)}`}
                  style={{
                    left: `${Math.min(99.5, (100 * (entry.createdAt - start)) / duration)}%`,
                    width: entry.durationMs === undefined ? 2 : `${Math.max(0.3, (100 * entry.durationMs) / duration)}%`
                  }}
                  onClick={() => select(entry.nodeRunId)}
                  aria-label={entryTitle(t, entry)}
                />
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}
