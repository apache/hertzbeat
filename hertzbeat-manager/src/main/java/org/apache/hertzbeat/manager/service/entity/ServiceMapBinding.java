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

package org.apache.hertzbeat.manager.service.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** Operator-owned objective and public status component for a single scoped service identity. */
@Entity
@Table(name = "hzb_service_map_binding")
@Getter
@Setter
@NoArgsConstructor
public class ServiceMapBinding {
    @Id
    @Column(length = 512)
    private String serviceKey;
    @Version
    private Long revision;
    private Integer targetBasisPoints;
    private Integer windowDays;
    private Long componentId;
    @Column(columnDefinition = "TEXT")
    private String objectiveJson;
    @Column(columnDefinition = "TEXT")
    private String objectiveTargetsJson;
    @Column(columnDefinition = "TEXT")
    private String burnRateJson;
}
