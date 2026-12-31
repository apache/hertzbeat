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

package org.apache.hertzbeat.observability.instrumentation.api;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.exc.InvalidFormatException;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Capability;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Framework;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.PollingDecision;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.SecretPlaceholder;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.junit.jupiter.api.Test;

class InstrumentationApiContractTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private static final String SECRET_NAME = "authorizationToken";
    private static final String SECRET_MARKER = "${HERTZBEAT_TOKEN}";

    @Test
    void rejectsBlockReferenceToUnknownSecretPlaceholder() {
        assertThrows(IllegalArgumentException.class, () -> response(
                Map.of(SECRET_NAME, SecretPlaceholder.authorizationToken()),
                block("export TOKEN=" + SECRET_MARKER, "missingPlaceholder")));
    }

    @Test
    void rejectsUndeclaredSecretMarkerInBlockContent() {
        assertThrows(IllegalArgumentException.class, () -> response(
                Map.of(SECRET_NAME, SecretPlaceholder.authorizationToken()),
                block("export TOKEN=" + SECRET_MARKER)));
    }

    @Test
    void rejectsSecretReferenceWhenBlockDoesNotContainMarker() {
        assertThrows(IllegalArgumentException.class, () -> response(
                Map.of(SECRET_NAME, SecretPlaceholder.authorizationToken()),
                block("start application", SECRET_NAME)));
    }

    @Test
    void rejectsUnusedOrDuplicateSecretMarkers() {
        assertThrows(IllegalArgumentException.class, () -> response(
                Map.of(SECRET_NAME, SecretPlaceholder.authorizationToken()),
                block("start application")));
        assertThrows(IllegalArgumentException.class, () -> response(
                Map.of(
                        SECRET_NAME, SecretPlaceholder.authorizationToken(),
                        "secondaryToken", SecretPlaceholder.authorizationToken()),
                block("export TOKEN=" + SECRET_MARKER, SECRET_NAME),
                block("export SECONDARY_TOKEN=" + SECRET_MARKER, "secondaryToken")));
    }

    @Test
    void acceptsOnlyBidirectionallyDeclaredSecretMarkers() {
        assertDoesNotThrow(() -> response(
                Map.of(SECRET_NAME, SecretPlaceholder.authorizationToken()),
                block("export TOKEN=" + SECRET_MARKER, SECRET_NAME)));
    }

    @Test
    void onboardingRequestsExposeNoSecretValueComponents() {
        assertNoSecretValueComponents(RenderRequest.class);
        assertNoSecretValueComponents(DetectionRequest.class);
        assertNoSecretValueComponents(IntakeProfile.class);
    }

    private RenderResponse response(Map<String, SecretPlaceholder> placeholders, GuideBlock... blocks) {
        return new RenderResponse(
                2, SourceKind.APPLICATION, "java_spring_boot_zero_code",
                null, null, null, List.of(), placeholders, List.of(blocks));
    }

    private GuideBlock block(String content, String... placeholders) {
        return new GuideBlock("configure_exporter", BlockType.ENVIRONMENT,
                "instrumentation.step.configure", null, "instrumentation.location.application_environment",
                "bash", content, null, List.of(placeholders));
    }

    private void assertNoSecretValueComponents(Class<? extends Record> contract) {
        for (var component : contract.getRecordComponents()) {
            String name = component.getName().toLowerCase(Locale.ROOT);
            assertFalse(name.contains("token"), component.getName());
            assertFalse(name.contains("secret"), component.getName());
        }
    }

    @Test
    void omitsAbsentOptionalServiceIdentityContext() throws Exception {
        ServiceIdentity identity = objectMapper.readValue(
                """
                        {"name":"checkout-api","namespace":"commerce","environment":"prod"}
                        """,
                ServiceIdentity.class);

        assertNull(identity.serviceInstanceId());
        assertNull(identity.endpoint());
        var serialized = objectMapper.readTree(objectMapper.writeValueAsString(identity));
        assertFalse(serialized.has("serviceInstanceId"));
        assertFalse(serialized.has("endpoint"));
    }

    @Test
    void freezesSelectionCapabilityAndDetectionEnums() {
        assertWireValues(Language.values(), "java", "dotnet", "nodejs", "python", "php", "go",
                "ruby", "rust", "elixir", "cpp", "swift", "generic");
        assertWireValues(
                Framework.values(),
                "spring_boot",
                "java_jar",
                "aspnet_core",
                "nodejs",
                "express",
                "django",
                "flask",
                "php_generic",
                "laravel",
                "go_generic",
                "generic");
        assertWireValues(Method.values(), "zero_code", "sdk", "ebpf");
        assertWireValues(Environment.values(), "vm", "docker", "kubernetes");
        assertWireValues(Platform.values(), "linux_amd64", "linux_arm64");
        for (String platform : List.of("windows_amd64", "macos_amd64", "macos_arm64", "any")) {
            assertThrows(InvalidFormatException.class,
                    () -> objectMapper.readValue(objectMapper.writeValueAsString(platform), Platform.class));
        }
        assertThrows(InvalidFormatException.class,
                () -> objectMapper.readValue("\"windows_service\"", Environment.class));
        assertWireValues(Capability.values(), "supported", "preview", "unsupported");
        assertWireValues(Signal.values(), "metrics", "logs", "traces");
        assertWireValues(
                DetectionStatus.values(), "waiting", "received", "unsupported", "unavailable", "error");
        assertWireValues(PollingDecision.values(), "continue_polling", "complete", "manual_retry");
        assertWireValues(
                DetectionErrorCode.values(),
                "signal_not_received",
                "signal_not_supported",
                "storage_unavailable",
                "storage_query_failed",
                "collector_unavailable",
                "authentication_failed",
                "invalid_context");
    }

    private void assertWireValues(Enum<?>[] values, String... expectedValues) {
        List<String> actualValues = Arrays.stream(values)
                .map(this::serializeEnum)
                .toList();
        assertEquals(List.of(expectedValues), actualValues);
    }

    private String serializeEnum(Enum<?> value) {
        try {
            return objectMapper.writeValueAsString(value).replace("\"", "");
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException(exception);
        }
    }
}
