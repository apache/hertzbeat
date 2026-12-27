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
import java.time.Duration;
import java.util.Set;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeConfig;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.HybridSetup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.OtlpTransport;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException.ErrorCode;

/** Validates non-secret operator input before inserting values into Bash and Collector YAML. */
final class GuideSetupValidator {

    private static final Set<String> HYBRID = Set.of("hertzbeat_hybrid_collector", "hertzbeat_host_metrics",
            "hertzbeat_prometheus", "hertzbeat_file_logs", "nginx");
    private static final Pattern ENTRY = Pattern.compile("(?:[A-Za-z0-9_][A-Za-z0-9._-]*/)*[A-Za-z0-9_][A-Za-z0-9._-]*");
    private static final Pattern PYTHON_MODULE = Pattern.compile("[A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*");
    private static final Pattern LOG = Pattern.compile("/var/log/(?:[A-Za-z0-9_][A-Za-z0-9._-]*/)+(?:[A-Za-z0-9_][A-Za-z0-9._-]*|\\*)\\.log");
    private static final Pattern LABEL = Pattern.compile("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?");
    private static final Pattern URL = Pattern.compile("https?://[a-zA-Z0-9.\\[\\]:-]+(?:/[A-Za-z0-9._~/-]*)?");

    private GuideSetupValidator() {
    }

    static void validateIntake(String id, IntakeProfile profile) {
        // The managed runtime requires a token at startup and attaches it to every HTTP export, even on reload.
        if (HYBRID.contains(id) && (profile.authentication() != Authentication.BEARER_TOKEN
                || !profile.endpoints().containsKey(OtlpTransport.HTTP_PROTOBUF))) {
            throw new InstrumentationV2RequestException(ErrorCode.INTAKE_PROFILE_UNAVAILABLE);
        }
    }

    static void validate(RecipeOption recipe, Setup setup, Environment environment, String serviceName) {
        String id = recipe.id();
        String settings = setup == null ? null : setup.djangoSettingsModule();
        require("python_django_zero_code".equals(id) == (settings != null));
        if (settings != null) {
            require(settings.length() <= 256 && !settings.endsWith(".py") && PYTHON_MODULE.matcher(settings).matches());
        }
        HybridSetup hybrid = setup == null ? null : setup.hybrid();
        require(HYBRID.contains(id) == (hybrid != null));
        if (hybrid != null) {
            var launch = setup.launch();
            boolean merge = launch != null && "merge".equals(launch.mode());
            if (launch != null && "sample".equals(launch.mode())) {
                require("hertzbeat_prometheus".equals(id) && "http://127.0.0.1:19512/metrics".equals(hybrid.metricsUrl()));
            }
            validateHybrid(id, hybrid, merge, serviceName);
        }
        if (setup != null && setup.launch() != null) {
            require(LaunchTarget.valid(recipe, environment, setup.launch(), setup.entrypoint()));
        }
        String path = setup == null ? null : setup.entrypoint();
        if ("go_ebpf_preview".equals(id)) {
            require(path != null && path.length() <= 256 && path.startsWith("/") && ENTRY.matcher(path.substring(1)).matches());
        } else if (path != null) {
            require(path.length() <= 256 && ENTRY.matcher(path).matches());
            require(switch (id) {
                case "java_java_jar_zero_code", "java_spring_boot_zero_code" -> path.endsWith(".jar");
                case "python_flask_zero_code", "python_django_zero_code" -> path.endsWith(".py");
                case "dotnet_aspnet_core_zero_code" -> path.endsWith(".dll");
                case "php_php_generic_zero_code", "php_laravel_zero_code" -> path.endsWith(".php");
                case "nodejs_nodejs_zero_code", "nodejs_express_zero_code" -> path.endsWith(".js") || path.endsWith(".cjs");
                default -> false;
            });
        }
    }

    private static void validateHybrid(String id, HybridSetup hybrid, boolean merge, String serviceName) {
        if (merge) {
            require(hybrid.identity() == null && hybrid.managerHost() == null
                    && hybrid.managerPort() == null && hybrid.collectorIp() == null);
        } else {
            require(ManagedOtelRuntimeConfig.isValidSourceName(hybrid.identity()));
            require(validHost(hybrid.managerHost()));
            require(hybrid.managerPort() != null && hybrid.managerPort() > 0 && hybrid.managerPort() <= 65535);
            require(hybrid.collectorIp() == null || validIpv4(hybrid.collectorIp()));
        }
        if (hybrid.requestUrl() != null) {
            require("nginx".equals(id));
            safeUrl(hybrid.requestUrl());
        }
        boolean scrape = "hertzbeat_prometheus".equals(id);
        boolean file = "hertzbeat_file_logs".equals(id);
        require((scrape || "hertzbeat_host_metrics".equals(id)) == (hybrid.intervalSeconds() != null));
        if (hybrid.intervalSeconds() != null) {
            require(hybrid.intervalSeconds() >= 10 && hybrid.intervalSeconds() <= 300);
        }
        require(scrape == (hybrid.metricsUrl() != null) && scrape == (hybrid.timeoutSeconds() != null));
        if (scrape) {
            validateScrape(hybrid, serviceName);
        }
        require(file == (hybrid.logPath() != null) && file == (hybrid.pathProfile() != null));
        if (file) {
            require(hybrid.logPath().length() <= 512 && LOG.matcher(hybrid.logPath()).matches());
            require(ManagedOtelRuntimeConfig.isValidSourceName(hybrid.pathProfile()));
        }
    }

    private static boolean validHost(String host) {
        if (host == null || host.length() > 253) {
            return false;
        }
        if (host.matches("[0-9.]+")) {
            return validIpv4(host);
        }
        for (String part : host.split("\\.", -1)) {
            if (!LABEL.matcher(part).matches()) {
                return false;
            }
        }
        return true;
    }

    private static URI safeUrl(String url) {
        require(url.length() <= 1024 && URL.matcher(url).matches());
        try {
            URI endpoint = URI.create(url);
            require(endpoint.getPort() != 0 && endpoint.getPort() <= 65535 && !endpoint.getRawAuthority().endsWith(":"));
            String host = endpoint.getHost();
            require(host != null && (host.startsWith("[") || validHost(host)));
            return endpoint;
        } catch (IllegalArgumentException exception) {
            throw new InstrumentationV2RequestException(ErrorCode.CONTEXT_INVALID);
        }
    }

    private static void validateScrape(HybridSetup hybrid, String serviceName) {
        try {
            new ManagedOtelRuntimeConfig.PrometheusTarget(serviceName, safeUrl(hybrid.metricsUrl()),
                    Duration.ofSeconds(hybrid.intervalSeconds()), Duration.ofSeconds(hybrid.timeoutSeconds()), null, null);
        } catch (IllegalArgumentException exception) {
            throw new InstrumentationV2RequestException(ErrorCode.CONTEXT_INVALID);
        }
    }

    private static boolean validIpv4(String address) {
        if (!address.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}")) {
            return false;
        }
        for (String part : address.split("\\.")) {
            if (Integer.parseInt(part) > 255 || part.length() > 1 && part.startsWith("0")) {
                return false;
            }
        }
        return true;
    }

    private static void require(boolean valid) {
        if (!valid) {
            throw new InstrumentationV2RequestException(ErrorCode.CONTEXT_INVALID);
        }
    }
}
