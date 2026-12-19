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

package org.apache.hertzbeat.collector.runtime.otel;

import java.net.URI;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.Getter;
import lombok.Setter;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeConfig;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Configuration for the managed OpenTelemetry runtime.
 */
@Getter
@Setter
@ConfigurationProperties(prefix = "collector.otel-runtime")
public class OtelRuntimeProperties {

    private boolean enabled;

    private Path home = Path.of(".").toAbsolutePath().normalize();

    private Path binary;

    private Path config = Path.of("config", "otel-runtime.yaml");

    private Path log = Path.of("logs", "otel-runtime.log");

    private URI exportEndpoint = URI.create("http://127.0.0.1:1157/api/otlp");

    private Duration otlpHttpExporterTimeout = Duration.ofSeconds(5);

    private String token = "";

    private String collectorId = "";

    private String workspaceId = "default";

    private int configSchema = ManagedOtelRuntimeConfig.CURRENT_SCHEMA_VERSION;

    private long configRevision = 1;

    private boolean hostMetricsEnabled = true;

    private Duration hostMetricsInterval = Duration.ofSeconds(10);

    private Set<ManagedOtelRuntimeConfig.HostMetricsScraper> hostMetricsScrapers = Set.of(
            ManagedOtelRuntimeConfig.HostMetricsScraper.CPU,
            ManagedOtelRuntimeConfig.HostMetricsScraper.DISK,
            ManagedOtelRuntimeConfig.HostMetricsScraper.FILESYSTEM,
            ManagedOtelRuntimeConfig.HostMetricsScraper.LOAD,
            ManagedOtelRuntimeConfig.HostMetricsScraper.MEMORY,
            ManagedOtelRuntimeConfig.HostMetricsScraper.NETWORK,
            ManagedOtelRuntimeConfig.HostMetricsScraper.PAGING,
            ManagedOtelRuntimeConfig.HostMetricsScraper.PROCESSES
    );

    private List<ManagedOtelRuntimeConfig.PrometheusTarget> prometheusTargets = List.of();

    private Map<String, String> prometheusHeaderSecrets = Map.of();

    private Map<String, Path> prometheusTlsCaProfiles = Map.of();

    private List<ManagedOtelRuntimeConfig.FileLogSource> fileLogSources = List.of();

    private String environment = "";

    private Set<ManagedOtelRuntimeConfig.ResourceDetector> resourceDetectors = Set.of(
            ManagedOtelRuntimeConfig.ResourceDetector.ENV,
            ManagedOtelRuntimeConfig.ResourceDetector.SYSTEM
    );

    private Set<ManagedOtelRuntimeConfig.TelemetryFilterPreset> telemetryFilterPresets = Set.of();

    private List<Path> fileLogAllowRoots = List.of(Path.of("logs"));

    private List<Path> fileLogDenyPaths = List.of();

    private Map<String, List<String>> fileLogProfiles = Map.of();

    private Path fileStorageDirectory = Path.of("data", "otel-runtime");

    private String otlpGrpcEndpoint = "127.0.0.1:4317";

    private String otlpHttpEndpoint = "127.0.0.1:4318";

    private int datadogMetricsPort;

    private int otlpMaxRequestMiB = 4;

    private Duration otlpReadTimeout = Duration.ofSeconds(15);

    private Duration otlpWriteTimeout = Duration.ofSeconds(15);

    private Duration otlpIdleTimeout = Duration.ofSeconds(30);

    private boolean otlpGatewayEnabled;

    /**
     * Explicitly permits bearer-authenticated OTLP Gateway listeners without TLS for trusted internal/local networks.
     * Authentication remains mandatory, and the secure TLS requirement stays enabled by default.
     */
    private boolean otlpGatewayAllowPlaintext;

    private Path otlpGatewayCertificateFile;

    private Path otlpGatewayPrivateKeyFile;

    private Path otlpGatewayClientCaFile;

    private String otlpGatewayBearerToken = "";

    private Path otlpGatewayBearerTokenFile;

    private int runtimeMemoryLimitMiB = 256;

    private int runtimeMemorySpikeLimitMiB = 64;

    private Duration runtimeMemoryCheckInterval = Duration.ofSeconds(1);

    private int healthPort = 13133;

    private Duration healthTimeout = Duration.ofSeconds(2);

    private int internalTelemetryPort = 8888;

    private Duration internalTelemetryTimeout = Duration.ofMillis(500);

    private Duration validateTimeout = Duration.ofSeconds(15);

    private Duration startupTimeout = Duration.ofSeconds(20);

    private Duration shutdownTimeout = Duration.ofSeconds(10);

    private Duration restartDelay = Duration.ofSeconds(5);

    private Duration restartWindow = Duration.ofMinutes(10);

    private int maxRestarts = 5;

    private volatile ManagedOtelRuntimeConfig managedDesiredConfig;

    /** A nonzero port enables the local Agent metric intake. */
    public void setDatadogMetricsPort(int port) {
        if (port < 0 || port > 65535) {
            throw new IllegalArgumentException("Local Agent metric port must be between 0 and 65535");
        }
        this.datadogMetricsPort = port;
    }

    public ManagedOtelRuntimeConfig desiredConfig() {
        if (managedDesiredConfig != null) {
            return managedDesiredConfig;
        }
        return new ManagedOtelRuntimeConfig(
                configSchema,
                configRevision,
                hostMetricsEnabled,
                hostMetricsInterval,
                prometheusTargets,
                fileLogSources,
                environment,
                resourceDetectors,
                telemetryFilterPresets,
                hostMetricsScrapers
        );
    }

    void useDesiredConfig(ManagedOtelRuntimeConfig config) {
        managedDesiredConfig = config;
    }
}
