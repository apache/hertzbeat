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

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.observability.shared.query.TelemetryQueryContextScope;

/** Shared application identity, signal, platform and component types for instrumentation guides. */
public final class InstrumentationApiContract {

    private InstrumentationApiContract() {
    }

    /** Supported language families. */
    public enum Language {
        @JsonProperty("java")
        JAVA,
        @JsonProperty("dotnet")
        DOTNET,
        @JsonProperty("nodejs")
        NODEJS,
        @JsonProperty("python")
        PYTHON,
        @JsonProperty("php")
        PHP,
        @JsonProperty("go")
        GO,
        @JsonProperty("ruby")
        RUBY,
        @JsonProperty("rust")
        RUST,
        @JsonProperty("elixir")
        ELIXIR,
        @JsonProperty("cpp")
        CPP,
        @JsonProperty("swift")
        SWIFT,
        @JsonProperty("generic")
        GENERIC
    }

    /** Framework or application launch family. */
    public enum Framework {
        @JsonProperty("spring_boot")
        SPRING_BOOT,
        @JsonProperty("java_jar")
        JAVA_JAR,
        @JsonProperty("aspnet_core")
        ASPNET_CORE,
        @JsonProperty("nodejs")
        NODEJS,
        @JsonProperty("express")
        EXPRESS,
        @JsonProperty("django")
        DJANGO,
        @JsonProperty("flask")
        FLASK,
        @JsonProperty("php_generic")
        PHP_GENERIC,
        @JsonProperty("laravel")
        LARAVEL,
        @JsonProperty("go_generic")
        GO_GENERIC,
        @JsonProperty("generic")
        GENERIC
    }

    /** Instrumentation method. */
    public enum Method {
        @JsonProperty("zero_code")
        ZERO_CODE,
        @JsonProperty("sdk")
        SDK,
        @JsonProperty("ebpf")
        EBPF
    }

    /** Application deployment environment. */
    public enum Environment {
        @JsonProperty("vm")
        VM,
        @JsonProperty("docker")
        DOCKER,
        @JsonProperty("kubernetes")
        KUBERNETES
    }

    /** Runtime operating system and architecture. */
    public enum Platform {
        @JsonProperty("linux_amd64")
        LINUX_AMD64,
        @JsonProperty("linux_arm64")
        LINUX_ARM64
    }

    /** OpenTelemetry signal. */
    public enum Signal {
        @JsonProperty("metrics")
        METRICS,
        @JsonProperty("logs")
        LOGS,
        @JsonProperty("traces")
        TRACES
    }

    /** Product maturity for one signal and method. */
    public enum Capability {
        @JsonProperty("supported")
        SUPPORTED,
        @JsonProperty("preview")
        PREVIEW,
        @JsonProperty("unsupported")
        UNSUPPORTED
    }

    /** How a third-party component version is selected. */
    public enum ComponentVersionPolicy {
        @JsonProperty("pinned")
        PINNED,
        @JsonProperty("language_specific")
        LANGUAGE_SPECIFIC
    }

    /** Stable machine-actionable detection errors. */
    public enum DetectionErrorCode {
        @JsonProperty("signal_not_received")
        SIGNAL_NOT_RECEIVED,
        @JsonProperty("signal_not_supported")
        SIGNAL_NOT_SUPPORTED,
        @JsonProperty("storage_unavailable")
        STORAGE_UNAVAILABLE,
        @JsonProperty("storage_query_failed")
        STORAGE_QUERY_FAILED,
        @JsonProperty("collector_unavailable")
        COLLECTOR_UNAVAILABLE,
        @JsonProperty("authentication_failed")
        AUTHENTICATION_FAILED,
        @JsonProperty("invalid_context")
        INVALID_CONTEXT
    }

    /** Metrics, logs, and traces maturity matrix. */
    public record SignalCapabilities(Capability metrics, Capability logs, Capability traces) {
        /** Only the Linux ARM64 host guides have verified log export for these application runtimes. */
        public SignalCapabilities forRuntime(Language language, Environment environment, Platform platform) {
            if (logs == Capability.SUPPORTED
                    && (language == Language.DOTNET || language == Language.GO)
                    && (environment != Environment.VM || platform != Platform.LINUX_ARM64)) {
                return new SignalCapabilities(metrics, Capability.PREVIEW, traces);
            }
            return this;
        }

        public SignalCapabilities asPreview() {
            return new SignalCapabilities(preview(metrics), preview(logs), preview(traces));
        }

        private static Capability preview(Capability value) {
            return value == Capability.SUPPORTED ? Capability.PREVIEW : value;
        }

        public Capability capability(Signal signal) {
            return switch (signal) {
                case METRICS -> metrics;
                case LOGS -> logs;
                case TRACES -> traces;
            };
        }
    }

    /** Third-party component disclosure. */
    public record OfficialComponent(
            String name,
            String sourceUrl,
            String version,
            ComponentVersionPolicy versionPolicy,
            String license,
            String installationLocationKey,
            boolean official,
            boolean bundledWithHertzBeat,
            List<OfficialDependency> dependencies,
            List<ArtifactVerification> artifacts) {
        public OfficialComponent {
            dependencies = List.copyOf(dependencies);
            artifacts = List.copyOf(artifacts);
        }

        public String dependencyVersion(String packageName) {
            return dependencies.stream()
                    .filter(dependency -> packageName.equals(dependency.name()))
                    .map(OfficialDependency::version)
                    .findFirst()
                    .orElseThrow(() -> new IllegalStateException("Catalog dependency is missing: " + packageName));
        }
    }

    /** Additional pinned package required by a rendered framework guide. */
    public record OfficialDependency(
            String name,
            String sourceUrl,
            String version,
            String license,
            String purposeKey,
            boolean official,
            boolean bundledWithHertzBeat) {
    }

    /** Versioned integrity metadata for an artifact downloaded outside a package manager. */
    public record ArtifactVerification(
            String name,
            String downloadUrl,
            String algorithm,
            String digest,
            String provenanceUrl) {
    }

    /** OpenTelemetry service resource identity. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ServiceIdentity(
            String name,
            String namespace,
            String environment,
            String serviceInstanceId,
            String endpoint) {

        public ServiceIdentity {
            namespace = namespace == null || namespace.isBlank() ? null : namespace;
            environment = environment == null || environment.isBlank() ? null : environment;
            TelemetryQueryContextScope scope = new TelemetryQueryContextScope(serviceInstanceId, endpoint);
            serviceInstanceId = scope.instance();
            endpoint = scope.endpoint();
        }

        /** Resource attributes supplied by the operator, in guide display order. */
        public Map<String, String> resourceAttributes() {
            Map<String, String> attributes = new LinkedHashMap<>();
            attributes.put("service.name", name);
            if (namespace != null) {
                attributes.put("service.namespace", namespace);
            }
            if (environment != null) {
                attributes.put("deployment.environment.name", environment);
            }
            if (serviceInstanceId != null) {
                attributes.put("service.instance.id", serviceInstanceId);
            }
            return attributes;
        }

        public ServiceIdentity(String name, String namespace, String environment) {
            this(name, namespace, environment, null, null);
        }
    }
}
