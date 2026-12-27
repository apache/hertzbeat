// Licensed to the Apache Software Foundation (ASF) under one or more
// contributor license agreements.  See the NOTICE file distributed with
// this work for additional information regarding copyright ownership.
// The ASF licenses this file to You under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with
// the License.  You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

package ddsubmissionextension

import (
	"bytes"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/DataDog/agent-payload/v5/gogen"
	"github.com/DataDog/datadog-api-client-go/v2/api/datadogV1"
)

const submissionKey = "hertzbeat_metric_submission"
const serviceCheckPath = "/api/v1/check_run"

// Native tag columns preserve case and replace each punctuation character with an underscore.
var reserved = regexp.MustCompile(`^hertzbeat[^A-Za-z0-9]metric[^A-Za-z0-9]submission$`)

func removeSubmissionTags(tags []string) []string {
	return slices.DeleteFunc(tags, func(tag string) bool {
		key, _, named := strings.Cut(tag, ":")
		return named && reserved.MatchString(key)
	})
}

func submissionTags(tags []string, kind string, interval int64, convertedZero bool) []string {
	tags = removeSubmissionTags(tags)
	gaugeCadence := kind == "gauge" && interval > 0 && interval <= 86400
	if kind != "rate" && kind != "count" && !gaugeCadence {
		return tags
	}
	if interval != 0 || convertedZero {
		kind += "/" + strconv.FormatInt(interval, 10)
	}
	return append(tags, submissionKey+":"+kind)
}

func sketchPath(path string) bool {
	return path == "/api/beta/sketches" || path == "/api/v1/sketches"
}

func cleanServiceChecks(body []byte) ([]byte, error) {
	var checks []map[string]json.RawMessage
	single := bytes.HasPrefix(bytes.TrimSpace(body), []byte("{"))
	if single {
		checks = make([]map[string]json.RawMessage, 1)
		if err := json.Unmarshal(body, &checks[0]); err != nil {
			return nil, err
		}
	} else if err := json.Unmarshal(body, &checks); err != nil {
		return nil, err
	}
	if checks == nil {
		return nil, errors.New("missing service checks")
	}
	changed := false
	for _, check := range checks {
		if check == nil {
			return nil, errors.New("missing service check")
		}
		for key, value := range check {
			if !strings.EqualFold(key, "tags") {
				continue
			}
			var tags []string
			if err := json.Unmarshal(value, &tags); err != nil {
				return nil, err
			}
			filtered := removeSubmissionTags(tags)
			if len(filtered) != len(tags) {
				clean, err := json.Marshal(filtered)
				if err != nil {
					return nil, err
				}
				check[key] = clean
				changed = true
			}
		}
	}
	if !changed {
		return body, nil
	}
	if single {
		return json.Marshal(checks[0])
	}
	return json.Marshal(checks)
}

func annotate(path, contentType string, body []byte) ([]byte, error) {
	if path == serviceCheckPath {
		return cleanServiceChecks(body)
	}
	if sketchPath(path) {
		// The pinned receiver decodes this route as protobuf regardless of Content-Type.
		var payload gogen.SketchPayload
		if err := payload.Unmarshal(body); err != nil {
			return nil, err
		}
		for i := range payload.Sketches {
			sketch := &payload.Sketches[i]
			for index := range sketch.Dogsketches {
				bins := &sketch.Dogsketches[index]
				if len(bins.K) != len(bins.N) {
					return nil, errors.New("mismatched sketch bucket keys and counts")
				}
			}
			sketch.Tags = append(removeSubmissionTags(sketch.Tags), submissionKey+":distribution")
		}
		return payload.Marshal()
	}
	if path == "/api/v1/series" {
		var envelope struct {
			Series []datadogV1.Series `json:"series"`
		}
		if err := json.Unmarshal(body, &envelope); err != nil {
			return nil, err
		}
		for i := range envelope.Series {
			series := &envelope.Series[i]
			if series.UnparsedObject != nil {
				return nil, errors.New("invalid metric series")
			}
			for _, point := range series.Points {
				if len(point) == 2 && (point[0] == nil || point[1] == nil) {
					return nil, errors.New("missing metric timestamp or value")
				}
			}
			// V1 multiplies a rate by zero for an explicitly null or zero interval.
			// An omitted interval leaves the submitted per-second value intact.
			kind := series.GetType()
			convertedZero := kind == "rate" && series.Interval.IsSet() && series.GetInterval() == 0
			series.Tags = submissionTags(series.Tags, kind, series.GetInterval(), convertedZero)
		}
		return json.Marshal(envelope)
	}
	var payload gogen.MetricPayload
	// Match the pinned receiver's content-type dispatch. Agents normally send protobuf.
	isJSON := contentType == "application/json"
	var err error
	if isJSON {
		err = json.Unmarshal(body, &payload)
	} else {
		err = payload.Unmarshal(body)
	}
	if err != nil {
		return nil, err
	}
	for _, series := range payload.Series {
		if series == nil || slices.Contains(series.Resources, nil) || slices.Contains(series.Points, nil) {
			return nil, errors.New("missing metric series, resource or point")
		}
		if _, known := gogen.MetricPayload_MetricType_name[int32(series.Type)]; !known {
			return nil, errors.New("unknown metric series type")
		}
		series.Resources = slices.DeleteFunc(series.Resources, func(resource *gogen.MetricPayload_Resource) bool {
			return reserved.MatchString(resource.Type)
		})
		series.Tags = submissionTags(series.Tags, strings.ToLower(series.Type.String()), series.Interval, false)
	}
	if isJSON {
		return json.Marshal(&payload)
	}
	return payload.Marshal()
}
