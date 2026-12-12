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

package org.apache.hertzbeat.manager.controller;

import java.util.regex.Pattern;
import org.apache.hertzbeat.manager.credential.BrowserSessionOperators;
import org.apache.hertzbeat.manager.inspection.BrowserDesktopAccess;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.springframework.stereotype.Component;

/** Resolve HTTP and WebSocket requests against the same owner and tab bindings. */
@Component
public class BrowserDesktopRoutes {
    public static final String WORKFLOW = "/api/inspection-workflows/runs/{runId}/browser-workspaces/{scope}/desktop/{clientId}";
    public static final String OPERATOR = "/api/browser-sessions/operators/{id}/desktop/{clientId}";
    private static final Pattern WORKFLOW_PATH = Pattern.compile("/api/inspection-workflows/runs/([A-Za-z0-9_-]{1,200})"
            + "/browser-workspaces/([A-Za-z0-9:_-]{1,200})/desktop/([A-Za-z0-9-]{1,64})");
    private static final Pattern OPERATOR_PATH = Pattern.compile("/api/browser-sessions/operators/([A-Za-z0-9-]{1,64})/desktop/([A-Za-z0-9-]{1,64})");
    private final InspectionBrowserFlows flows;
    private final BrowserSessionOperators operators;
    private final BrowserDomainHttpAccess domainAccess;

    public BrowserDesktopRoutes(InspectionBrowserFlows flows, BrowserSessionOperators operators, BrowserDomainHttpAccess domainAccess) {
        this.flows = flows;
        this.operators = operators;
        this.domainAccess = domainAccess;
    }

    BrowserDesktopAccess resolve(String path, String actor) {
        var flow = WORKFLOW_PATH.matcher(path);
        if (flow.matches()) return flows.desktop(flow.group(1), flow.group(2), actor, flow.group(3));
        var operator = OPERATOR_PATH.matcher(path);
        if (operator.matches()) return operators.desktop(domainAccess.owner(), operator.group(1), operator.group(2));
        throw new InspectionBrowserFlows.WorkspaceException(400, "WORKSPACE_DESKTOP_PATH_REJECTED");
    }
}
