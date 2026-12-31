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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.guide.InstrumentationGuideAdapterRegistry;
import org.apache.hertzbeat.observability.instrumentation.service.InstrumentationCatalogService;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Launch;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Availability;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Gateway;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeEndpoint;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.OtlpTransport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SystemdLaunchGuideTest {

    private static final ServiceIdentity ORDERS = new ServiceIdentity("orders", "shop", "prod");
    private static final OtlpTransport HTTP = OtlpTransport.HTTP_PROTOBUF;
    private static final IntakeProfile DIRECT = new IntakeProfile("server-direct", IntakeKind.SERVER,
            Availability.AVAILABLE, Gateway.SERVER, List.of(HTTP),
            Map.of(HTTP, IntakeEndpoint.fromUrl("http://127.0.0.1:19480/api/otlp")), Authentication.BEARER_TOKEN, "Authorization", null, null);
    private static final IntakeProfile ANONYMOUS = new IntakeProfile("external-none", IntakeKind.EXTERNAL_OTEL_COLLECTOR,
            Availability.AVAILABLE, Gateway.EXTERNAL, List.of(HTTP),
            Map.of(HTTP, IntakeEndpoint.fromUrl("http://127.0.0.1:4318")), Authentication.NONE, null, null, null);
    private static final InstrumentationGuideV2Renderer RENDERER = new InstrumentationGuideV2Renderer(
            new InstrumentationCatalogV2Service(new InstrumentationCatalogService()),
            new InstrumentationIntakeProfileV2Service(() -> List.of(DIRECT, ANONYMOUS)),
            new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));

    @Test
    void systemdClearsSignalOverridesAndRemovesSharedHeadersOnlyForAnonymousLaunches() {
        var direct = guide("swift_sdk", "systemd", ORDERS, DIRECT);
        var anonymous = guide("swift_sdk", "systemd", ORDERS, ANONYMOUS);
        String launcher = "[Service]\nEnvironmentFile=/etc/hertzbeat/orders.service/otel.env";
        for (String signal : List.of("TRACES", "METRICS", "LOGS")) {
            String key = "OTEL_EXPORTER_OTLP_" + signal + "_";
            launcher += "\nUnsetEnvironment=" + key + "ENDPOINT " + key + "PROTOCOL " + key + "HEADERS";
        }
        assertEquals(launcher, direct.get("configure_launcher"));
        assertTrue(direct.get("configure_exporter").contains("OTEL_EXPORTER_OTLP_HEADERS="));
        assertEquals(launcher + "\nUnsetEnvironment=OTEL_EXPORTER_OTLP_HEADERS", anonymous.get("configure_launcher"));
        assertFalse(anonymous.get("configure_exporter").contains("OTEL_EXPORTER_OTLP_HEADERS"));
        assertFalse(anonymous.get("configure_exporter").contains("unset "));
        assertEquals(direct.get("send_launch"), anonymous.get("send_launch"));
        assertEquals(anonymous.get("configure_launcher"), guide("ruby_sdk", "systemd", ORDERS, ANONYMOUS).get("configure_launcher"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"fpm", "apache"})
    void refusesAnotherPhpSiteOnTheSameUnitBeforeEditingOrRestarting(String mode) {
        for (String recipe : List.of("php_php_generic_zero_code", "php_laravel_zero_code")) {
            var first = guide(recipe, mode, ORDERS);
            for (var other : List.of(new ServiceIdentity("billing", "shop", "prod"),
                    new ServiceIdentity("orders", "shop", "prod", "instance-2", null),
                    new ServiceIdentity("orders", "shop", "prod", null, "/orders"),
                    new ServiceIdentity("orders", "shop", "test"), new ServiceIdentity("orders", null, null))) {
                var second = guide(recipe, mode, other);
                for (String id : List.of("configure_service_file", "configure_dropin", "send_launch")) {
                    assertNotEquals(first.get(id), second.get(id), id);
                    assertFalse(first.get(id).contains("${HERTZBEAT_TOKEN}"));
                }
            }
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"fpm", "apache"})
    void onlyTheFirstSetupPromptsAndEveryStepExplainsConflicts(String mode) {
        var blocks = guide("php_laravel_zero_code", mode, ORDERS);
        for (String id : List.of("configure_service_file", "configure_dropin", "send_launch")) {
            String command = blocks.get(id);
            assertEquals(id.equals("configure_service_file") ? 1 : 0,
                    command.lines().filter(line -> line.contains("read -r -p")).count());
            assertTrue(command.contains("Conflict. Check the site and unit."), id);
            assertTrue(command.lines().allMatch(line -> line.length() <= 80), id);
        }
        var setup = blocks.get("configure_service_file");
        assertTrue(setup.indexOf("if [ ! -e") < setup.indexOf("read -r -p"));
        assertTrue(setup.contains("Type $unit"));
        var web = blocks.get(mode.equals("fpm") ? "configure_pool" : "configure_vhost");
        assertTrue(web.lines().allMatch(line -> line.length() <= 80));
    }

    @ParameterizedTest
    @EnabledOnOs(OS.LINUX)
    @ValueSource(strings = {"fpm", "apache"})
    void doesNotClaimAnUnknownDirectoryDropInOrAlias(String mode, @TempDir Path root) throws Exception {
        var project = Files.createDirectory(root.resolve("project"));
        var prepare = guide("php_php_generic_zero_code", mode, ORDERS).get("configure_service_file");
        var profile = root.resolve("etc/hertzbeat/orders.service");
        var drop = root.resolve("etc/systemd/system/orders.service.d/90-hertzbeat.conf");
        assertFalse(simulate(project, prepare, "orders.service", "first"));
        Files.createFile(project.resolve("composer.json"));
        assertFalse(simulate(project, prepare.replace("unit=orders.service", "unit=alias.service"), "alias.service", "first"));
        Files.createDirectories(drop.getParent());
        Files.writeString(drop, "original");
        assertFalse(simulate(project, prepare, "orders.service", "first"));
        assertEquals("original", Files.readString(drop));
        assertFalse(Files.exists(profile));
        Files.delete(drop);
        Files.createDirectories(profile);
        var env = Files.writeString(profile.resolve("otel.env"), "original");
        assertFalse(simulate(project, prepare, "orders.service", "first"));
        assertEquals("original", Files.readString(env));
    }

    @ParameterizedTest
    @EnabledOnOs(OS.LINUX)
    @ValueSource(strings = {"fpm", "apache"})
    void onlyTheOriginalProjectCanRotateItsCredentials(String mode, @TempDir Path root) throws Exception {
        var orders = Files.createDirectory(root.resolve("orders"));
        var other = Files.createDirectory(root.resolve("other"));
        Files.createFile(orders.resolve("composer.json"));
        Files.createFile(other.resolve("composer.json"));
        var first = guide("php_php_generic_zero_code", mode, ORDERS);
        var second = guide("php_php_generic_zero_code", mode, new ServiceIdentity("billing", "shop", "prod"));
        Path env = root.resolve("etc/hertzbeat/orders.service/otel.env");
        String prepare = first.get("configure_service_file");
        assertFalse(simulate(orders, prepare, "no", "first"));
        assertFalse(Files.exists(env));
        assertTrue(simulate(orders, prepare, "orders.service", "first"));
        for (String id : List.of("configure_service_file", "configure_dropin", "send_launch")) {
            assertFalse(simulate(orders, second.get(id), "orders.service", "other"), id);
            assertFalse(simulate(other, first.get(id), "orders.service", "other"), id);
        }
        assertEquals("first", Files.readString(env));
        assertFalse(Files.exists(root.resolve("restarted")));
        assertTrue(simulate(orders, prepare, "", "rotated"));
        assertEquals("rotated", Files.readString(env));
        assertTrue(simulate(orders, first.get("configure_dropin"), "", "drop-in"));
        assertTrue(simulate(orders, first.get("send_launch"), "", ""));
        assertTrue(Files.exists(root.resolve("restarted")));
    }

    // Exercise the copied guard with an isolated fake /etc and no access to sudo or the service manager.
    private static boolean simulate(Path project, String command, String answer, String revision) throws IOException, InterruptedException {
        String stubs = """
                sudo() {
                  case "$1" in
                    mkdir|install|touch|chmod|test|systemctl) "$@" ;;
                    *) exit 90 ;;
                  esac
                }
                sudoedit() { printf '%s' "$revision" > "$1"; }
                systemctl() {
                  case "$1" in
                    show) echo orders.service ;;
                    restart) touch ../restarted ;;
                    daemon-reload|is-active) return 0 ;;
                    *) exit 91 ;;
                  esac
                }
                """;
        var process = new ProcessBuilder("/bin/bash", "--noprofile", "--norc", "-c",
                stubs + command.replace("/etc/", "../etc/") + " <<< \"$answer\"").directory(project.toFile());
        process.environment().clear();
        process.environment().put("PATH", "/usr/bin:/bin");
        process.environment().put("revision", revision);
        process.environment().put("answer", answer);
        var child = process.start();
        if (!child.waitFor(10, TimeUnit.SECONDS)) {
            child.destroyForcibly();
            throw new IOException("Timeout running isolated site guard");
        }
        return child.exitValue() == 0;
    }

    @ParameterizedTest
    @ValueSource(strings = {"script", "npm", "pm2"})
    void savesTheProjectPreloadBeforeRunningAnExistingLauncherFromAnotherDirectory(String mode) {
        for (String recipe : List.of("nodejs_nodejs_zero_code", "nodejs_express_zero_code")) {
            var blocks = guide(recipe, mode, ORDERS);
            var prepare = blocks.get("configure_private_file");
            assertTrue(prepare.contains("test -f package.json"));
            assertTrue(prepare.contains("require.resolve('@opentelemetry/auto-instrumentations-node/register')"));
            assertTrue(prepare.contains("printf '%s\\n' \"$preload\" > \"$dir/node.preload\""));
            assertTrue(prepare.contains("chmod 600 \"$dir/node.preload\""));
            String code = blocks.get(switch (mode) {
                case "npm" -> "configure_wrapper";
                case "pm2" -> "configure_ecosystem";
                default -> "configure_launcher";
            });
            assertTrue(code.contains("/node.preload"));
            assertFalse(code.contains("require.resolve("));
            assertFalse(code.contains("--require @opentelemetry/"));
            assertTrue(code.contains("NODE_OPTIONS"));
            assertFalse(code.contains("cd "));
            if (mode.equals("pm2")) {
                assertTrue(code.contains("['TRACES', 'METRICS', 'LOGS'].flatMap("));
                assertTrue(code.contains("['ENDPOINT', 'PROTOCOL', 'HEADERS'].map("));
                assertTrue(code.contains("[`OTEL_EXPORTER_OTLP_${signal}_${key}`, '']"));
            }
            if (mode.equals("script")) {
                assertTrue(code.contains("IFS= read -r hb_preload < \"$otel_dir/node.preload\" || exit 1"));
                assertTrue(code.contains("export NODE_OPTIONS=\"${NODE_OPTIONS:-} --require $hb_preload\""));
                assertEquals("./bin/run-orders.sh", blocks.get("send_launch"));
            }
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"nodejs_nodejs_zero_code", "nodejs_express_zero_code"})
    void resolvesInstalledPreloadBeforeEditingWithoutChangingTheServiceWorkingDirectory(String recipe) {
        var blocks = guide(recipe, "systemd", ORDERS);
        var setup = blocks.get("configure_service_file");
        assertTrue(setup.contains("require.resolve('@opentelemetry/auto-instrumentations-node/register')"));
        assertFalse(blocks.get("configure_exporter").contains("NODE_OPTIONS=--require @"));
        assertFalse(blocks.get("configure_launcher").contains("WorkingDirectory="));
        assertFalse(blocks.get("configure_launcher").contains("ExecStart="));
        assertEquals("sudo systemctl daemon-reload && sudo systemctl restart orders.service && systemctl is-active orders.service",
                blocks.get("send_launch"));
    }

    private static Map<String, String> guide(String id, String mode, ServiceIdentity service) {
        return guide(id, mode, service, DIRECT);
    }

    private static Map<String, String> guide(String id, String mode, ServiceIdentity service, IntakeProfile profile) {
        String target = switch (mode) {
            case "pm2" -> "orders";
            case "script" -> "bin/run-orders.sh";
            case "npm" -> "serve:orders";
            default -> "orders.service";
        };
        var launch = new Launch(mode, target, null, null);
        var request = new RenderRequest(2, SourceKind.APPLICATION, id, null, null, null,
                Environment.VM, Platform.LINUX_ARM64, profile.id(), service, new Setup(HTTP, null, null, launch, null));
        return RENDERER.render(request).blocks().stream().filter(block -> block.content() != null)
                .collect(Collectors.toMap(GuideBlock::id, GuideBlock::content));
    }
}
