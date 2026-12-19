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

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.springframework.core.io.ClassPathResource;

/** Optional source-only examples for an empty working directory on a Linux host. */
final class LinuxApplicationExamples {

    private LinuxApplicationExamples() {
    }

    static List<GuideBlock> blocks(RecipeOption recipe, GuideContext context, List<GuideBlock> steps) {
        return switch (recipe.id()) {
            case "java_java_jar_zero_code", "java_spring_boot_zero_code" -> java(
                    context.entrypoint("application.jar"), "java_spring_boot_zero_code".equals(recipe.id()));
            case "dotnet_aspnet_core_zero_code" -> dotnet(context.entrypoint("Application.dll"));
            case "nodejs_nodejs_zero_code", "nodejs_express_zero_code" -> node(
                    "nodejs_express_zero_code".equals(recipe.id()));
            case "php_php_generic_zero_code", "php_laravel_zero_code" -> php("php_laravel_zero_code".equals(recipe.id()));
            case "go_go_generic_sdk" -> go(steps);
            default -> List.of();
        };
    }

    private static List<GuideBlock> java(String entrypoint, boolean spring) {
        List<GuideBlock> blocks = new ArrayList<>();
        blocks.add(code("source", "java", read("Checkout.java")));
        if (spring) {
            blocks.add(code("spring", "java", read("SpringCheckout.java")));
        }
        blocks.add(command("setup", read("build-java.sh").replace("@entry@", entrypoint)));
        return List.copyOf(blocks);
    }

    private static List<GuideBlock> dotnet(String entrypoint) {
        int slash = entrypoint.lastIndexOf('/');
        String out = slash < 0 ? "out" : "out/" + entrypoint.substring(0, slash);
        String name = entrypoint.substring(slash + 1, entrypoint.length() - ".dll".length());
        return List.of(
                code("project", "xml", read("Application.csproj")),
                code("source", "csharp", read("Program.cs")),
                command("setup", "dotnet publish Application.csproj -c Release --disable-build-servers"
                        + " -p:AssemblyName=" + name + " -o " + out + " && cd out"));
    }

    private static List<GuideBlock> node(boolean express) {
        String code = read("app.js");
        return List.of(
                command("setup", express ? "npm init -y && npm install --save-exact express@5.3.0" : "npm init -y"),
                code("source", "javascript", express ? code.replace("useExpress = false", "useExpress = true") : code));
    }

    private static List<GuideBlock> php(boolean laravel) {
        String dependency = laravel ? "laravel/framework:13.48.0" : "guzzlehttp/guzzle:8.8.1";
        String setup = "composer init --no-interaction --name=sample/checkout --require=" + dependency + "\n"
                + "composer config --no-plugins allow-plugins.php-http/discovery false";
        GuideBlock source = code("source", "php", read("application.php"));
        if (laravel) {
            return List.of(command("setup", setup + "\nmkdir -p bootstrap/cache storage/framework/views storage/logs config"),
                    source);
        }
        return List.of(command("setup", setup), source, code("router", "php", read("router.php")),
                command("serve", "php -S 127.0.0.1:19520 router.php"));
    }

    private static List<GuideBlock> go(List<GuideBlock> steps) {
        String main = "package main\n\n" + content(steps, "start_sdk_initialization")
                + "\nfunc main() {\n" + content(steps, "start_application_startup").indent(4) + "    runOrder()\n}\n";
        return List.of(
                command("setup", "go mod init example.invalid/checkout && mkdir -p cmd/application"),
                code("main", "go", main), code("source", "go", read("order.go")));
    }

    private static String content(List<GuideBlock> steps, String id) {
        return steps.stream().filter(block -> id.equals(block.id())).findFirst().orElseThrow().content();
    }

    static String read(String file) {
        try {
            return new ClassPathResource("instrumentation/examples/" + file).getContentAsString(StandardCharsets.UTF_8);
        } catch (IOException exception) {
            throw new UncheckedIOException("Missing instrumentation example " + file, exception);
        }
    }

    private static GuideBlock code(String id, String language, String text) {
        return new GuideBlock("example_" + id, BlockType.CODE, "instrumentation.v2.block.example_file", null,
                "instrumentation.location.application_host", language, text, null, List.of());
    }

    private static GuideBlock command(String id, String text) {
        return new GuideBlock("example_" + id, BlockType.COMMAND, "instrumentation.v2.block.example_" + id, null,
                "instrumentation.location.application_host", "bash", text, null, List.of());
    }
}
