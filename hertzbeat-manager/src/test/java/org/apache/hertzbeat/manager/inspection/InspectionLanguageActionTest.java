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

package org.apache.hertzbeat.manager.inspection;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

class InspectionLanguageActionTest {
    @Test
    void exposesRuntimeLanguageGenerationWithoutFlowProposalOperations() {
        var methods = Arrays.stream(InspectionLanguageAction.class.getDeclaredMethods())
                .map(java.lang.reflect.Method::getName).collect(Collectors.toSet());
        assertEquals(Set.of("generate"), methods);
    }

    @Test
    void ordinaryLanguageActionsRetainTheirExecutionContract() throws Exception {
        InspectionLanguageAction action = (profile, prompt, cancelled) -> profile + ":" + prompt + ":" + cancelled.getAsBoolean();
        assertEquals("language@1:Runtime assertion:false", action.generate("language@1", "Runtime assertion", () -> false));
    }
}
