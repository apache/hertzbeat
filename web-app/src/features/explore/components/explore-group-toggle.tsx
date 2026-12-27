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

import { RightOutlined } from '@ant-design/icons';
import { Fragment } from 'react';
import styles from './explore-group-toggle.module.css';

export function ExploreFacetLabel({ children }: { children: string }) {
  return (
    <span className={styles.label} title={children}>
      {children.split(/(?<=[._/-])/u).map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

export function ExploreGroupToggle({
  open,
  onToggle,
  children
}: {
  open: boolean;
  onToggle: () => void;
  children: string;
}) {
  return (
    <button type="button" className={styles.toggle} aria-label={children} aria-expanded={open} onClick={onToggle}>
      <RightOutlined className={styles.chevron} data-hb-disclosure-chevron aria-hidden />
      <ExploreFacetLabel>{children}</ExploreFacetLabel>
    </button>
  );
}
