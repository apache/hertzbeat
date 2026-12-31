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

import { SignalResultTable } from '@/platform/perses';
import { Button } from 'antd';
import { Fragment } from 'react';
import type { TFunction } from 'i18next';
import type { LogPattern } from '../model/explore-log-patterns';
import { patternDimensionLabel, patternFieldLabel } from '../model/log-pattern-fields';
import styles from './explore-log-transactions.module.css';
import fieldsStyles from './log-pattern-controls.module.css';

type OpenPattern = (g: LogPattern, button: HTMLElement, slot: number) => void;
export function PatternTable({
  rows,
  groupBy,
  t,
  open,
  selected
}: {
  rows: LogPattern[];
  groupBy: string[];
  t: TFunction;
  open: OpenPattern;
  selected: LogPattern | undefined;
}) {
  return (
    <div className={styles.scroll}>
      <SignalResultTable
        tableView={{ id: 'logs.patterns', label: t('explore.logPatterns.title') }}
        columns={[
          { id: 'pattern', label: t('explore.logPatterns.pattern') },
          ...groupBy.map(id => ({ id, label: patternFieldLabel(id, t) })),
          { id: 'count', label: t('explore.logPatterns.count') }
        ]}
      >
        <tbody>
          {rows.map(group => (
            <PatternRow key={group.key} group={group} selected={selected === group} open={open} />
          ))}
        </tbody>
      </SignalResultTable>
    </div>
  );
}
function PatternRow({ group, selected, open }: { group: LogPattern; selected: boolean; open: OpenPattern }) {
  return (
    <SignalResultTable.Row aria-selected={selected}>
      <td>
        <Button
          type="link"
          title={group.template}
          className={fieldsStyles.pattern ?? ''}
          onClick={e =>
            open(group, e.currentTarget, e.target instanceof HTMLElement ? Number(e.target.dataset.slot ?? 0) : 0)
          }
        >
          <span>
            {group.parts.map((part, i) => (
              <Fragment key={i}>
                {i > 0 && <mark data-slot={i - 1}>?{i}</mark>}
                {part}
              </Fragment>
            ))}
          </span>
        </Button>
      </td>
      {group.dimensions.map((value, i) => (
        <td key={i}>{patternDimensionLabel(value)}</td>
      ))}
      <td>{group.rows.length}</td>
    </SignalResultTable.Row>
  );
}
