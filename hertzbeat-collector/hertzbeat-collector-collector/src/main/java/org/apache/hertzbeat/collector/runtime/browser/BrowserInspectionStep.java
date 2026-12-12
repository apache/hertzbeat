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

package org.apache.hertzbeat.collector.runtime.browser;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/** One finite natural-language or recorded semantic browser step. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record BrowserInspectionStep(String type, String target, String value, Locator locator, String navigation,
                                    Boolean checked, Double x, Double y, Double dx, Double dy, Locator destination, String key, String sourceOrigin, String navigationOrigin) {
    public BrowserInspectionStep(String type, String target, String value, Locator locator, String navigation,
                                 Boolean checked, Double x, Double y, Double dx, Double dy, Locator destination, String key) {
        this(type, target, value, locator, navigation, checked, x, y, dx, dy, destination, key, null, null);
    }

    public BrowserInspectionStep(String type, String target, String value, Locator locator, String navigation) {
        this(type, target, value, locator, navigation, null, null, null, null, null, null, null);
    }

    public BrowserInspectionStep(String type, String target, String value) { this(type, target, value, null, null); }

    /** Public strict locator semantics; never executable selector text. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Locator(String kind, String name, String role, List<FrameLocator> frames) {
        public Locator(String kind, String name, String role) { this(kind, name, role, null); }

        public Locator { if (frames != null) frames = List.copyOf(frames); }
    }

    /** Stable same-origin frame identity; origin checks remain with the browser resolver. */
    public record FrameLocator(String kind, String name) { }

    @Override public String toString() { return "BrowserInspectionStep[type=" + type + ", value=<omitted>]"; }

    public static final int MAX_STEPS = 12;
    public static final int MAX_RECORDED_ACTIONS = MAX_STEPS - 1;

    public static BrowserInspectionStep assertion(String prompt) {
        return new BrowserInspectionStep("assert", prompt, null);
    }

    public static BrowserInspectionStep waitFor(String prompt) {
        return new BrowserInspectionStep("wait", prompt, null);
    }

    public static BrowserInspectionStep tap(String prompt) {
        return new BrowserInspectionStep("tap", prompt, null);
    }

    public static BrowserInspectionStep input(String prompt, String value) {
        return new BrowserInspectionStep("input", prompt, value);
    }
}
