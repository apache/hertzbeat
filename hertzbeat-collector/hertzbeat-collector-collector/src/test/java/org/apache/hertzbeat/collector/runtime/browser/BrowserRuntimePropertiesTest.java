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

package org.apache.hertzbeat.collector.runtime.browser;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.BindException;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

class BrowserRuntimePropertiesTest {
    @Test
    void rejectsUnknownDirectTransportAtConfigurationBinding() {
        var binder = new Binder(new MapConfigurationPropertySource(Map.of("collector.browser-runtime.workspace-transport", "neko",
                "collector.browser-runtime.direct-recording-transport", "auto")));
        assertThrows(BindException.class, () -> binder.bind("collector.browser-runtime", Bindable.of(BrowserRuntimeProperties.class)));
    }

    @Test
    void ownedEgressRequiresAnExplicitOperatorModeAndKeepsGuestBinaryPathsAsConfiguration() {
        var properties = new BrowserRuntimeProperties();
        assertEquals("disabled", properties.getRecordingEgressMode());
        var binder = new Binder(new MapConfigurationPropertySource(Map.of(
                "collector.browser-runtime.recording-egress-mode", "namespace",
                "collector.browser-runtime.smokescreen-binary", "/guest/toolchain/smokescreen")));
        var configured = binder.bind("collector.browser-runtime", Bindable.of(BrowserRuntimeProperties.class)).get();
        assertEquals("namespace", configured.getRecordingEgressMode());
        assertEquals("/guest/toolchain/smokescreen", configured.getSmokescreenBinary());
        assertThrows(IllegalArgumentException.class, () -> properties.setRecordingEgressMode("automatic"));
        assertThrows(IllegalArgumentException.class, () -> properties.setRecordingEgressMode(null));
        assertThrows(IllegalArgumentException.class, () -> properties.setSmokescreenBinary("/guest/bin\nforeign"));
    }

    @Test
    void defaultsToThirtyMinutesWithoutChangingTheIdleTimeout() {
        var properties = new BrowserRuntimeProperties();
        assertEquals(Duration.ofMinutes(30), properties.getDirectRecordingTimeout());
        assertEquals(120_000, properties.getWorkspaceIdleTimeoutMs());
    }

    @Test
    void bindsTheExistingConfigurationPrefixAndAcceptsBothRootLifetimeBounds() {
        for (String value : new String[]{"1m", "45m", "1h"}) {
            var binder = new Binder(new MapConfigurationPropertySource(Map.of("collector.browser-runtime.direct-recording-timeout", value)));
            var properties = binder.bind("collector.browser-runtime", Bindable.of(BrowserRuntimeProperties.class)).get();
            assertEquals(Duration.ofMinutes(value.equals("1m") ? 1 : value.equals("45m") ? 45 : 60), properties.getDirectRecordingTimeout());
        }
    }

    @Test
    void rejectsRootLifetimesOutsideTheWorkerLimit() {
        for (String value : new String[]{"59s", "3601s", "0m"}) {
            var binder = new Binder(new MapConfigurationPropertySource(Map.of("collector.browser-runtime.direct-recording-timeout", value)));
            assertThrows(BindException.class, () -> binder.bind("collector.browser-runtime", Bindable.of(BrowserRuntimeProperties.class)));
        }
        assertThrows(IllegalArgumentException.class, () -> new BrowserRuntimeProperties().setDirectRecordingTimeout(null));
    }
}
