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

import { useState } from 'react';
import { Segmented } from 'antd';
import type { TFunction } from 'i18next';
import type { LogFacetField } from '../model/explore-log-facets';
import { parseLogCalculatedV2 } from '../model/explore-log-calculated-v2';
import { ExploreLogCalculatedExtractionEditor } from './explore-log-calculated-extraction-editor';
import { FormulaEditor } from './explore-log-calculated-formula-editor';
import type { ValidateCalculatedFields } from '../model/explore-calculated-validation-contract';
import {
  calculatedSourceExpression,
  type CalculatedFieldOrigin
} from '../model/explore-log-calculated-field-expression';

export function ExploreLogCalculatedV2Editor({
  raw,
  editingId,
  search,
  sort,
  analysis,
  validate,
  t,
  onClose,
  onApply,
  sources = [],
  origin
}: {
  raw: string | undefined;
  editingId?: string;
  search?: string;
  sort?: string | undefined;
  analysis?: string | undefined;
  validate: ValidateCalculatedFields;
  t: TFunction;
  onClose: () => void;
  onApply: (raw: string) => void;
  sources?: LogFacetField[];
  origin?: CalculatedFieldOrigin | undefined;
}) {
  const editing = parseLogCalculatedV2(raw)?.fields.find(field => field.id === editingId);
  const initialExpression = origin && calculatedSourceExpression(origin.field);
  const [kind, setKind] = useState<'formula' | 'extraction'>(initialMode(origin, initialExpression));
  const mode = editing?.kind ?? kind;
  const modeControl = editingId ? null : (
    <Segmented
      block
      value={mode}
      onChange={value => setKind(value as 'formula' | 'extraction')}
      options={[
        { value: 'formula', label: t('explore.logCalculatedV2.formula') },
        { value: 'extraction', label: t('explore.logCalculatedV2.extraction') }
      ]}
    />
  );
  if (mode === 'extraction') {
    const options =
      origin && !sources.some(field => field.id === origin.field.id) ? [...sources, origin.field] : sources;
    return (
      <ExploreLogCalculatedExtractionEditor
        {...{ raw, editingId, search, sort, analysis, validate, t, onClose, onApply, origin, modeControl }}
        sources={options}
      />
    );
  }
  return (
    <FormulaEditor
      {...{ raw, editingId, search, sort, analysis, validate, t, onClose, onApply, modeControl }}
      initialExpression={initialExpression}
      origin={origin}
    />
  );
}

function initialMode(origin: CalculatedFieldOrigin | undefined, expression: string | undefined) {
  return expression && origin?.extractionSelection === undefined ? 'formula' : 'extraction';
}
