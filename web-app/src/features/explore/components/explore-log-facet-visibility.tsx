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

import { MenuFoldOutlined, MenuUnfoldOutlined } from '@ant-design/icons';
import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'antd';

import { ResultRailContext } from './explore-result-rail-context';
import { LogFacetVisibilityContext } from './explore-log-facet-visibility-context';

export function LogFacetVisibilityButton() {
  const visibility = useContext(LogFacetVisibilityContext);
  return visibility ? <FacetVisibilityButton visible={visibility.visible} toggle={visibility.toggle} /> : null;
}

function FacetVisibilityButton(visibility: { visible: boolean; toggle: () => void; controls?: string }) {
  const { t } = useTranslation();
  const label = t(visibility.visible ? 'explore.perses.hideFacets' : 'explore.perses.showFacets');
  return (
    <Button
      icon={visibility.visible ? <MenuFoldOutlined aria-hidden /> : <MenuUnfoldOutlined aria-hidden />}
      aria-label={label}
      title={label}
      aria-expanded={visibility.visible}
      aria-controls={visibility.controls}
      onClick={visibility.toggle}
    >
      <span data-facet-toggle-label>{label}</span>
    </Button>
  );
}

export function TraceFacetVisibilityButton() {
  const rail = useContext(ResultRailContext);
  return rail ? <FacetVisibilityButton {...rail} /> : null;
}
