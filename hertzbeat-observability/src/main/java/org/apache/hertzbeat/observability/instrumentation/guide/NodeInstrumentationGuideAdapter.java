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

/** Official Node.js automatic instrumentation guidance. */
@Component
public class NodeInstrumentationGuideAdapter implements InstrumentationGuideAdapter {

    @Override
    public Language language() {
        return Language.NODEJS;
    }

    @Override
    public List<GuideBlock> render(RecipeOption recipe, GuideContext context, GuideBlock exporter) {
        var component = recipe.components().getFirst();
        String apiVersion = component.dependencyVersion("@opentelemetry/api");
        String preload = "--require @opentelemetry/auto-instrumentations-node/register";
        String start = "node " + (context.host() ? preload + " " : "") + context.entrypoint("app.js");
        return List.of(
                INSTALL.command("install_command",
                        "npm install --save @opentelemetry/api@" + apiVersion
                                + " @opentelemetry/auto-instrumentations-node@" + component.version()),
                exporter,
                START.command("start_command", start),
                START.startup(context.settingsDirectory(exporter), """
                        IFS= read -r hb_preload < "$otel_dir/node.preload" || exit 1
                        test -n "$hb_preload" || exit 1
                        export NODE_OPTIONS="${NODE_OPTIONS:-} --require $hb_preload"
                        """.stripTrailing()),
                CONTAINER.code("container_config", "dockerfile",
                        "ENV NODE_OPTIONS=\"" + preload + "\""),
                DISABLE.note(recipe, "disable_command"));
    }
}
