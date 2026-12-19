/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */

package org.apache.hertzbeat.manager.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.service.AccountService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

class TraceOperationPostScopeTest {
    @Test
    void newQueryIsReadonly() {
        assertEquals(AuthTokenScopes.READONLY_QUERY, scope("POST", "/api/traces/query-v2"));
    }

    @Test
    void oldRoutesAreUnchanged() {
        assertEquals(AuthTokenScopes.API_ADMIN, scope("POST", "/api/traces/unregistered"));
        assertEquals(AuthTokenScopes.READONLY_QUERY, scope("GET", "/api/traces/list"));
    }

    @Test
    void everyShippedPolicyAddsOnlyTheExactAuthenticatedReaderPost() throws Exception {
        Path root = Path.of("").toAbsolutePath().getParent();
        for (String path :
                List.of(
                        "hertzbeat-startup/src/main/resources/sureness.yml",
                        "hertzbeat-manager/src/test/resources/sureness.yml",
                        "hertzbeat-e2e/hertzbeat-observability-e2e/src/test/resources/sureness.yml",
                        "script/sureness.yml",
                        "script/docker-compose/hertzbeat-mysql-iotdb/conf/sureness.yml",
                        "script/docker-compose/hertzbeat-mysql-tdengine/conf/sureness.yml",
                        "script/docker-compose/hertzbeat-mysql-victoria-metrics/conf/sureness.yml",
                        "script/docker-compose/hertzbeat-postgresql-greptimedb/conf/sureness.yml",
                        "script/docker-compose/hertzbeat-postgresql-victoria-metrics/conf/sureness.yml")) {
            var lines = Files.readAllLines(root.resolve(path));
            assertEquals(
                    1L,
                    lines.stream()
                            .filter(
                                    line ->
                                            line.equals(
                                                    "  - /api/traces/query-v2===post===[admin]"))
                            .count(),
                    path);
            assertFalse(
                    lines.stream().anyMatch(line -> line.contains("/api/traces/**===post")), path);
            assertTrue(lines.contains("  - /api/traces/**===get===[admin,user,guest]"), path);
        }
    }

    private String scope(String method, String path) {
        return ReflectionTestUtils.invokeMethod(
                new ApiTokenValidationFilter(mock(AccountService.class)),
                "resolveRequiredScope",
                new MockHttpServletRequest(method, path));
    }
}
