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

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.SecretPlaceholder;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.OtlpTransport;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.TransportSecurity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException.ErrorCode;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** Renders guide blocks for the selected source, runtime and intake profile. */
@Service
public class InstrumentationGuideV2Renderer {

    private static final Pattern RESOURCE_VALUE = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._/-]{0,127}");
    private static final String TOKEN_MARKER = "${HERTZBEAT_TOKEN}";
    private static final String TOKEN_NAME = "authorizationToken";
    private final InstrumentationCatalogV2Service catalogService;
    private final InstrumentationIntakeProfileV2Service profileService;
    private final InstrumentationApplicationGuideV2Adapter applicationAdapter;
    private final InstrumentationSourceGuideV2Registry sourceTemplates;

    public InstrumentationGuideV2Renderer(
            InstrumentationCatalogV2Service catalogService,
            InstrumentationIntakeProfileV2Service profileService,
            InstrumentationApplicationGuideV2Adapter applicationAdapter) {
        this(catalogService, profileService, applicationAdapter, InstrumentationSourceGuideV2Registry.official());
    }

    @Autowired
    public InstrumentationGuideV2Renderer(
            InstrumentationCatalogV2Service catalogService,
            InstrumentationIntakeProfileV2Service profileService,
            InstrumentationApplicationGuideV2Adapter applicationAdapter,
            InstrumentationSourceGuideV2Registry sourceTemplates) {
        this.catalogService = catalogService;
        this.profileService = profileService;
        this.applicationAdapter = applicationAdapter;
        this.sourceTemplates = sourceTemplates;
    }

    public RenderResponse render(RenderRequest request) {
        requireRequest(request);
        RecipeOption recipe = catalogService.requireRecipe(request.sourceKind(), request.recipeId());
        requireRuntimeSelection(request, recipe);
        ServiceIdentity service = requireService(request.service());
        IntakeProfile profile = profileService.requireAvailable(request.intakeProfileId());
        GuideSetupValidator.validateIntake(recipe.id(), profile);
        Setup setup = request.setup();
        Target target = target(profile, setup == null ? null : setup.transport());
        GuideSetupValidator.validate(recipe, setup, request.environment(), service.name());
        List<GuideBlock> blocks = new ArrayList<>();
        if (target.security() == TransportSecurity.PLAINTEXT
                && profile.authentication() == Authentication.BEARER_TOKEN) {
            blocks.add(plaintextAuthorizationWarning());
        }
        blocks.addAll(blocks(recipe, profile, target, service, setup, request.environment() == Environment.VM));
        boolean merge = setup != null && setup.launch() != null && "merge".equals(setup.launch().mode());
        if (merge) {
            persistentSender(blocks, mergeDirectory(service, recipe.id(), profile.id()), setup.hybrid() != null);
        }
        if (recipe.id().equals("hertzbeat_hybrid_collector") || !merge && recipe.id().equals("opentelemetry_collector")) {
            int beforeCheck = blocks.size() - 1;
            blocks.addAll(beforeCheck, localProbes(service));
        }
        return new RenderResponse(
                2,
                request.sourceKind(),
                recipe.id(),
                profile,
                service,
                recipe.signalsFor(request.environment(), request.platform()),
                recipe.components(),
                profile.authentication() == Authentication.BEARER_TOKEN
                        ? Map.of(TOKEN_NAME, SecretPlaceholder.authorizationToken())
                        : Map.of(),
                blocks);
    }

    private String mergeDirectory(ServiceIdentity service, String recipeId, String profileId) {
        // Keep empty fields in order. NUL cannot occur in a validated identity or profile ID.
        String scope = String.join("\0", Objects.toString(service.namespace(), ""), Objects.toString(service.environment(), ""),
                Objects.toString(service.serviceInstanceId(), ""), Objects.toString(service.endpoint(), ""), profileId);
        return service.name().replace('/', '@') + "/" + recipeId + "/" + DigestUtils.sha256Hex(scope).substring(0, 16);
    }

    private void persistentSender(List<GuideBlock> blocks, String directory, boolean hybrid) {
        for (int index = 0; index < blocks.size(); index++) {
            var environment = blocks.get(index);
            if (!"configure_environment".equals(environment.id())) {
                continue;
            }
            if (!environment.content().startsWith("export ")) {
                blocks.remove(index);
                return;
            }
            blocks.add(index, LaunchGuide.userFile(directory, false));
            // Do not inherit a previous credential when a file is missing, empty or only partially loaded.
            String variable = hybrid ? "HERTZBEAT_OTLP_TOKEN" : "HERTZBEAT_TOKEN";
            String load = """
                    unset %1$s
                    if ! . "$HOME/.config/hertzbeat/%2$s/otel.env" || [[ -z "${%1$s:-}" ]]; then
                      unset %1$s
                      echo 'FAIL: check otel.env for %1$s' >&2
                      case $- in *i*) return 1 2>/dev/null ;; *) exit 1 ;; esac
                    fi""".formatted(variable, directory);
            blocks.add(index + 2, LaunchGuide.code("configure_load", "bash", load, environment.executionLocationKey()));
            return;
        }
    }

    private List<GuideBlock> blocks(
            RecipeOption recipe,
            IntakeProfile profile,
            Target target,
            ServiceIdentity service,
            Setup setup,
            boolean host) {
        var context = new GuideContext(target.endpoint(), target.protocol(), service, profile.authentication(),
                profile.collectorId(), setup, host);
        return switch (recipe.kind()) {
            case APPLICATION -> applicationAdapter.blocks(recipe, context);
            case QUICK_START -> quickStartBlocks(
                    target, service, recipe, profile.collectorId(), profile.authentication());
            case EXISTING_OPENTELEMETRY -> sourceTemplates.render(recipe.id(), context);
        };
    }

    private List<GuideBlock> quickStartBlocks(
            Target target,
            ServiceIdentity service,
            RecipeOption recipe,
            String collectorId,
            Authentication authentication) {
        List<GuideBlock> blocks = new ArrayList<>();
        blocks.add(installTelemetrygen(recipe.components().getFirst().sourceUrl(), "instrumentation.location.application_host"));
        for (String signal : List.of("metrics", "logs", "traces")) {
            blocks.add(copyable(
                    "send_" + signal,
                    BlockType.COMMAND,
                    "instrumentation.v2.block.send_" + signal,
                    "instrumentation.location.application_host",
                    "bash",
                    telemetrygenCommand(signal, target, service, collectorId, authentication),
                    null,
                    authentication == Authentication.BEARER_TOKEN ? List.of(TOKEN_NAME) : List.of()));
        }
        blocks.add(check("validate_signals", "instrumentation.v2.check.detect_scoped_signals"));
        blocks.add(note(
                "no_persistence",
                "instrumentation.v2.block.no_persistence",
                "instrumentation.v2.note.telemetrygen_no_persistence",
                "instrumentation.location.application_host"));
        blocks.add(copyable(
                "cleanup_telemetrygen",
                BlockType.COMMAND,
                "instrumentation.v2.block.cleanup_telemetrygen",
                "instrumentation.location.application_host",
                "bash",
                "rm -rf -- .hertzbeat-telemetrygen",
                null,
                List.of()));
        return List.copyOf(blocks);
    }

    private GuideBlock installTelemetrygen(String sourceUrl, String location) {
        return copyable(
                "install_telemetrygen",
                BlockType.DOWNLOAD,
                "instrumentation.v2.block.install_telemetrygen",
                location,
                "bash",
                "GOBIN=\"$PWD/.hertzbeat-telemetrygen\" go install "
                        + "github.com/open-telemetry/opentelemetry-collector-contrib/cmd/telemetrygen@v0.167.0",
                sourceUrl,
                List.of());
    }

    private List<GuideBlock> localProbes(ServiceIdentity service) {
        var blocks = new ArrayList<GuideBlock>();
        blocks.add(installTelemetrygen(
                "https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/v0.167.0/cmd/telemetrygen",
                "instrumentation.location.local_sender"));
        for (String wire : List.of("http", "grpc")) {
            var target = "http".equals(wire)
                    ? new Target("http://127.0.0.1:4318", "http/protobuf", TransportSecurity.PLAINTEXT)
                    : new Target("http://127.0.0.1:4317", "grpc", TransportSecurity.PLAINTEXT);
            List<String> commands = new ArrayList<>();
            for (String signal : List.of("metrics", "logs", "traces")) {
                commands.add(telemetrygenCommand(signal, target, service, null, Authentication.NONE));
            }
            blocks.add(copyable("probe_" + wire, BlockType.COMMAND, "instrumentation.v2.block.probe_" + wire,
                    "instrumentation.location.local_sender", "bash", String.join(" &&\n", commands), null, List.of()));
        }
        return List.copyOf(blocks);
    }

    private String telemetrygenCommand(
            String signal,
            Target target,
            ServiceIdentity service,
            String collectorId,
            Authentication authentication) {
        String countFlag = switch (signal) {
            case "metrics" -> "--metrics 1 --otlp-metric-name gen";
            case "logs" -> "--logs 1";
            case "traces" -> "--traces 1";
            default -> throw new IllegalArgumentException("Unsupported telemetrygen signal");
        };
        String transport = "http/protobuf".equals(target.protocol())
                ? " --otlp-http --otlp-http-url-path " + shellQuote(target.signalPath(signal))
                : "";
        String security = target.security() == TransportSecurity.PLAINTEXT ? " --otlp-insecure" : "";
        String collectorAttribute = collectorId == null
                ? ""
                : telemetrygenAttribute("hertzbeat.collector.id", collectorId);
        String routeAttribute = service.endpoint() == null
                ? ""
                : " --telemetry-attributes " + shellQuote("http.route=\"" + service.endpoint() + "\"");
        String authenticationFlag = authentication == Authentication.BEARER_TOKEN
                ? " --otlp-header 'Authorization=\"Bearer " + TOKEN_MARKER + "\"'"
                : "";
        String command = "./.hertzbeat-telemetrygen/telemetrygen " + signal
                + transport
                + security
                + " --otlp-endpoint " + shellQuote(target.authority())
                + authenticationFlag
                + " --service " + shellQuote(service.name())
                + telemetrygenAttribute("service.namespace", service.namespace())
                + telemetrygenAttribute("deployment.environment.name", service.environment())
                + telemetrygenAttribute("service.instance.id", service.serviceInstanceId())
                + routeAttribute
                + collectorAttribute + " "
                + countFlag;
        // The pinned tracing SDK reports exporter errors on stderr but can still exit zero.
        // Keep the diagnostic (which may contain credentials) inside the subshell.
        String check = "traces".equals(signal)
                ? "( output=$(" + command + " 2>&1) && [[ \"$output\" != *' traces export: '* ]] )"
                : command + " >/dev/null 2>&1";
        return "if " + check + "; then "
                + "printf '%s\\n' 'telemetrygen: success'; else "
                + "printf '%s\\n' 'telemetrygen: failed' >&2; false; fi";
    }

    private String telemetrygenAttribute(String key, String value) {
        return value == null ? "" : " --otlp-attributes " + shellQuote(key + "=\"" + value + "\"");
    }

    private GuideBlock copyable(
            String id,
            BlockType type,
            String titleKey,
            String locationKey,
            String language,
            String content,
            String href,
            List<String> placeholders) {
        return new GuideBlock(
                id, type, titleKey, null, locationKey, language, content, href, placeholders);
    }

    private GuideBlock note(String id, String titleKey, String bodyKey, String locationKey) {
        return new GuideBlock(
                id, BlockType.NOTE, titleKey, bodyKey, locationKey, null, null, null, List.of());
    }

    private GuideBlock check(String id, String bodyKey) {
        return new GuideBlock(
                id,
                BlockType.CHECK,
                "instrumentation.v2.block.validate_signals",
                bodyKey,
                "instrumentation.location.hertzbeat_ui",
                null,
                null,
                null,
                List.of());
    }

    private GuideBlock plaintextAuthorizationWarning() {
        return new GuideBlock(
                "plaintext_transport_warning",
                BlockType.WARNING,
                "instrumentation.v2.block.plaintext_transport_warning",
                "instrumentation.v2.warning.plaintext_authorization",
                "instrumentation.location.application_host",
                null,
                null,
                null,
                List.of());
    }

    private void requireRuntimeSelection(RenderRequest request, RecipeOption recipe) {
        boolean applicationSelected = request.language() != null || request.framework() != null || request.method() != null;
        if (!recipe.supportsRuntime(request.environment(), request.platform())
                || applicationSelected && (recipe.language() != request.language()
                || recipe.framework() != request.framework() || recipe.method() != request.method())) {
            throw new InstrumentationV2RequestException(ErrorCode.SELECTION_INVALID);
        }
    }

    private void requireRequest(RenderRequest request) {
        if (request == null || request.schemaVersion() != 2) {
            throw new InstrumentationV2RequestException(ErrorCode.SCHEMA_UNSUPPORTED);
        }
        if (request.sourceKind() == null) {
            throw new InstrumentationV2RequestException(ErrorCode.SELECTION_INVALID);
        }
    }

    private ServiceIdentity requireService(ServiceIdentity service) {
        if (service == null || !safeResource(service.name()) || (service.namespace() != null && !safeResource(service.namespace()))
                || (service.environment() != null && !safeResource(service.environment()))) {
            throw new InstrumentationV2RequestException(ErrorCode.CONTEXT_INVALID);
        }
        return service;
    }

    private boolean safeResource(String value) {
        return value != null && RESOURCE_VALUE.matcher(value).matches();
    }

    private String shellQuote(String value) {
        return "'" + value.replace("'", "'\"'\"'") + "'";
    }

    private Target target(IntakeProfile profile, OtlpTransport transport) {
        if (transport != null && !profile.endpoints().containsKey(transport)) {
            throw new InstrumentationV2RequestException(ErrorCode.INTAKE_PROFILE_UNAVAILABLE);
        }
        if (transport != OtlpTransport.GRPC && profile.endpoints().containsKey(OtlpTransport.HTTP_PROTOBUF)) {
            var endpoint = profile.endpoints().get(OtlpTransport.HTTP_PROTOBUF);
            return new Target(endpoint.url(), "http/protobuf", endpoint.security());
        }
        var endpoint = profile.endpoints().get(OtlpTransport.GRPC);
        String scheme = endpoint.security() == TransportSecurity.TLS ? "https://" : "http://";
        return new Target(scheme + endpoint.grpcAuthority(), "grpc", endpoint.security());
    }

    private record Target(String endpoint, String protocol, TransportSecurity security) {

        String authority() {
            URI uri = URI.create(endpoint);
            return uri.getRawAuthority();
        }

        String signalPath(String signal) {
            String path = URI.create(endpoint).getRawPath();
            String normalized = path == null || path.isBlank() || "/".equals(path)
                    ? ""
                    : path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
            return normalized + "/v1/" + signal;
        }
    }
}
