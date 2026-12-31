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

import type { TFunction } from 'i18next';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { catalogField, catalogPath } from '../model/log-facet-catalog';
import type { FacetDefinition } from '../model/log-facet-catalog';
import type { LogFacetField } from '../model/explore-log-facets';
import { searchFieldName } from '../model/explore-log-search-authoring';
import { FacetFieldSearch } from './explore-log-facet-catalog-search';
import { FacetCatalogToolbar } from './explore-log-facet-catalog-toolbar';
import { FacetSections } from './explore-log-facet-sections';
import { FacetReadState } from './explore-log-facet-state';
import type { ExploreLogFacetsProps } from './explore-log-facet-types';
import type { LogFacetWorkspace } from '../model/explore-log-facet-workspace';
import styles from './explore-log-facets.module.css';
export type { ExploreLogFacetsProps } from './explore-log-facet-types';
export function ExploreLogFacets({ workspace, ...props }: ExploreLogFacetsProps & { workspace: LogFacetWorkspace }) {
  const { t } = useTranslation();
  const { data, unavailable, typedFailure } = facetCatalog(props);
  const disclosure = useState<string[]>([]);
  const { setAvailableFacetIds } = workspace;
  const fields = useMemo(
    () => mergeFacetFields(data?.state === 'ready' ? data.fields : undefined, props.definitions),
    [data, props.definitions]
  );
  const { fieldOptions, coreFields, addedFields } = facetFieldLists(
    fields,
    props.definitions,
    props.extraFields,
    workspace.addedFacetIds,
    t
  );
  const usable = !typedFailure && fieldOptions.length > 0;
  useEffect(() => {
    setAvailableFacetIds(
      !usable ? [] : [...fields.map(field => field.id), ...(props.extraFields ?? []).map(field => field.id)]
    );
    return () => setAvailableFacetIds([]);
  }, [fields, props.extraFields, setAvailableFacetIds, usable]);
  const chooseField = (id: string) => {
    const group = props.definitions?.find(def => def.field === id)?.group;
    if (group) disclosure[1](closed => closed.filter(key => key !== 'group:' + group));
    selectFacetField(id, fields, workspace, props.extraFields);
  };
  return (
    <section className={styles.facets} aria-label={t('explore.logFacets.title')}>
      <FacetFieldSearch
        options={fieldOptions}
        enabled={usable}
        onFieldChange={chooseField}
        catalogAction={props.catalogAction}
      />
      <FacetCatalogToolbar data={data} hasCatalog={usable} fieldOptions={fieldOptions} chooseField={chooseField} />
      <FacetReadState state={props.fields.state} unavailable={unavailable} onRetry={props.onCatalogRetry} />
      {usable && (
        <div className={styles.fieldSections}>
          <FacetSections
            catalog={fieldOptions}
            disclosure={disclosure}
            definitions={props.definitions}
            allowHide={Boolean(props.catalogAction)}
            coreFields={coreFields}
            addedFields={addedFields}
            workspace={workspace}
            renderValues={props.renderValues}
          />
        </div>
      )}
    </section>
  );
}

function facetFieldLists(
  fields: LogFacetField[],
  definitions: FacetDefinition[] | undefined,
  extraFields: ExploreLogFacetsProps['extraFields'],
  added: string[],
  t: TFunction
) {
  const labels = new Map(definitions?.map(def => [def.field, def.label + ' (' + catalogPath(def.field) + ')']));
  const fieldOptions = [
    ...fields.map(field => ({
      value: field.id,
      label:
        labels.get(field.id) ??
        (field.source === 'builtin' ? t(`explore.logFacets.builtin.${field.key}`) : facetFieldLabel(field))
    })),
    ...(extraFields ?? []).map(field => ({ value: field.id, label: field.label }))
  ];
  const coreFields = [
    { id: 'resource:host.name', label: t('explore.logFacets.core.host') },
    { id: 'builtin:serviceName', label: t('explore.logFacets.core.service') },
    { id: 'builtin:severityCategory', label: t('explore.logFacets.core.status') }
  ].filter(field => fieldOptions.some(option => option.value === field.id));
  const extraFieldIds = new Set((extraFields ?? []).map(field => field.id));
  const addedFields: Array<{ id: string; label: string; removable?: boolean }> = [
    ...added
      .filter(id => !coreFields.some(field => field.id === id) && !extraFieldIds.has(id))
      .map(id => fieldOptions.find(option => option.value === id))
      .filter((option): option is { value: string; label: string } => option !== undefined)
      .map(option => ({ id: option.value, label: option.label, removable: true })),
    ...(extraFields ?? [])
  ];
  return { fieldOptions, coreFields, addedFields };
}

function mergeFacetFields(observed: LogFacetField[] | undefined, definitions: FacetDefinition[] | undefined) {
  const indexed = new Map(observed?.map(field => [field.id, field]));
  for (const def of definitions ?? []) {
    const field = catalogField(def.field);
    if (field && !indexed.has(field.id)) indexed.set(field.id, field);
  }
  return [...indexed.values()];
}

function facetFieldLabel(field: LogFacetField) {
  return searchFieldName(field) ?? field.key;
}

function facetCatalog(props: ExploreLogFacetsProps) {
  const typedFailure = ['calculated_budget_exceeded', 'calculated_invalid_pattern'].includes(props.fields.state);
  const data = [
    'permission',
    'idle',
    'unavailable',
    'calculated_budget_exceeded',
    'calculated_invalid_pattern'
  ].includes(props.fields.state)
    ? undefined
    : props.fields.data;
  const hasCatalog =
    !typedFailure && ((data?.state === 'ready' && data.fields.length > 0) || Boolean(props.extraFields?.length));
  return {
    data,
    typedFailure,
    unavailable: data?.state === 'unavailable' || (data?.state === 'ready' && !hasCatalog)
  };
}

function selectFacetField(
  id: string,
  fields: LogFacetField[],
  workspace: LogFacetWorkspace,
  extraFields: ExploreLogFacetsProps['extraFields']
) {
  if (extraFields?.some(field => field.id === id)) {
    workspace.setCoreOpen(true);
    if (!workspace.expandedFacetIds.includes(id)) workspace.toggleFacet(id);
    return;
  }
  const field = fields.find(item => item.id === id);
  if (field) workspace.onAddFacet(field);
}
