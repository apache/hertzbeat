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

import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;

/** Registers the optional browser runtime integration. */
@AutoConfiguration
@EnableConfigurationProperties(BrowserRuntimeProperties.class)
public class BrowserRuntimeConfiguration {

    @Bean
    BrowserRuntimeRunner browserRuntimeRunner(BrowserRuntimeProperties properties, org.springframework.core.env.Environment environment) {
        var policy = new com.google.gson.JsonObject();
        String prefix = "hertzbeat.model.bedrock-iam.";
        boolean enabled = environment.getProperty(prefix + "enabled", Boolean.class, false);
        int maxRequests = environment.getProperty(prefix + "max-requests", Integer.class, 3);
        if (maxRequests < 1 || maxRequests > 8) throw new IllegalArgumentException("BEDROCK_IAM_CONFIGURATION_INVALID");
        policy.addProperty("maxRequests", maxRequests);
        policy.addProperty("enabled", enabled);
        budget(policy, environment, enabled, "max-output-tokens", "maxOutputTokens", 4096);
        budget(policy, environment, enabled, "max-images", "maxImages", 4);
        budget(policy, environment, enabled, "max-image-bytes", "maxImageBytes", 8_388_608);
        budget(policy, environment, enabled, "max-image-pixels", "maxImagePixels", 8_388_608);
        budget(policy, environment, enabled, "max-text-bytes", "maxTextBytes", 131_072);
        policy.addProperty("owner", environment.getProperty(prefix + "owner", ""));
        policy.addProperty("workspace", environment.getProperty(prefix + "workspace", ""));
        String region = environment.getProperty(prefix + "region", "");
        policy.addProperty("region", region);
        policy.addProperty("baseUrl", "https://bedrock-runtime." + region + ".amazonaws.com/openai/v1");
        policy.addProperty("model", environment.getProperty(prefix + "model", ""));
        policy.addProperty("protocol", "bedrock-chat-completions-sigv4");
        policy.addProperty("auth", "ec2-instance-role");
        return new BrowserRuntimeRunner(properties, enabled ? policy.toString() : null);
    }

    private static void budget(com.google.gson.JsonObject policy, org.springframework.core.env.Environment environment,
                               boolean enabled, String property, String field, int maximum) {
        int value = environment.getProperty("hertzbeat.model.bedrock-iam." + property, Integer.class, 0);
        if (value < (enabled ? 1 : 0) || value > maximum) throw new IllegalArgumentException("BEDROCK_IAM_BUDGET_REQUIRED");
        policy.addProperty(field, value);
    }
}
