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

package org.apache.hertzbeat.manager.config;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.usthe.sureness.subject.support.NoneSubject;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Browser documents load the login gate; inspection data and control remain administrator-only. */
class InspectionRouteAuthorizationConfigTest {
    private static final List<String> CONFIGS = List.of(
            "hertzbeat-startup/src/main/resources/sureness.yml",
            "hertzbeat-manager/src/test/resources/sureness.yml",
            "hertzbeat-e2e/hertzbeat-observability-e2e/src/test/resources/sureness.yml",
            "script/sureness.yml",
            "script/docker-compose/hertzbeat-mysql-iotdb/conf/sureness.yml",
            "script/docker-compose/hertzbeat-mysql-tdengine/conf/sureness.yml",
            "script/docker-compose/hertzbeat-mysql-victoria-metrics/conf/sureness.yml",
            "script/docker-compose/hertzbeat-postgresql-greptimedb/conf/sureness.yml",
            "script/docker-compose/hertzbeat-postgresql-victoria-metrics/conf/sureness.yml");

    @Test
    void browserDocumentReadsReachTheSpaWithoutGrantingAnonymousWrites() throws Exception {
        for (String config : CONFIGS) {
            var matcher = SurenessPolicyTestSupport.matcher(config);
            for (String path : List.of("/inspections", "/inspections/fixture/edit", "/models")) {
                assertTrue(matcher.isExcludedResource(NoneSubject.builder().setTargetUri(path + "===get").build()),
                        config + " " + path);
                assertFalse(matcher.isExcludedResource(NoneSubject.builder().setTargetUri(path + "===post").build()),
                        config + " " + path);
            }
        }
    }

    @Test
    void recordingDocumentsLoadTheSpaAndRecordingApisRequireAdministratorAuthorization() throws Exception {
        for (String config : CONFIGS) {
            var matcher = SurenessPolicyTestSupport.matcher(config);
            String document = "/inspections/recordings/11111111-1111-4111-8111-111111111111";
            assertTrue(matcher.isExcludedResource(NoneSubject.builder().setTargetUri(document + "===get").build()), config);
            assertFalse(matcher.isExcludedResource(NoneSubject.builder().setTargetUri(document + "===post").build()), config);
            for (String path : List.of("/api/inspection-workflows/recordings/fixture", "/api/inspection-workflows/recordings/fixture/scopes")) {
                SurenessPolicyTestSupport.assertPolicy(matcher, config, path, "get", "[admin]");
            }
            for (String path : List.of("/api/inspection-workflows/recordings", "/api/inspection-workflows/recordings/fixture/claim",
                    "/api/inspection-workflows/recordings/fixture/commands", "/api/inspection-workflows/recordings/fixture/acknowledge")) {
                SurenessPolicyTestSupport.assertPolicy(matcher, config, path, "post", "[admin]");
            }
        }
    }

    @Test
    void workspaceControlCancellationAndReportsKeepAdministratorAuthorization() throws Exception {
        for (String config : CONFIGS) {
            var matcher = SurenessPolicyTestSupport.matcher(config);
            for (String path : List.of("/api/inspection-workflows/runs/fixture/report",
                    "/api/inspection-workflows/runs/fixture/trajectory",
                    "/api/inspection-workflows/runs/fixture/browser-workspaces",
                    "/api/models/profiles", "/api/models/profiles/revisions/fixture@1")) {
                SurenessPolicyTestSupport.assertPolicy(matcher, config, path, "get", "[admin]");
            }
            for (String path : List.of("/api/inspection-workflows/draft-runs",
                    "/api/inspection-workflows/runs/fixture/cancel",
                    "/api/inspection-workflows/runs/fixture/browser-workspaces/root/commands",
                    "/api/models/profiles", "/api/models/profiles/fixture/revisions")) {
                SurenessPolicyTestSupport.assertPolicy(matcher, config, path, "post", "[admin]");
            }
        }
    }
}
