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

package org.apache.hertzbeat.manager.inspection;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

/** Versioned, independent visual inspection plan. It stores only credential references, never credential values. */
@Entity
@Table(name = "browser_inspection_plan")
public class BrowserInspectionPlan {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 100)
    private String name;

    @Column(name = "target_url", nullable = false, length = 2048)
    private String targetUrl;

    @Column(name = "schema_version", nullable = false)
    private int schemaVersion;

    @Column(name = "plan_version", nullable = false)
    private int planVersion;

    @Column(name = "timeout_ms", nullable = false)
    private int timeoutMs;

    @Column(name = "workflow_json", nullable = false, columnDefinition = "TEXT")
    private String workflowJson;

    @Column(name = "created_at", nullable = false)
    private long createdAt;

    @Column(name = "updated_at", nullable = false)
    private long updatedAt;

    @Version
    private Long rowVersion;

    protected BrowserInspectionPlan() { }

    public static BrowserInspectionPlan create(String name, String targetUrl, int schemaVersion, int timeoutMs,
                                               String workflowJson, long now) {
        BrowserInspectionPlan plan = new BrowserInspectionPlan();
        plan.name = name;
        plan.targetUrl = targetUrl;
        plan.schemaVersion = schemaVersion;
        plan.planVersion = 1;
        plan.timeoutMs = timeoutMs;
        plan.workflowJson = workflowJson;
        plan.createdAt = now;
        plan.updatedAt = now;
        return plan;
    }

    public void update(String name, String targetUrl, int schemaVersion, int timeoutMs, String workflowJson, long now) {
        this.name = name;
        this.targetUrl = targetUrl;
        this.schemaVersion = schemaVersion;
        this.workflowJson = workflowJson;
        this.planVersion++;
        this.timeoutMs = timeoutMs;
        this.updatedAt = now;
    }

    public Long getId() { return id; }

    public String getName() { return name; }

    public String getTargetUrl() { return targetUrl; }

    public int getSchemaVersion() { return schemaVersion; }

    public int getPlanVersion() { return planVersion; }

    public int getTimeoutMs() { return timeoutMs; }

    public String getWorkflowJson() { return workflowJson; }

    public long getCreatedAt() { return createdAt; }

    public long getUpdatedAt() { return updatedAt; }
}
