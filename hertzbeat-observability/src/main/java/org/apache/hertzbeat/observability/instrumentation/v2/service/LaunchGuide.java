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
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Launch;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;

/** Reuse the selected adapter's artifacts, exporter, protocol, SDK and credential marker. */
final class LaunchGuide {
    static final String HOST = "instrumentation.location.application_host";
    static final String IMAGE = "instrumentation.location.container_definition";
    static final String PROCESS = "instrumentation.location.application_process";
    private static final Set<String> UNITS = Set.of("systemd", "fpm", "apache");
    private static final String NODE_REGISTER = "@opentelemetry/auto-instrumentations-node/register";
    private static final String NODE_PRELOAD = """
            test -f package.json || { echo 'Run from the Node.js project directory.' >&2; exit 1; }
            preload=$(node -e "
              const file = require.resolve('%s');
              if (file.startsWith(process.cwd() + '/node_modules/') === false || /['\\\\r\\\\n]/.test(file)) {
                throw new Error('Expected the local Node.js instrumentation package in this project.');
              }
              console.log(JSON.stringify(file));
            ")""".formatted(NODE_REGISTER);

    private LaunchGuide() {
    }

    static boolean shell(Launch launch) {
        return launch == null || !UNITS.contains(launch.mode()) && !"pm2".equals(launch.mode());
    }

    // Signal-specific OTLP settings override the shared destination and can route new headers to an old endpoint.
    static String clearSignalOverrides(String directive) {
        var commands = new StringBuilder();
        for (String signal : List.of("TRACES", "METRICS", "LOGS")) {
            String key = "OTEL_EXPORTER_OTLP_" + signal + "_";
            commands.append(directive).append(key).append("ENDPOINT ").append(key).append("PROTOCOL ")
                    .append(key).append("HEADERS\n");
        }
        return commands.toString();
    }

    static List<GuideBlock> render(RecipeOption recipe, GuideContext context, List<GuideBlock> steps,
                                   GuideBlock exporter, GuideBlock source, GuideBlock check) {
        Launch launch = context.setup().launch();
        String directory = context.settingsDirectory(exporter);
        var blocks = new ArrayList<GuideBlock>();
        blocks.add(source);
        if (!context.host()) {
            ContainerLaunch.add(blocks, recipe, launch, directory, steps, exporter);
        } else if ("integrate".equals(launch.mode())) {
            if (recipe.language() == Language.GO) {
                goProject(blocks, steps);
            } else {
                LinuxSdkProjectGuide.add(blocks, recipe);
            }
            blocks.add(exporter);
        } else {
            if (recipe.language() != Language.GO) {
                steps.stream().filter(step -> step.id().startsWith("install_")).forEach(blocks::add);
            }
            if (UNITS.contains(launch.mode())) {
                unit(blocks, recipe.language(), context, exporter);
            } else {
                user(blocks, recipe.language(), launch, directory, steps, exporter);
            }
        }
        blocks.add(check);
        return List.copyOf(blocks);
    }

    static void goProject(List<GuideBlock> blocks, List<GuideBlock> steps) {
        steps.stream().filter(step -> Set.of("install_install_command", "start_sdk_initialization",
                "start_application_startup").contains(step.id())).forEach(blocks::add);
        blocks.add(code("go_operation", "go", "defer observeOperation()()", PROCESS));
    }

    static GuideBlock command(String id, String content) {
        return block(id, "bash", content, HOST, BlockType.COMMAND);
    }

    static GuideBlock code(String id, String language, String content, String location) {
        return block(id, language, content, location, BlockType.CODE);
    }

    private static GuideBlock block(String id, String language, String content, String location, BlockType type) {
        return new GuideBlock(id, type, "instrumentation.instructions.title." + id, null, location, language,
                content, null, List.of());
    }

    static GuideBlock withContent(GuideBlock base, String content) {
        return new GuideBlock(base.id(), base.type(), base.titleKey(), base.bodyKey(), base.executionLocationKey(),
                base.language(), content, base.href(), base.placeholders());
    }

    static GuideBlock userFile(String directory, boolean agent) {
        return userFile(directory, agent ? "install -m 600 opentelemetry-javaagent.jar \"$dir/\"" : "");
    }

    private static GuideBlock userFile(String directory, String preparation) {
        return command("configure_private_file", """
                (
                  set -eu
                  umask 077
                  dir="$HOME/.config/hertzbeat/%s"
                  mkdir -p "$dir"
                  chmod 700 "$dir"
                %s  touch "$dir/otel.env"
                  chmod 600 "$dir/otel.env"
                  "${EDITOR:-vi}" "$dir/otel.env"
                )""".formatted(directory, preparation.indent(2)));
    }

