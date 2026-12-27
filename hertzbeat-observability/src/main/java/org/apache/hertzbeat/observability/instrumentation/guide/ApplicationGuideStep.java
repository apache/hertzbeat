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

import java.util.List;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;

/** Location and translated labels shared by the official application guides. */
enum ApplicationGuideStep {
    INSTALL("install", "application_host"),
    START("start", "application_process"),
    CONTAINER("container", "container_definition"),
    DISABLE("disable", "application_process");

    private final String step;
    private final String locationKey;

    ApplicationGuideStep(String step, String location) {
        this.step = step;
        this.locationKey = "instrumentation.location." + location;
    }

    GuideBlock command(String id, String command) {
        return block(id, BlockType.COMMAND, null, "bash", command);
    }

    GuideBlock code(String id, String language, String code) {
        return block(id, BlockType.CODE, null, language, code);
    }

    GuideBlock startup(String directory, String options) {
        String setup = "otel_dir=\"$HOME/.config/hertzbeat/" + directory + "\"\n. \"$otel_dir/otel.env\"";
        return code("script_persistent", "bash", options.isEmpty() ? setup : setup + "\n" + options);
    }

    GuideBlock note(RecipeOption recipe, String id) {
        String bodyKey = "instrumentation.v2.guide." + recipe.id() + "." + step + "_" + id;
        return block(id, BlockType.NOTE, bodyKey, null, null);
    }

    private GuideBlock block(String id, BlockType type, String bodyKey, String language, String content) {
        return new GuideBlock(step + "_" + id, type, "instrumentation.step." + step, bodyKey,
                locationKey, language, content, null, List.of());
    }
}
