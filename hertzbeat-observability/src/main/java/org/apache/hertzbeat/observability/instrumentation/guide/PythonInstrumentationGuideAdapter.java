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
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.springframework.stereotype.Component;

/** Official OpenTelemetry Python distro guidance. */
@Component
public class PythonInstrumentationGuideAdapter implements InstrumentationGuideAdapter {

    @Override
    public Language language() {
        return Language.PYTHON;
    }

    @Override
    public List<GuideBlock> render(RecipeOption recipe, GuideContext context, GuideBlock exporter) {
        var component = recipe.components().getFirst();
        String packages = "opentelemetry-distro==" + component.version()
                + " opentelemetry-exporter-otlp==" + component.dependencyVersion("opentelemetry-exporter-otlp")
                + " opentelemetry-instrumentation-logging==" + component.dependencyVersion("opentelemetry-instrumentation-logging");
        String entrypoint = context.entrypoint(recipe.framework() == Framework.DJANGO ? "manage.py" : "app.py");
        boolean manage = recipe.framework() == Framework.DJANGO
                && ("manage.py".equals(entrypoint) || entrypoint.endsWith("/manage.py"));
        // opentelemetry-instrument adds the working directory to the import path before Django starts.
        String project = manage && entrypoint.contains("/") ? entrypoint.substring(0, entrypoint.lastIndexOf('/')) : null;
        String start = (context.host() && project != null ? "cd " + project + " && " : "")
                + "opentelemetry-instrument --logs_exporter otlp python "
                + (manage ? "manage.py runserver --noreload" : entrypoint);
        return List.of(
                INSTALL.command("install_command",
                        "python -m pip install " + packages + "\nopentelemetry-bootstrap -a install"),
                exporter,
                START.command("start_command", start),
                START.startup(context.settingsDirectory(exporter), ""),
                CONTAINER.code("container_config", "dockerfile",
                        "RUN python -m pip install " + packages + " && opentelemetry-bootstrap -a install"
                                + (project == null ? "" : "\nWORKDIR " + project)),
                DISABLE.note(recipe, "disable_command"));
    }
}
