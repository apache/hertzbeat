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

package org.apache.hertzbeat.observability.instrumentation.guide;

import static org.apache.hertzbeat.observability.instrumentation.guide.ApplicationGuideStep.CONTAINER;
import static org.apache.hertzbeat.observability.instrumentation.guide.ApplicationGuideStep.DISABLE;
import static org.apache.hertzbeat.observability.instrumentation.guide.ApplicationGuideStep.INSTALL;
import static org.apache.hertzbeat.observability.instrumentation.guide.ApplicationGuideStep.START;

import java.util.List;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Framework;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.OfficialComponent;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.springframework.stereotype.Component;

/** Official PHP extension, SDK, exporter, and framework instrumentation guidance. */
@Component
public class PhpInstrumentationGuideAdapter implements InstrumentationGuideAdapter {

    @Override
    public Language language() {
        return Language.PHP;
    }

    @Override
    public List<GuideBlock> render(RecipeOption recipe, GuideContext context, GuideBlock exporter) {
        var component = recipe.components().getFirst();
        String frameworkPackageName = recipe.framework() == Framework.LARAVEL
                ? "open-telemetry/opentelemetry-auto-laravel"
                : "open-telemetry/opentelemetry-auto-psr18";
        boolean grpc = "grpc".equals(context.protocol());
        String guard = grpc ? grpcCheck(component.dependencyVersion("grpc")) : "";
        String transport = grpc ? " " + composerRequirement(component, "open-telemetry/transport-grpc")
                + " " + composerRequirement(component, "grpc/grpc") : "";
        String pecl = (grpc ? guard + " &&\n" : "") + "pecl install opentelemetry-" + component.version()
                + (grpc ? " &&\npecl install grpc-" + component.dependencyVersion("grpc") : "");
        String install = "composer config --no-plugins allow-plugins.tbachert/spi true\n"
                + "composer require " + composerRequirement(component, "open-telemetry/sdk") + " "
                + composerRequirement(component, "open-telemetry/exporter-otlp") + " "
                + composerRequirement(component, frameworkPackageName) + transport;
        return List.of(
                context.host() ? INSTALL.command("pecl", pecl)
                        : INSTALL.command("install_and_verify_command", download(component, "opentelemetry", component.version())
                                + (grpc ? " &&\n" + download(component, "grpc", component.dependencyVersion("grpc")) : "")),
                INSTALL.command("php_ini", "php --ini"),
                INSTALL.code("php_extension", "ini",
                        "[opentelemetry]\nextension=opentelemetry.so" + (grpc ? "\nextension=grpc.so" : "")),
                INSTALL.command("php_check", "php --ri opentelemetry" + (grpc ? " && php --ri grpc" : "")),
                INSTALL.command("install_command", install),
                exporter,
                START.command("start_command", (context.host() ? "OTEL_PHP_AUTOLOAD_ENABLED=true " : "")
                        + "php " + context.entrypoint("application.php")),
                START.startup(context.settingsDirectory(exporter), "export OTEL_PHP_AUTOLOAD_ENABLED=true"),
                CONTAINER.code("container_config", "dockerfile",
                        (grpc ? "RUN " + guard + "\n" : "") + imageExtension("opentelemetry", component.version())
                                + (grpc ? imageExtension("grpc", component.dependencyVersion("grpc")) : "")
                                + "ENV OTEL_PHP_AUTOLOAD_ENABLED=true"),
                DISABLE.command("disable_command", "OTEL_PHP_AUTOLOAD_ENABLED=false php " + context.entrypoint("application.php")));
    }

    // The pinned PECL extension uses XtOffsetOf, removed from the PHP 8.6 headers.
    private String grpcCheck(String version) {
        return "php -r 'if (PHP_VERSION_ID >= 80600) { fwrite(STDERR, \"grpc " + version
                + " requires PHP < 8.6. Select OTLP HTTP/protobuf.\\n\"); exit(1); }'";
    }

    private String download(OfficialComponent component, String name, String version) {
        String file = name + "-" + version + ".tgz";
        var archive = component.artifacts().stream().filter(artifact -> artifact.name().equals(file))
                .findFirst().orElseThrow(() -> new IllegalStateException("Missing PHP extension archive: " + file));
        return "curl -fL -o " + file + " " + archive.downloadUrl() + " &&\n"
                + "echo '" + archive.digest() + "  " + file + "' | sha256sum -c -";
    }

    // Official PHP 8.6 images ship the extension build helpers without the pecl CLI.
    private String imageExtension(String name, String version) {
        String dependencies = "grpc".equals(name) ? """
                RUN apt-get update && apt-get install -y --no-install-recommends zlib1g-dev \\
                    && rm -rf /var/lib/apt/lists/*
                """ : "";
        return dependencies + """
                COPY %1$s-%2$s.tgz /tmp/
                RUN set -eu; \\
                    docker-php-source extract; \\
                    mkdir -p /usr/src/php/ext/%1$s; \\
                    tar -xzf /tmp/%1$s-%2$s.tgz --strip-components=1 -C /usr/src/php/ext/%1$s; \\
                    docker-php-ext-install -j2 %1$s; \\
                    php --ri %1$s; \\
                    docker-php-source delete; \\
                    rm /tmp/%1$s-%2$s.tgz
                """.formatted(name, version);
    }

    private String composerRequirement(OfficialComponent component, String name) {
        return name + ":" + component.dependencyVersion(name);
    }
}
