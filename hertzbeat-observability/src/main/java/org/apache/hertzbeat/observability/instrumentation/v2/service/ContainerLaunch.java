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

import static org.apache.hertzbeat.observability.instrumentation.v2.service.LaunchGuide.HOST;
import static org.apache.hertzbeat.observability.instrumentation.v2.service.LaunchGuide.IMAGE;
import static org.apache.hertzbeat.observability.instrumentation.v2.service.LaunchGuide.code;
import static org.apache.hertzbeat.observability.instrumentation.v2.service.LaunchGuide.command;

import java.util.List;
import java.util.stream.Collectors;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Launch;

/** Keep OTLP credentials outside the build context. A Kubernetes target already has an instrumented image. */
final class ContainerLaunch {
    private ContainerLaunch() {
    }

    static void add(List<GuideBlock> blocks, RecipeOption recipe, Launch launch, String directory,
                    List<GuideBlock> steps, GuideBlock exporter) {
        boolean deploy = "kubernetes".equals(launch.mode());
        if (!deploy && recipe.language() == Language.GO) {
            LaunchGuide.goProject(blocks, steps);
        } else if (!deploy && recipe.language() != Language.GENERIC) {
            image(blocks, recipe.language(), steps);
        }
        blocks.add(LaunchGuide.userFile(directory, false));
        blocks.add(new GuideBlock(exporter.id(), exporter.type(), exporter.titleKey(), null, HOST, "dotenv",
                exporter.content(), null, exporter.placeholders()));
        String file = "/.config/hertzbeat/" + directory + "/otel.env";
        String target = launch.target();
        if (deploy) {
            blocks.add(command("send_kubernetes", kubernetes(launch, file, exporter)));
        } else if (launch.mode().equals("compose")) {
            blocks.add(code("configure_compose", "yaml",
                    "services:\n  '" + target + "':\n    env_file:\n      - path: \"${HOME}" + file
                            + "\"\n        format: raw", IMAGE));
            // A cold dependency build can take longer than the two-minute first-data check.
            String validate = "docker compose config --quiet && ";
            boolean build = recipe.language() != Language.GENERIC;
            if (build) {
                blocks.add(command("configure_build", validate + "docker compose build " + target));
            } else {
                blocks.add(command("configure_pull", validate + "docker compose pull --policy missing " + target));
            }
            // Keep a registry pull policy from replacing the newly instrumented build.
            blocks.add(command("send_compose", "docker compose up -d --no-build --pull "
                    + (build ? "never" : "missing") + " --no-deps --force-recreate " + target));
        } else {
            if (recipe.language() != Language.GENERIC) {
                blocks.add(command("configure_build", "docker build -t " + target + " ."));
            } else {
                blocks.add(command("configure_pull", "docker image inspect " + target + " >/dev/null 2>&1 || docker pull " + target));
            }
            blocks.add(command("send_docker", "docker run --rm --env-file \"$HOME" + file + "\" " + target));
        }
    }

    private static void image(List<GuideBlock> blocks, Language language, List<GuideBlock> steps) {
        steps.stream().filter(step -> step.id().equals("install_install_and_verify_command")
                || step.id().equals("install_install_command") && language == Language.PHP)
                .forEach(blocks::add);
        String start = content(steps, "start_start_command");
        String install;
        if (language == Language.DOTNET) {
            blocks.add(code("install_dotnet_image", "bash", content(steps, "install_install_command"), HOST));
            install = "COPY install-otel.sh /tmp/install-otel.sh\nRUN bash /tmp/install-otel.sh";
        } else {
            install = (language == Language.NODEJS ? "RUN " + content(steps, "install_install_command") + "\n" : "")
                    + content(steps, "container_container_config");
        }
        // These arguments contain only adapter constants and the validated, relative entry point.
        String cmd = language == Language.DOTNET
                ? "CMD [\"bash\", \"-c\", \". \\\"$HOME/.otel-dotnet-auto/instrument.sh\\\" && exec "
                        + start.substring(start.lastIndexOf('\n') + 1) + "\"]"
                : "CMD [\"" + start.replace(" ", "\", \"") + "\"]";
        blocks.add(code("configure_image", "dockerfile", install + "\n" + cmd, IMAGE));
    }

    private static String content(List<GuideBlock> steps, String id) {
        return steps.stream().filter(step -> id.equals(step.id())).findFirst().orElseThrow().content();
    }

    private static String kubernetes(Launch launch, String file, GuideBlock exporter) {
        String name = launch.target();
        String container = launch.container();
        var keys = exporter.content().lines().map(line -> line.substring(0, line.indexOf('='))).sorted().toList();
        // Match the private file's template fingerprint. Preserve old scopes for rollback across token rotations.
        String secret = "hertzbeat-otel." + name + "." + container + "."
                + DigestUtils.sha256Hex(exporter.content()).substring(0, 16);
        String resource = "deployment/" + name;
        String k = "kubectl -n " + launch.namespace();
        // A separate field manager per container prunes only the references this guide previously applied.
        String apply = k + " apply --server-side --field-manager=hertzbeat-otel-" + container;
        String references = keys.stream().map(key -> """
                - name: %1$s
                  valueFrom:
                    secretKeyRef: {name: %2$s, key: %1$s}""".formatted(key, secret))
                .collect(Collectors.joining("\n")).indent(10).stripTrailing();
        return """
                (
                  set -eo pipefail
                  for key in %9$s; do
                    grep -q "^$key=." "$HOME%3$s" || { echo "Missing $key in otel.env" >&2; exit 1; }
                  done
                  apply_hertzbeat_env() {
                    %5$s "$@" -f - <<'DEPLOYMENT'
                apiVersion: apps/v1
                kind: Deployment
                metadata:
                  name: '%6$s'
                spec:
                  template:
                    spec:
                      containers:
                      - name: '%7$s'
                        env:
                %8$s
                DEPLOYMENT
                  }
                  generation=$(%1$s get %4$s -o jsonpath='{.metadata.generation}')
                  apply_hertzbeat_env --dry-run=server
                  %1$s create secret generic %2$s --from-env-file="$HOME%3$s" --dry-run=client -o yaml | %5$s -f -
                  apply_hertzbeat_env
                  updated=$(%1$s get %4$s -o jsonpath='{.metadata.generation}')
                  if [ "$generation" = "$updated" ]; then
                    %1$s rollout restart %4$s
                  fi
                  %1$s rollout status %4$s --timeout=180s
                )""".formatted(k, secret, file, resource, apply, name, container, references, String.join(" ", keys));
    }
}
