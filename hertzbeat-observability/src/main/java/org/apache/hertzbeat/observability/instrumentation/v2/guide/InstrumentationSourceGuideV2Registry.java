/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.instrumentation.v2.guide;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeConfig;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ArtifactVerification;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException.ErrorCode;
import org.springframework.stereotype.Component;

/** Small recipe-keyed registry for backend-owned non-application guide templates. */
@Component
public class InstrumentationSourceGuideV2Registry {

    public static final String VECTOR_VERSION = "0.64.0";
    public static final LinuxArchives VECTOR_ARCHIVES = new LinuxArchives(
            vectorArchive("aarch64", "608693a8282198e7949cda0b3ac4ed0a81442dfc38e0271e71f384f10351d2e2"),
            vectorArchive("x86_64", "d84f6c3bf3faa3e07ab9af4149ebf68428ec062d197851078070a87d3895615b"));

    private static ArtifactVerification vectorArchive(String machine, String digest) {
        String name = "vector-" + VECTOR_VERSION + "-" + machine + "-unknown-linux-gnu.tar.gz";
        String releases = "https://github.com/vectordotdev/vector/releases/";
        return new ArtifactVerification(name, releases + "download/v" + VECTOR_VERSION + "/" + name,
                "sha256", digest, releases + "tag/v" + VECTOR_VERSION);
    }

    private final Map<String, Function<GuideContext, List<GuideBlock>>> templates;

    public InstrumentationSourceGuideV2Registry() {
        this.templates = Map.ofEntries(
                Map.entry("hertzbeat_hybrid_collector", InstrumentationSourceGuideV2Templates::hybridCollector),
                Map.entry("opentelemetry_collector", InstrumentationSourceGuideV2Templates::openTelemetry),
                Map.entry("logstash", InstrumentationSourceGuideV2Templates::logstash),
                Map.entry("fluent_bit", InstrumentationSourceGuideV2Templates::fluentBit),
                Map.entry("fluentd", InstrumentationSourceGuideV2Templates::fluentd),
                Map.entry("syslog", InstrumentationSourceGuideV2Templates::syslog),
                Map.entry("nginx", InstrumentationSourceGuideV2Templates::nginx),
                Map.entry("vector", InstrumentationSourceGuideV2Templates::vector),
                Map.entry("hertzbeat_host_metrics", InstrumentationSourceGuideV2Templates::hostMetrics),
                Map.entry("hertzbeat_prometheus", InstrumentationSourceGuideV2Templates::prometheus),
                Map.entry("hertzbeat_file_logs", InstrumentationSourceGuideV2Templates::fileLogs));
    }

    public static InstrumentationSourceGuideV2Registry official() {
        return new InstrumentationSourceGuideV2Registry();
    }

    public boolean supports(String recipeId) {
        return templates.containsKey(recipeId);
    }

    public List<GuideBlock> render(String recipeId, GuideContext context) {
        Function<GuideContext, List<GuideBlock>> template = templates.get(recipeId);
        if (template == null) {
            throw new InstrumentationV2RequestException(ErrorCode.SELECTION_INVALID);
        }
        Objects.requireNonNull(context, "context");
        if (!"http/protobuf".equals(context.protocol())
                && !("grpc".equals(context.protocol()) && supportsGrpcExporter(recipeId))) {
            throw new InstrumentationV2RequestException(ErrorCode.INTAKE_PROFILE_UNAVAILABLE);
        }
        if (("hertzbeat_prometheus".equals(recipeId) || "hertzbeat_file_logs".equals(recipeId)
                || "nginx".equals(recipeId))
                && !ManagedOtelRuntimeConfig.isValidSourceName(context.service().name())) {
            throw new InstrumentationV2RequestException(ErrorCode.CONTEXT_INVALID);
        }
        return List.copyOf(template.apply(context));
    }

    private boolean supportsGrpcExporter(String recipeId) {
        return switch (recipeId) {
            case "opentelemetry_collector", "logstash", "fluent_bit", "fluentd", "syslog" -> true;
            default -> false;
        };
    }

    /** Safe server-resolved values available to templates. */
    public record GuideContext(
            String endpoint,
            String protocol,
            ServiceIdentity service,
            Authentication authentication,
            String collectorId,
            Setup setup,
            boolean host) {

        public GuideContext(String endpoint, String protocol, ServiceIdentity service, Authentication authentication) {
            this(endpoint, protocol, service, authentication, null, null, true);
        }

        /** The template contains only a credential marker. Different destinations, scopes and file formats need separate files. */
        public String settingsDirectory(GuideBlock exporter) {
            return service.name().replace('/', '@') + "/" + DigestUtils.sha256Hex(exporter.content()).substring(0, 16);
        }

        public boolean merging() {
            return setup != null && setup.launch() != null && "merge".equals(setup.launch().mode());
        }

        public String entrypoint(String defaultName) {
            return setup == null || setup.entrypoint() == null ? defaultName : setup.entrypoint();
        }

        public GuideContext {
            Objects.requireNonNull(endpoint, "endpoint");
            Objects.requireNonNull(protocol, "protocol");
            Objects.requireNonNull(service, "service");
            Objects.requireNonNull(authentication, "authentication");
        }
    }
}
