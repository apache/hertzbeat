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

import { CloseOutlined, EyeInvisibleOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import type { LogFacetWorkspace } from '../model/explore-log-facet-workspace';
import type { ExploreLogFacetsProps } from './explore-log-facet-types';
import { logFacetGroups } from '../model/log-facet-groups';
import type { FacetDefinition } from '../model/log-facet-catalog';
import { ExploreGroupToggle } from './explore-group-toggle';
import styles from './explore-log-facets.module.css';

type FieldOption = { id: string; label: string; removable?: boolean };

type SectionsProps = {
  catalog: Array<{ value: string; label: string }>;
  definitions?: FacetDefinition[] | undefined;
  allowHide: boolean;
  disclosure: [string[], Dispatch<SetStateAction<string[]>>];
  coreFields: FieldOption[];
  addedFields: FieldOption[];
  workspace: LogFacetWorkspace;
  renderValues: ExploreLogFacetsProps['renderValues'];
};

export function FacetSections({
  catalog,
  coreFields,
  addedFields,
  workspace,
  definitions,
  disclosure: [closed, setClosed],
  allowHide,
  renderValues
}: SectionsProps) {
  const { t } = useTranslation();
  const { primary, grouped, other } = logFacetGroups(
    catalog,
    coreFields,
    addedFields,
    definitions ?? [],
    workspace.fieldVisibility?.hidden ?? []
  );
  const groups = [
    { id: 'core', title: t('explore.logFacets.core.title'), fields: primary },
    ...Array.from(grouped, ([title, fields]) => ({ id: 'group:' + title, title, fields })),
    { id: 'other', title: t('explore.logFacets.otherFields'), fields: other }
  ].map(group => ({ ...group, open: group.id === 'core' ? workspace.coreOpen : !closed.includes(group.id) }));
  const toggle = (id: string, open: boolean) =>
    id === 'core'
      ? workspace.setCoreOpen(!open)
      : setClosed(ids => (open ? [...ids, id] : ids.filter(item => item !== id)));
  return (
    <>
      {groups
        .filter(group => group.fields.length > 0)
        .map(group => (
          <section key={group.id} aria-label={group.title}>
            <h4 className={styles.fieldGroupTitle}>
              <ExploreGroupToggle open={group.open} onToggle={() => toggle(group.id, group.open)}>
                {group.title}
              </ExploreGroupToggle>
            </h4>
            <DisclosureContent open={group.open}>
              {() =>
                group.fields.map(field => (
                  <FacetSection
                    key={field.id}
                    field={field}
                    expanded={workspace.expandedFacetIds.includes(field.id)}
                    onToggle={workspace.toggleFacet}
                    onRemove={workspace.removeFacet}
                    onHide={
                      allowHide && !field.id.startsWith('calculated:') ? workspace.fieldVisibility?.hide : undefined
                    }
                    renderValues={renderValues}
                  />
                ))
              }
            </DisclosureContent>
          </section>
        ))}
    </>
  );
}

function FacetSection({
  field,
  expanded,
  onToggle,
  onRemove,
  onHide,
  renderValues
}: {
  field: FieldOption;
  expanded: boolean;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onHide: ((id: string) => void) | undefined;
  renderValues: ExploreLogFacetsProps['renderValues'];
}) {
  const { t } = useTranslation();
  return (
    <section className={styles.coreSection} aria-label={field.label}>
      <div className={styles.sectionHeading}>
        <ExploreGroupToggle open={expanded} onToggle={() => onToggle(field.id)}>
          {field.label}
        </ExploreGroupToggle>
        {onHide && (
          <Button
            type="text"
            size="small"
            aria-label={t('explore.logFacetCatalog.hide', { field: field.label })}
            icon={<EyeInvisibleOutlined aria-hidden />}
            onClick={() => onHide(field.id)}
          />
        )}
        {field.removable && (
          <Button
            type="text"
            size="small"
            aria-label={t('explore.logFacets.removeDisplayed', { field: field.label })}
            icon={<CloseOutlined aria-hidden />}
            onClick={() => onRemove(field.id)}
          />
        )}
      </div>
      <DisclosureContent open={expanded} measureContent>
        {() => <div className={styles.coreValues}>{renderValues(field.id, field.label)}</div>}
      </DisclosureContent>
    </section>
  );
}
