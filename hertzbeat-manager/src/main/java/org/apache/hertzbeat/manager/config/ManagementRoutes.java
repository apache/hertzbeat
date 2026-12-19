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

import jakarta.servlet.http.HttpServletRequest;
import java.util.Set;
import org.apache.hertzbeat.manager.setup.api.SetupApiContract;
import org.springframework.web.util.UrlPathHelper;

/** Product boundaries also apply to installations with a pre-upgrade Sureness policy. */
final class ManagementRoutes {

    private static final Set<String> PUBLIC_READS = Set.of(
            "/api/apps/hierarchy",
            "/api/ui/session",
            "/api/status/page/public/org",
            "/api/status/page/public/component",
            "/api/status/page/public/incident",
            SetupApiContract.STATUS_PATH,
            "/actuator/health",
            "/actuator/health/liveness",
            "/actuator/health/readiness",
            "/actuator/prometheus");
    private static final Set<String> SESSION_AND_SETUP_WRITES = Set.of(
            "/api/account/auth/form",
            "/api/account/auth/refresh",
            "/api/ui/session",
            "/api/ui/session/refresh",
            SetupApiContract.UNLOCK_PATH,
            SetupApiContract.VALIDATE_PATH,
            SetupApiContract.CONFIGURATION_PATH,
            SetupApiContract.ADMINISTRATOR_PATH,
            SetupApiContract.OPTIONS_PATH,
            SetupApiContract.EXPORT_PATH,
            SetupApiContract.COMPLETE_PATH);
    private static final String LOG_INGEST_PREFIX = "/api/logs/ingest/";
    private static final Set<String> MACHINE_WRITES = Set.of("/api/otlp/v1/logs", "/api/otlp/v1/metrics",
            "/api/otlp/v1/traces", "/api/logs/otlp/v1/logs",
            "/api/v2/alerts", "/api/alerts/report");

    private ManagementRoutes() {
    }

    static boolean requiresAdministrator(HttpServletRequest request) {
        String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
        if (!under(path, "/api") && !under(path, "/actuator") && !under(path, "/h2-console")
                && !under(path, "/v2/api-docs") && !under(path, "/v3/api-docs")
                && !under(path, "/v3/api-docs.yaml") && !under(path, "/swagger-resources")) {
            return false;
        }
        return switch (request.getMethod()) {
            case "GET", "HEAD" -> !PUBLIC_READS.contains(path) && !child(path, "/api/i18n/")
                    && !child(path, "/api/status/page/public/component/")
                    && !child(path, "/api/setup/operations/");
            case "POST" -> !SESSION_AND_SETUP_WRITES.contains(path)
                    && !MACHINE_WRITES.contains(path)
                    && !isLegacyOtlpIngest(path)
                    && !under(path, "/api/push/prometheus")
                    && !child(path, "/api/alerts/report/");
            case "DELETE" -> !"/api/ui/session".equals(path);
            default -> true;
        };
    }

    static boolean isDatabaseConsole(HttpServletRequest request) {
        return under(UrlPathHelper.defaultInstance.getPathWithinApplication(request), "/h2-console");
    }

    private static boolean isLegacyOtlpIngest(String path) {
        return path.startsWith(LOG_INGEST_PREFIX) && "otlp".equalsIgnoreCase(path.substring(LOG_INGEST_PREFIX.length()));
    }

    private static boolean under(String path, String root) {
        return path.equals(root) || path.startsWith(root + "/");
    }

    private static boolean child(String path, String prefix) {
        return path.startsWith(prefix) && path.length() > prefix.length()
                && path.indexOf('/', prefix.length()) < 0;
    }
}