    private static void user(List<GuideBlock> blocks, Language language, Launch launch, String directory,
                             List<GuideBlock> steps, GuideBlock exporter) {
        String target = launch.target();
        if (language == Language.NODEJS) {
            blocks.add(userFile(directory, NODE_PRELOAD + """

                    printf '%s\\n' "$preload" > "$dir/node.preload"
                    chmod 600 "$dir/node.preload"
                    """));
        } else {
            blocks.add(userFile(directory, language == Language.JAVA));
        }
        blocks.add(exporter);
        String profile = "otel_dir=\"$HOME/.config/hertzbeat/" + directory + "\"\n. \"$otel_dir/otel.env\"";
        String load = steps.stream().filter(step -> step.id().equals("start_script_persistent"))
                .map(GuideBlock::content).findFirst().orElse(profile);
        String run;
        switch (launch.mode()) {
            case "script" -> {
                blocks.add(code("configure_launcher", "bash", load, PROCESS));
                run = "./" + target;
            }
            case "tomcat", "jboss" -> {
                boolean tomcat = launch.mode().equals("tomcat");
                String file = tomcat ? "/bin/setenv.sh" : "/bin/standalone.conf";
                blocks.add(command("configure_server_file", "\"${EDITOR:-vi}\" " + target + file));
                String key = tomcat ? "CATALINA_OPTS" : "JAVA_OPTS";
                String additions = profile + "\nexport " + key + "=\"${" + key + ":-} -javaagent:$otel_dir/opentelemetry-javaagent.jar\"";
                blocks.add(code("configure_launcher", "bash", additions, PROCESS));
                run = tomcat ? "CATALINA_BASE=" + target + " " + target + "/bin/catalina.sh run"
                        : target + "/bin/standalone.sh";
            }
            case "pm2" -> {
                blocks.add(code("configure_ecosystem", "javascript", """
                        ...Object.fromEntries(['TRACES', 'METRICS', 'LOGS'].flatMap(signal =>
                          ['ENDPOINT', 'PROTOCOL', 'HEADERS'].map(key => [`OTEL_EXPORTER_OTLP_${signal}_${key}`, ''])
                        )),
                        ...require('node:util').parseEnv(require('node:fs').readFileSync(
                          require('node:os').homedir() + '/.config/hertzbeat/%s/otel.env', 'utf8'
                        )),
                        NODE_OPTIONS: [
                          process.env.NODE_OPTIONS, '--require',
                          require('node:fs').readFileSync(
                            require('node:os').homedir() + '/.config/hertzbeat/%s/node.preload', 'utf8'
                          ).trim()
                        ].filter(Boolean).join(' '),""".formatted(directory, directory), PROCESS));
                run = "pm2 restart ecosystem.config.js --only " + target + " --update-env";
            }
            default -> {
                String command = switch (launch.mode()) {
                    case "npm" -> "npm run " + target;
                    case "flask" -> "opentelemetry-instrument --logs_exporter otlp flask --app " + target + " run --no-reload";
                    case "gunicorn" -> "opentelemetry-instrument --logs_exporter otlp gunicorn " + target;
                    case "artisan" -> "php artisan serve";
                    case "queue" -> "php artisan queue:work";
                    default -> throw new IllegalArgumentException("Unknown launcher");
                };
                blocks.add(code("configure_wrapper", "bash", "#!/bin/bash\nset -e\n" + load + "\nexec " + command, PROCESS));
                run = "bash ./start-otel.sh";
            }
        }
        blocks.add(command("send_launch", run));
    }

