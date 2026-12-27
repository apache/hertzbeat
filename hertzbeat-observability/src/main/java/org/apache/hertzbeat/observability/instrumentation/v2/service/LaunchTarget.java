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

import java.util.Set;
import java.util.regex.Pattern;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Launch;

/** Validate a complete choice against its recipe before rendering any shell, YAML or service directives. */
final class LaunchTarget {
    private static final Pattern PATH = Pattern.compile("(?:[A-Za-z0-9_][A-Za-z0-9._-]*/)*[A-Za-z0-9_][A-Za-z0-9._-]*");
    private static final Pattern NAME = Pattern.compile("[A-Za-z][A-Za-z0-9._-]{0,62}");
    private static final Pattern UNIT = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._@-]{0,90}\\.service");
    private static final Pattern DNS = Pattern.compile("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?");
    private static final Pattern IMAGE = Pattern.compile(
            "(?:[a-z0-9]+(?:[.-][a-z0-9]+)*(?::[0-9]{1,5})?/)?(?:[a-z0-9]+(?:[._-]+[a-z0-9]+)*/)*"
                    + "[a-z0-9]+(?:[._-]+[a-z0-9]+)*(?::[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127})?");
    private static final Pattern WSGI = Pattern.compile("[a-zA-Z_][a-zA-Z0-9_]*(?:\\.[a-zA-Z_][a-zA-Z0-9_]*)*:[a-zA-Z_][a-zA-Z0-9_]*");
    private static final Set<String> SDK = Set.of("ruby_sdk", "rust_sdk", "swift_sdk", "cpp_sdk", "elixir_sdk", "go_go_generic_sdk");
    private static final Set<String> COLLECTORS = Set.of("opentelemetry_collector", "hertzbeat_hybrid_collector",
            "hertzbeat_host_metrics", "hertzbeat_prometheus", "hertzbeat_file_logs", "nginx",
            "logstash", "fluent_bit", "fluentd", "syslog");

    private LaunchTarget() {
    }

    static boolean valid(RecipeOption recipe, Environment environment, Launch launch, String entrypoint) {
        String mode = launch.mode();
        String target = launch.target();
        String id = recipe.id();
        if (mode == null || recipe.method() == Method.EBPF || target != null && target.length() > 256) {
            return false;
        }
        if (environment != Environment.VM && recipe.language() == null) {
            return false;
        }
        if (mode.equals("sample")) {
            if (environment != Environment.VM || target != null || launch.namespace() != null || launch.container() != null) {
                return false;
            }
            return switch (id) {
                case "java_java_jar_zero_code", "java_spring_boot_zero_code" -> "checkout.jar".equals(entrypoint);
                case "nodejs_nodejs_zero_code", "nodejs_express_zero_code" -> "checkout.js".equals(entrypoint);
                case "php_php_generic_zero_code", "php_laravel_zero_code" -> "orders.php".equals(entrypoint);
                case "dotnet_aspnet_core_zero_code" -> "Application.dll".equals(entrypoint);
                case "hertzbeat_prometheus" -> entrypoint == null;
                default -> false;
            };
        }
        if (environment != Environment.DOCKER && entrypoint != null) {
            return false;
        }
        if (environment == Environment.KUBERNETES) {
            return mode.equals("kubernetes") && dns(target) && dns(launch.namespace()) && dns(launch.container());
        }
        if (launch.namespace() != null || launch.container() != null) {
            return false;
        }
        if (environment == Environment.DOCKER) {
            return target != null && (mode.equals("docker") && IMAGE.matcher(target).matches()
                    || mode.equals("compose") && NAME.matcher(target).matches());
        }
        if (mode.equals("merge")) {
            return switch (id) {
                case "vector" -> target != null && NAME.matcher(target).matches() && !target.startsWith("hertzbeat");
                case "fluent_bit", "syslog" -> target != null && NAME.matcher(target).matches();
                default -> target == null && COLLECTORS.contains(id);
            };
        }
        if (mode.equals("integrate")) {
            if ("cpp_sdk".equals(id)) {
                return target != null && target.matches("[A-Za-z0-9_][A-Za-z0-9_.+-]{0,126}");
            }
            return target == null && SDK.contains(id);
        }
        if (id.equals("php_laravel_zero_code") && Set.of("artisan", "queue").contains(mode)) {
            return target == null;
        }
        if (target == null || recipe.language() == null) {
            return false;
        }
        return switch (mode) {
            case "script" -> PATH.matcher(target).matches();
            case "systemd" -> !id.startsWith("php_") && !id.startsWith("python_") && UNIT.matcher(target).matches();
            case "tomcat", "jboss" -> id.startsWith("java_") && target.startsWith("/") && PATH.matcher(target.substring(1)).matches();
            case "npm" -> id.startsWith("nodejs_") && target.matches("[A-Za-z][A-Za-z0-9:._-]{0,62}");
            case "pm2" -> id.startsWith("nodejs_") && NAME.matcher(target).matches() && !target.equals("all");
            case "gunicorn" -> id.startsWith("python_") && WSGI.matcher(target).matches();
            case "flask" -> id.equals("python_flask_zero_code") && WSGI.matcher(target).matches();
            case "fpm", "apache" -> id.startsWith("php_") && UNIT.matcher(target).matches();
            default -> false;
        };
    }

    private static boolean dns(String value) {
        return value != null && DNS.matcher(value).matches();
    }
}
