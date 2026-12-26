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

import { Fragment, useState, type CSSProperties } from 'react';
import { Button } from 'antd';
import { CaretDownOutlined, CaretRightOutlined } from '@ant-design/icons';
import type { TFunction } from 'i18next';
import type { LogMeasure } from '../../logs/log-measure';
import type { LogAnalysisResult } from '../../logs/log-analysis';
import type { GroupActions } from './log-grouping-display';
import { MeasureSample } from './log-additional-measure-cells';
import { logFrequencyPercent, type FrequencyNode } from './log-frequency-tree';
import styles from './log-frequency.module.css';

type Props = GroupActions & { nodes: FrequencyNode[]; data: LogAnalysisResult; t: TFunction; pie: boolean };
export function LogFrequencyTable(props: Props) {
  const { nodes, data, t } = props;
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  function toggle(id: string) {
    setClosed(old => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const measures = [...(data.measure ? [data.measure] : []), ...(data.additionalMeasures ?? [])];
  const rows = (items: FrequencyNode[], depth: number): React.ReactNode =>
    items.map(node => {
      const open = !closed.has(node.id);
      return (
        <Fragment key={node.id}>
          <tr>
            <th scope="row" style={{ '--log-depth': depth } as CSSProperties}>
              <GroupName {...props} node={node} open={open} toggle={toggle} />
            </th>
            <td>{node.count.toLocaleString()}</td>
            <td>{logFrequencyPercent.format(node.count / data.matchingTotal)}</td>
            <NodeMeasurements {...{ node, measures, t }} />
          </tr>
          {!props.pie && open && rows(node.children, depth + 1)}
        </Fragment>
      );
    });
  return (
    <div className={styles.scroll} role="region" aria-label={t('explore.logAnalysis.table')} tabIndex={0}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{t('explore.logAnalysis.value')}</th>
            <th scope="col">{t('explore.logAnalysis.count')}</th>
            <th scope="col">{t('explore.logAnalysis.share')}</th>
            {measures.map(measure => (
              <th scope="col" key={measure.function + measure.field}>
                {t('explore.logAnalysis.measureValue', {
                  function: t(`explore.logAnalysis.${measure.function}`),
                  field: measure.field
                })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{rows(nodes, 0)}</tbody>
      </table>
    </div>
  );
}
function GroupName({
  node,
  open,
  toggle,
  t,
  pie,
  onGroup,
  canOpenGroup
}: GroupActions & {
  node: FrequencyNode;
  open: boolean;
  toggle: (id: string) => void;
  t: TFunction;
  pie: boolean;
}) {
  const label = pie ? node.path : node.name;
  const enabled = node.group && canOpenGroup?.(node.group);
  return (
    <span className={styles.name}>
      {!pie && node.children.length > 0 && (
        <Button
          type="text"
          size="small"
          aria-label={node.path}
          aria-expanded={open}
          onClick={() => toggle(node.id)}
          icon={open ? <CaretDownOutlined /> : <CaretRightOutlined />}
        />
      )}
      {onGroup && enabled && node.group ? (
        <Button
          type="link"
          size="small"
          className={styles.groupName!}
          title={node.path}
          aria-label={t('explore.logAnalysis.openGroup', { value: node.path })}
          onClick={() => onGroup(node.group!)}
        >
          {label}
        </Button>
      ) : (
        <span title={node.path}>{label}</span>
      )}
    </span>
  );
}

function NodeMeasurements({ node, measures, t }: { node: FrequencyNode; measures: LogMeasure[]; t: TFunction }) {
  const group = node.group;
  const values = group && [...(group.measurement ? [group.measurement] : []), ...(group.additionalMeasurements ?? [])];
  return measures.map((measure, i) => (
    <td key={measure.function + measure.field}>
      {values?.[i] ? <MeasureSample measure={measure} value={values[i]} t={t} /> : '—'}
    </td>
  ));
}
