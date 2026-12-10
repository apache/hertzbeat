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

package org.apache.hertzbeat.collector;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.ClassPathResource;

class CollectorApplicationConfigurationTest {

    @Test
    void packagedCollectorBindsTheNativeBrowserEnvironment() throws Exception {
        var source = new YamlPropertySourceLoader().load("collector", new ClassPathResource("application.yml")).stream()
                .filter(document -> "cluster".equals(document.getProperty("spring.config.activate.on-profile")))
                .findFirst().orElseThrow();
        String prefix = "collector.browser-runtime.";
        assertEquals("${HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE:disabled}", source.getProperty(prefix + "recording-egress-mode"));
        assertEquals("${HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT:screenshot}", source.getProperty(prefix + "workspace-transport"));
        assertEquals("${HERTZBEAT_BROWSER_MAX_INTERACTIVE_WORKSPACES:2}", source.getProperty(prefix + "max-interactive-workspaces"));
        assertEquals("${HERTZBEAT_BROWSER_MAX_REPLAY_WORKSPACES:8}", source.getProperty(prefix + "max-replay-workspaces"));
        assertEquals("${HERTZBEAT_BROWSER_SMOKESCREEN_BINARY:}", source.getProperty(prefix + "smokescreen-binary"));
        assertEquals("${HERTZBEAT_BROWSER_EGRESS_CONFIG:}", source.getProperty(prefix + "egress-config"));
    }

    @Test
    void shouldReferenceAvailableAutoconfigurationClasses() throws Exception {
        List<PropertySource<?>> propertySources = new YamlPropertySourceLoader()
                .load("collector", new ClassPathResource("application.yml"));
        String excludes = assertInstanceOf(String.class,
                propertySources.getFirst().getProperty("spring.autoconfigure.exclude"));

        for (String className : excludes.split(",")) {
            assertDoesNotThrow(() -> Class.forName(className.strip()), className);
        }
    }
}
