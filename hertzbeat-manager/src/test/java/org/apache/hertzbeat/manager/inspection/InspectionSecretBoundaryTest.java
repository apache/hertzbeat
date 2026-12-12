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

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

class InspectionSecretBoundaryTest {
    @Test
    void referencesStayInTypedLoginFieldsAndNeverBecomePromptsOrPlainCredentials() {
        String reference = "cred:00000000-0000-4000-8000-000000000001@1";
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> InspectionSecretBoundary.validatePublic(JsonParser.parseString("{\"credentialRef\":\"" + reference + "\"}")));
        assertDoesNotThrow(() -> InspectionSecretBoundary.validate(JsonParser.parseString("{\"credentialRef\":\"" + reference + "\",\"passwordLabel\":\"Password\"}")));
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> InspectionSecretBoundary.validate(JsonParser.parseString("{\"prompt\":\"Use " + reference + "\"}")));
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> InspectionSecretBoundary.validate(JsonParser.parseString("{\"login\":{\"password\":\"synthetic\"}}")));
    }
}
