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
import org.apache.hertzbeat.manager.dao.BrowserInspectionPlanDao;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Retains independent-plan history without accepting new legacy drafts. */
@Service
public class BrowserInspectionPlanService {

    private final BrowserInspectionPlanDao planDao;

    public BrowserInspectionPlanService(BrowserInspectionPlanDao planDao) {
        this.planDao = planDao;
    }

    public List<BrowserInspectionPlan> list() {
        return planDao.findTop100ByOrderByUpdatedAtDesc();
    }

    public BrowserInspectionPlan require(long id) {
        return planDao.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "PLAN_NOT_FOUND"));
    }

    public BrowserInspectionPlan save(Long id, PlanWrite write) {
        throw new ResponseStatusException(HttpStatus.GONE, "LEGACY_INSPECTION_READ_ONLY");
    }

    /** Versioned plan write payload. workflowJson may contain references, never raw credential fields. */
    public record PlanWrite(String name, String targetUrl, int schemaVersion, Integer timeoutMs,
                            Integer expectedPlanVersion,
                            String workflowJson) { }
}
