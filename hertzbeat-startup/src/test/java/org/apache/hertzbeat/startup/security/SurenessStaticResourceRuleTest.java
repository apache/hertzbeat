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

package org.apache.hertzbeat.startup.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import com.usthe.sureness.matcher.util.TirePathTree;
import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

/**
 * Guards the scope of the static-file exclusions.
 *
 * <p>The web ui bundle is served from the web root and from the `assets` directory. Suffix
 * exclusions that start with a `**` segment match at any depth, so they also match api routes
 * whose last path variable ends with such a suffix, for example `/api/monitors/{app}`. Sureness
 * evaluates the exclusion tree before any credential check, so those routes answered anonymous
 * callers.
 */
class SurenessStaticResourceRuleTest {

    private static final String SEPARATOR = "===";

    /**
     * `DefaultPathRoleMatcher` appends this marker to every exclusion before it builds the
     * tree, and treats a request as excluded only when the search returns it.
     */
    private static final String EXCLUDE = "exclude";

    private static TirePathTree excludeTree;

    @BeforeAll
    @SuppressWarnings("unchecked")
    static void loadSurenessConfig() throws IOException {
        List<String> excludedResource;
        try (InputStream in = SurenessStaticResourceRuleTest.class.getResourceAsStream("/sureness.yml")) {
            assertNotNull(in, "sureness.yml must be on the classpath");
            Map<String, Object> document = new Yaml().load(in);
            excludedResource = (List<String>) document.get("excludedResource");
        }
        assertNotNull(excludedResource, "excludedResource must be present");
        excludeTree = new TirePathTree();
        excludeTree.buildTree(excludedResource.stream()
                .map(rule -> (rule + SEPARATOR + EXCLUDE).toLowerCase())
                .collect(Collectors.toCollection(LinkedHashSet::new)));
    }

    private static String excluded(String path) {
        return excludeTree.searchPathFilterRoles(path + SEPARATOR + "get");
    }

    @Test
    void apiRoutesWithStaticSuffixAreNotExcludedFromAuthentication() {
        for (String suffix : List.of("html", "js", "css", "ico", "ttf", "png", "gif", "jpg", "svg", "json", "woff", "eot")) {
            assertNull(excluded("/api/monitors/website." + suffix), suffix);
            assertNull(excluded("/api/monitor/1/metrics/cpu." + suffix), suffix);
        }
    }

    @Test
    void webUiFilesStayExcludedFromAuthentication() {
        assertEquals(EXCLUDE, excluded("/index.html"));
        assertEquals(EXCLUDE, excluded("/main.e44dff807cac3b93.js"));
        assertEquals(EXCLUDE, excluded("/styles.4302bcbcdd3b970a.css"));
        assertEquals(EXCLUDE, excluded("/favicon.ico"));
        assertEquals(EXCLUDE, excluded("/assets/app-data.json"));
        assertEquals(EXCLUDE, excluded("/assets/img/avatar.svg"));
    }
}
