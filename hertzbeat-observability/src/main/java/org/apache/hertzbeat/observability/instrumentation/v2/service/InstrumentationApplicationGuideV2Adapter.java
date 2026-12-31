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

package org.apache.hertzbeat.observability.instrumentation.v2.service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.stream.Collectors;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.guide.InstrumentationGuideAdapterRegistry;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException.ErrorCode;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.springframework.stereotype.Component;

/** Renders the application's official guide using the selected intake and catalog recipe. */
@Component
public class InstrumentationApplicationGuideV2Adapter {

    private static final String TOKEN_MARKER = "${HERTZBEAT_TOKEN}";
    private static final String TOKEN_NAME = "authorizationToken";
    private final InstrumentationGuideAdapterRegistry adapterRegistry;

    public InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry adapterRegistry) {
        this.adapterRegistry = adapterRegistry;
    }

    public List<GuideBlock> blocks(RecipeOption recipe, GuideContext context) {
        var launch = context.setup() == null ? null : context.setup().launch();
        // The eBPF agent is a separate foreground process, including when it observes a container.
        boolean shellAgent = recipe.method() == Method.EBPF;
        var exporter = environment(context.endpoint(), context.protocol(), context.service(), context.collectorId(),
                context.authentication(), recipe.language(), context.host() || shellAgent, LaunchGuide.shell(launch));
        if (context.setup() != null && context.setup().djangoSettingsModule() != null) {
            // The Python instrumentor imports settings before manage.py or wsgi.py can choose the module.
            String setting = assignment("DJANGO_SETTINGS_MODULE", context.setup().djangoSettingsModule(), context.host());
            exporter = LaunchGuide.withContent(exporter, exporter.content() + "\n" + setting);
        }
        var source = link(recipe.components().getFirst().sourceUrl());
        var sdk = LinuxSdkGuide.forLanguage(recipe.language());
        if (sdk != null) {
            if (!"http/protobuf".equals(context.protocol())) {
                throw new InstrumentationV2RequestException(ErrorCode.INTAKE_PROFILE_UNAVAILABLE);
            }
            if (sdk == LinuxSdkGuide.CPP && launch != null && "integrate".equals(launch.mode())) {
                return CppProjectGuide.blocks(launch.target(), source, exporter, check());
            }
            var sample = sdk.blocks(source, exporter, check(), context.authentication());
            return launch == null ? sample : LaunchGuide.render(recipe, context, sample, exporter, source, check());
        }
        List<GuideBlock> blocks = new ArrayList<>();
        blocks.add(source);
        List<GuideBlock> steps = adapterRegistry.require(recipe.language()).render(recipe, context, exporter);
        boolean example = launch != null && "sample".equals(launch.mode());
        if (launch != null && !example) {
            return LaunchGuide.render(recipe, context, steps, exporter, source, check());
        }
        if (context.host() && (example || recipe.language() == Language.GO && !shellAgent)) {
            blocks.addAll(LinuxApplicationExamples.blocks(recipe, context, steps));
        }
        boolean scriptExample = context.host() && !example && recipe.language() == Language.JAVA;
        steps.stream().filter(step -> !context.host() || !step.id().startsWith("container_"))
                .filter(step -> scriptExample || !step.id().startsWith("start_script_"))
                .forEach(blocks::add);
        blocks.add(check());
        return List.copyOf(blocks);
    }

    private GuideBlock environment(
            String endpoint,
            String protocol,
            ServiceIdentity service,
            String collectorId,
            Authentication authentication,
            Language language,
            boolean host,
            boolean shell) {
        String instanceId = service.serviceInstanceId();
        if (instanceId != null && (instanceId.indexOf(',') >= 0 || instanceId.indexOf('=') >= 0)) {
            throw new InstrumentationV2RequestException(ErrorCode.CONTEXT_INVALID);
        }
        var attributes = service.resourceAttributes();
        attributes.remove("service.name");
        if (collectorId != null) {
            attributes.put("hertzbeat.collector.id", collectorId);
        }
        String resourceAttributes = attributes.entrySet().stream()
                .map(entry -> entry.getKey() + "=" + entry.getValue()).collect(Collectors.joining(","));
        // Erlang's key_value_list parser trims but does not percent-decode the header value.
        String bearer = language == Language.ELIXIR ? "Bearer " : "Bearer%20";
        if ((!host || !shell) && instanceId != null && !instanceId.matches("[A-Za-z0-9._:/@-]+")) {
            throw new InstrumentationV2RequestException(ErrorCode.CONTEXT_INVALID);
        }
        var values = new LinkedHashMap<String, String>();
        values.put("OTEL_EXPORTER_OTLP_ENDPOINT", endpoint);
        values.put("OTEL_EXPORTER_OTLP_PROTOCOL", protocol);
        if (authentication == Authentication.BEARER_TOKEN) {
            values.put("OTEL_EXPORTER_OTLP_HEADERS", "Authorization=" + bearer + TOKEN_MARKER);
        }
        values.put("OTEL_SERVICE_NAME", service.name());
        if (!attributes.isEmpty()) {
            values.put("OTEL_RESOURCE_ATTRIBUTES", resourceAttributes);
        }
        // Docker --env-file and kubectl --from-env-file use literal KEY=value lines, not shell syntax.
        String content = values.entrySet().stream()
                .map(entry -> assignment(entry.getKey(), entry.getValue(), host && shell))
                .collect(Collectors.joining("\n"));
        // A second guide can be sourced in the same shell after clearing the scope or changing destinations.
        if (host && shell) {
            content = LaunchGuide.clearSignalOverrides("unset ") + content;
            if (attributes.isEmpty()) {
                content = "unset OTEL_RESOURCE_ATTRIBUTES\n" + content;
            }
            if (authentication != Authentication.BEARER_TOKEN) {
                content = "unset OTEL_EXPORTER_OTLP_HEADERS\n" + content;
            }
        }
        return new GuideBlock(
                "configure_exporter",
                BlockType.ENVIRONMENT,
                "instrumentation.v2.block.configure_exporter",
                null,
                host ? "instrumentation.location.application_host" : "instrumentation.location.container_definition",
                host && shell ? "bash" : "dotenv",
                content,
                null,
                authentication == Authentication.BEARER_TOKEN ? List.of(TOKEN_NAME) : List.of());
    }

    private GuideBlock link(String href) {
        return new GuideBlock(
                "official_source",
                BlockType.LINK,
                "instrumentation.v2.block.official_source",
                null,
                "instrumentation.location.external",
                null,
                null,
                href,
                List.of());
    }

    private GuideBlock check() {
        return new GuideBlock(
                "validate_signals",
                BlockType.CHECK,
                "instrumentation.v2.block.validate_signals",
                "instrumentation.v2.check.detect_scoped_signals",
                "instrumentation.location.hertzbeat_ui",
                null,
                null,
                null,
                List.of());
    }

    private String assignment(String key, String value, boolean host) {
        if (value.indexOf('\n') >= 0 || value.indexOf('\r') >= 0) {
            throw new InstrumentationV2RequestException(ErrorCode.CONTEXT_INVALID);
        }
        if (!host) {
            return key + "=" + value;
        }
        return "export " + key + "=" + ("OTEL_SERVICE_NAME".equals(key) ? value : shellQuote(value));
    }

    private String shellQuote(String value) {
        return "'" + value.replace("'", "'\"'\"'") + "'";
    }
}
