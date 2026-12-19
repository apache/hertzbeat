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
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.springframework.stereotype.Component;

/** Official OpenTelemetry Java Agent guidance. */
@Component
public class JavaInstrumentationGuideAdapter implements InstrumentationGuideAdapter {

    @Override
    public Language language() {
        return Language.JAVA;
    }

    @Override
    public List<GuideBlock> render(RecipeOption recipe, GuideContext context, GuideBlock exporter) {
        var artifact = recipe.components().getFirst().artifacts().getFirst();
        String install = "curl -fL -o opentelemetry-javaagent.jar " + artifact.downloadUrl() + "\n"
                + "echo '" + artifact.digest() + "  opentelemetry-javaagent.jar' | sha256sum -c -";
        var agent = INSTALL.command("install_and_verify_command", install);
        var disable = DISABLE.note(recipe, "disable_command");
        String jar = context.entrypoint("application.jar");
        if (context.host()) {
            // Resolve the agent before a wrapper changes directory. Quote its path for the JVM option parser.
            return List.of(agent, exporter,
                    START.command("start_command", "java -javaagent:./opentelemetry-javaagent.jar -jar " + jar),
                    START.command("script_command",
                            "JAVA_TOOL_OPTIONS=\"${JAVA_TOOL_OPTIONS:-} '-javaagent:$PWD/opentelemetry-javaagent.jar'\" ./start.sh"),
                    START.startup(context.settingsDirectory(exporter),
                            "export JAVA_TOOL_OPTIONS=\"${JAVA_TOOL_OPTIONS:-} '-javaagent:$otel_dir/opentelemetry-javaagent.jar'\""),
                    disable);
        }
        return List.of(agent, exporter,
                START.command("start_command", "java -jar " + jar),
                CONTAINER.code("container_config", "dockerfile",
                        "COPY opentelemetry-javaagent.jar /opt/opentelemetry-javaagent.jar\n"
                                + "ENV JAVA_TOOL_OPTIONS=-javaagent:/opt/opentelemetry-javaagent.jar"),
                disable);
    }
}
