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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.util.HashMap;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class BedrockIamPropagationTest {
    @Test void enabledWithoutExplicitBudgetDoesNotLaunch() {
        var env = new MockEnvironment().withProperty("hertzbeat.model.bedrock-iam.enabled", "true");
        assertThrows(IllegalArgumentException.class,
                () -> new BrowserRuntimeConfiguration().browserRuntimeRunner(new BrowserRuntimeProperties(), env));
    }

    @Test void disabledInstallationStripsInheritedPolicyAndActor() {
        var runner = new BrowserRuntimeConfiguration().browserRuntimeRunner(new BrowserRuntimeProperties(), new MockEnvironment());
        var env = new HashMap<String, String>();
        env.put("HERTZBEAT_BEDROCK_IAM_POLICY", "forged");
        env.put("HERTZBEAT_MODEL_OWNER", "forged");
        env.put("HERTZBEAT_MODEL_WORKSPACE", "forged");
        runner.configureBedrockEnvironment(env);
        assertTrue(env.isEmpty());
    }

    @Test void installationPolicyOnlyComesFromExternalPropertiesNotModelCommand() {
        var properties = new MockEnvironment().withProperty("hertzbeat.model.bedrock-iam.enabled", "true")
                .withProperty("hertzbeat.model.bedrock-iam.owner", "owner")
                .withProperty("hertzbeat.model.bedrock-iam.workspace", "workspace")
                .withProperty("hertzbeat.model.bedrock-iam.region", "us-east-1")
                .withProperty("hertzbeat.model.bedrock-iam.model", "us.openai.gpt-6.1-sol")
                .withProperty("hertzbeat.model.bedrock-iam.max-output-tokens", "1024")
                .withProperty("hertzbeat.model.bedrock-iam.max-images", "1")
                .withProperty("hertzbeat.model.bedrock-iam.max-image-bytes", "4194304")
                .withProperty("hertzbeat.model.bedrock-iam.max-image-pixels", "2097152")
                .withProperty("hertzbeat.model.bedrock-iam.max-text-bytes", "65536");
        var runner = new BrowserRuntimeConfiguration().browserRuntimeRunner(new BrowserRuntimeProperties(), properties);
        var env = new HashMap<String, String>();
        runner.configureBedrockEnvironment(env);
        var policy = com.google.gson.JsonParser.parseString(env.get("HERTZBEAT_BEDROCK_IAM_POLICY")).getAsJsonObject();
        assertEquals(14, policy.size());
        assertEquals(3, policy.get("maxRequests").getAsInt());
        assertEquals("ec2-instance-role", policy.get("auth").getAsString());
        assertEquals("https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1", policy.get("baseUrl").getAsString());
        var model = new BrowserRuntimeRunner.ModelSnapshot(policy.get("baseUrl").getAsString(), "us.openai.gpt-6.1-sol",
                "gpt-5", null, "revision", "bedrock-chat-completions-sigv4", "owner", "workspace");
        var command = BrowserFlowProcess.modelCommand(model);
        assertFalse(command.has("HERTZBEAT_BEDROCK_IAM_POLICY"));
        assertEquals("owner", command.get("HERTZBEAT_MODEL_OWNER").getAsString());
        assertEquals("workspace", command.get("HERTZBEAT_MODEL_WORKSPACE").getAsString());
        assertEquals("", command.get("MIDSCENE_MODEL_API_KEY").getAsString());
    }

    @Test void missingActorIsRejectedAndLegacyConstructorRemainsCompatible() {
        assertThrows(IllegalArgumentException.class, () -> BrowserFlowProcess.modelCommand(
                new BrowserRuntimeRunner.ModelSnapshot("url", "model", "gpt-5", null, "revision", "bedrock-chat-completions-sigv4")));
        var legacy = BrowserFlowProcess.modelCommand(new BrowserRuntimeRunner.ModelSnapshot("url", "model", "gpt-5", "synthetic", "revision"));
        assertEquals("chat-completions", legacy.get("MIDSCENE_MODEL_PROTOCOL").getAsString());
        assertFalse(legacy.has("HERTZBEAT_MODEL_OWNER"));
    }
}