    private static void unit(List<GuideBlock> blocks, Language language, GuideContext context, GuideBlock exporter) {
        Launch launch = context.setup().launch();
        String unit = launch.target();
        String dir = "/etc/hertzbeat/" + unit;
        String env = dir + "/otel.env";
        String dropIn = "/etc/systemd/system/" + unit + ".d";
        String agent = language == Language.JAVA ? "sudo install -m 644 opentelemetry-javaagent.jar " + dir + "/\n" : "";
        String prepare = "sudo install -d -m 755 " + dir + " " + dropIn + "\n"
                + agent + "sudo touch " + env + "\nsudo chmod 600 " + env + "\nsudoedit " + env;
        String edit = "sudoedit " + dropIn + "/90-hertzbeat.conf";
        String launcher = "[Service]\nEnvironmentFile=" + env + "\n" + clearSignalOverrides("UnsetEnvironment=").stripTrailing();
        String restart = "sudo systemctl daemon-reload && sudo systemctl restart " + unit + " && systemctl is-active " + unit;
        if (context.authentication() == Authentication.NONE) {
            // An anonymous exporter must also discard headers inherited from the unit or another EnvironmentFile.
            launcher += "\nUnsetEnvironment=OTEL_EXPORTER_OTLP_HEADERS";
        }
        if (exporter.content().lines().noneMatch(line -> line.startsWith("OTEL_RESOURCE_ATTRIBUTES="))) {
            launcher += "\nUnsetEnvironment=OTEL_RESOURCE_ATTRIBUTES";
        }
        if (language == Language.NODEJS) {
            String options = dir + "/node.env";
            prepare = "(\nset -eu\n" + NODE_PRELOAD + "\n" + prepare
                    + "\nprintf \"NODE_OPTIONS='--require %s'\\n\" \"$preload\" | sudo tee " + options + " >/dev/null\n)";
            launcher += "\nEnvironmentFile=" + options;
        }
        if (language == Language.PHP) {
            // A pool or VirtualHost inherits its parent process. Bind that parent before any privileged edit.
            String scope = DigestUtils.sha256Hex(launch.mode() + "\0" + exporter.content() + "\0"
                    + Objects.toString(context.service().endpoint(), ""));
            prepare = phpSite(unit, scope, """
                    sudo install -d -m 755 "/etc/systemd/system/$unit.d"
                    sudo touch "$dir/otel.env"
                    sudo chmod 600 "$dir/otel.env"
                    sudoedit "$dir/otel.env"
                    """, true);
            edit = phpSite(unit, scope, "sudoedit \"/etc/systemd/system/$unit.d/90-hertzbeat.conf\"", false);
            restart = phpSite(unit, scope, """
                    sudo systemctl daemon-reload &&
                    sudo systemctl restart "$unit" &&
                    systemctl is-active "$unit"
                    """, false);
        }
        blocks.add(command("configure_service_file", prepare));
        String content = exporter.content() + switch (language) {
            case JAVA -> "\nJAVA_TOOL_OPTIONS=-javaagent:" + dir + "/opentelemetry-javaagent.jar";
            case PHP -> "\nOTEL_PHP_AUTOLOAD_ENABLED=true";
            default -> "";
        };
        blocks.add(withContent(exporter, content));
        blocks.add(command("configure_dropin", edit));
        blocks.add(code("configure_launcher", "ini", launcher, PROCESS));
        if (language == Language.DOTNET) {
            blocks.add(code("configure_dotnet_service", "bash", ". \"$HOME/.otel-dotnet-auto/instrument.sh\"", PROCESS));
        }
        if (launch.mode().equals("fpm") || launch.mode().equals("apache")) {
            boolean pool = launch.mode().equals("fpm");
            var keys = content.lines().map(line -> line.substring(0, line.indexOf('='))).toList();
            String pass = String.join("\n", keys.stream()
                    .map(key -> pool ? "env[" + key + "] = $" + key : "PassEnv " + key).toList());
            blocks.add(code(pool ? "configure_pool" : "configure_vhost", pool ? "ini" : "apache", pass, PROCESS));
        }
        blocks.add(command("send_launch", restart));
    }

    private static String phpSite(String unit, String scope, String action, boolean claim) {
        // Only the process that creates the unit directory can claim it. Never adopt pre-existing files.
        String firstUse = claim ? """
                if [ ! -e "$dir" ]; then
                  drop=/etc/systemd/system/$unit.d/90-hertzbeat.conf
                  sudo test ! -e "$drop" || stop 'Check the existing drop-in.'
                  read -r -p "Dedicated site only. Type $unit to confirm: " answer
                  test "$answer" = "$unit" || stop 'Use one unit per site.'
                  sudo install -d -m 755 /etc/hertzbeat
                  sudo mkdir -m 755 "$dir" || exit 1
                  sudo mkdir -m 755 "$owner"
                fi
                """ : "";
        String body = """
                set -eu
                unit=%s
                dir=/etc/hertzbeat/$unit
                stop() { echo "Stop. $1" >&2; exit 1; }
                test -f composer.json || stop 'Run in the site directory.'
                id=$(systemctl show -p Id --value "$unit")
                test "$id" = "$unit" || stop 'Use the canonical unit name.'
                scope=%s
                project=$(pwd -P | sha256sum)
                owner="$dir/site-$scope-${project%%%% *}"
                %ssudo test -d "$owner" || stop 'Conflict. Check the site and unit.'
                """.formatted(unit, scope, firstUse);
        return "(\n" + (body + action).indent(2) + ")";
    }
}
