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

import java.util.List;
import org.apache.hertzbeat.manager.dao.BrowserInspectionPlanRunDao;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Read-only access to independent-plan history; execution uses explicit Graphon workflows. */
@Service
public class BrowserInspectionPlanExecutionService {
    private final BrowserInspectionPlanService planService;
    private final BrowserInspectionPlanRunDao runDao;

    public BrowserInspectionPlanExecutionService(BrowserInspectionPlanService planService,
                                                 BrowserInspectionPlanRunDao runDao) {
        this.planService = planService;
        this.runDao = runDao;
    }

    public BrowserInspectionPlanRun execute(long planId, int expectedPlanVersion) {
        throw new ResponseStatusException(HttpStatus.GONE, "LEGACY_INSPECTION_READ_ONLY");
    }

    public List<BrowserInspectionPlanRun> list(long planId) {
        planService.require(planId);
        return runDao.findTop50ByPlanIdOrderByStartedAtDesc(planId);
    }

    public BrowserInspectionPlanRun requireRun(long planId, String runId) {
        planService.require(planId);
        return runDao.findById(runId).filter(run -> run.getPlanId() == planId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "PLAN_RUN_NOT_FOUND"));
    }

    public void cancel(long planId) {
        throw new ResponseStatusException(HttpStatus.GONE, "LEGACY_INSPECTION_READ_ONLY");
    }
}
