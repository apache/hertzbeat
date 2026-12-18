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
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"testing"

	"github.com/DataDog/agent-payload/v5/gogen"
	"github.com/DataDog/datadog-api-client-go/v2/api/datadogV1"
)

func TestV1Intervals(t *testing.T) {
	for _, tc := range []struct{ kind, interval, marker string }{
		{"rate", "", "rate"}, {"rate", `,"interval":null`, "rate/0"},
		{"rate", `,"interval":0`, "rate/0"}, {"rate", `,"interval":10`, "rate/10"},
		{"count", "", "count"}, {"count", `,"interval":0`, "count"},
		{"count", `,"interval":20`, "count/20"}, {"gauge", `,"interval":10`, "gauge/10"},
		{"gauge", "", ""}, {"gauge", `,"interval":0`, ""}, {"gauge", `,"interval":-1`, ""},
	} {
		t.Run(tc.kind+tc.interval, func(t *testing.T) {
			body := []byte(`{"series":[{"metric":"work","type":"` + tc.kind + `","host":"one",
				"points":[[1700000000,0.6],[1700000020,0]],"tags":["team:blue","hertzbeat.metric.submission:count/1","hertzbeat_metric_submission"]` + tc.interval + `}]}`)
			got, err := annotate("/api/v1/series", "application/json", body)
			if err != nil {
				t.Fatal(err)
			}
			var before, after struct{ Series []datadogV1.Series }
			if err := json.Unmarshal(body, &before); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(got, &after); err != nil {
				t.Fatal(err)
			}
			// A tag without a colon is an unnamed Datadog label.
			wantTags := []string{"team:blue", "hertzbeat_metric_submission"}
			if tc.marker != "" {
				wantTags = append(wantTags, submissionKey+":"+tc.marker)
			}
			before.Series[0].Tags = wantTags
			if !reflect.DeepEqual(before, after) {
				t.Fatalf("want %+v, got %+v", before.Series[0], after.Series[0])
			}
		})
	}
}

func TestSubmissionTagNamesFollowNativeColumns(t *testing.T) {
	got := submissionTags([]string{"hertzbeat.metric.submission:old", "HERTZBEAT_METRIC_SUBMISSION:other", "hertzbeat--metric--submission:extra", "hertzbeat_metric_submission"}, "rate", 10, false)
	want := []string{"HERTZBEAT_METRIC_SUBMISSION:other", "hertzbeat--metric--submission:extra", "hertzbeat_metric_submission", submissionKey + ":rate/10"}
	if !slices.Equal(want, got) {
		t.Fatalf("want %q, got %q", want, got)
	}
}

func TestV1CaseInsensitiveTagField(t *testing.T) {
	body := []byte(`{"series":[{"metric":"work","points":[[1700000000,0.6]],"type":"rate","Tags":["hertzbeat_metric_submission:count/1","team:blue"]}]}`)
	got, err := annotate("/api/v1/series", "application/json", body)
	if err != nil {
		t.Fatal(err)
	}
	var envelope struct{ Series []datadogV1.Series }
	if err := json.Unmarshal(got, &envelope); err != nil {
		t.Fatal(err)
	}
	want := []string{"team:blue", submissionKey + ":rate"}
	if !slices.Equal(envelope.Series[0].Tags, want) {
		t.Fatalf("want %q, got %q", want, envelope.Series[0].Tags)
	}
}

func TestV2PreservesSeries(t *testing.T) {
	for _, format := range []string{"application/json", "application/x-protobuf"} {
		t.Run(format, func(t *testing.T) {
			types := []gogen.MetricPayload_MetricType{gogen.MetricPayload_RATE, gogen.MetricPayload_RATE, gogen.MetricPayload_COUNT, gogen.MetricPayload_GAUGE, gogen.MetricPayload_RATE, gogen.MetricPayload_GAUGE}
			intervals := []int64{10, 20, 15, 0, 0, 30}
			markers := []string{"rate/10", "rate/20", "count/15", "", "rate", "gauge/30"}
			var want gogen.MetricPayload
			for i, kind := range types {
				want.Series = append(want.Series, &gogen.MetricPayload_MetricSeries{
					Metric: "work", Type: kind, Interval: intervals[i], Unit: "byte", SourceTypeName: "measurement",
					Resources: []*gogen.MetricPayload_Resource{{Type: "host", Name: []string{"first", "second"}[i%2]}, {Type: "rack", Name: "east"}, {Type: "hertzbeat.metric.submission", Name: "rate/1"}},
					Tags:      []string{"team:harbor", "hertzbeat_metric_submission:rate/100", "hertzbeat-metric-submission:count"},
					Points:    []*gogen.MetricPayload_MetricPoint{{Timestamp: 1700000000, Value: 0.6}, {Timestamp: 1700000020}},
					Metadata:  &gogen.Metadata{Origin: &gogen.Origin{OriginProduct: 10}},
				})
			}
			var body []byte
			var err error
			if format == "application/json" {
				body, err = json.Marshal(&want)
			} else {
				body, err = want.Marshal()
			}
			if err != nil {
				t.Fatal(err)
			}
			body, err = annotate("/api/v2/series", format, body)
			if err != nil {
				t.Fatal(err)
			}
			for i, s := range want.Series {
				s.Resources = s.Resources[:2]
				s.Tags = []string{"team:harbor"}
				if markers[i] != "" {
					s.Tags = append(s.Tags, submissionKey+":"+markers[i])
				}
			}
			var got gogen.MetricPayload
			if format == "application/json" {
				err = json.Unmarshal(body, &got)
			} else {
				err = got.Unmarshal(body)
			}
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(&want, &got) {
				t.Fatalf("want %v, got %v", &want, &got)
			}
		})
	}
}

func TestHandlerMarksOnlySketchTags(t *testing.T) {
	wrap, err := (middleware{}).GetHTTPHandler(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	payload := gogen.SketchPayload{Sketches: []gogen.SketchPayload_Sketch{
		{Metric: "wire.sizes", Host: "one", Tags: []string{"team:blue", "hertzbeat.metric.submission:count/10"},
			Dogsketches: []gogen.SketchPayload_Sketch_Dogsketch{{Ts: 1700000000, Cnt: 3, Sum: 222, K: []int32{1, 5}, N: []uint32{1, 2}}}},
		{Metric: "other", Tags: []string{"hertzbeat_metric_submission:rate/1"}},
	}}
	// Preserve fields added by a newer Agent as well as this version's bins and metadata.
	payload.XXX_unrecognized = []byte{0xa0, 0x06, 0x01}
	body, err := payload.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	handler, err := wrap(t.Context(), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		var got gogen.SketchPayload
		if err := got.Unmarshal(b); err != nil {
			t.Fatal(err)
		}
		// Compare canonical protobufs so empty repeated fields and nil are equivalent.
		payload.Sketches[0].Tags = []string{"team:blue", submissionKey + ":distribution"}
		payload.Sketches[1].Tags = []string{submissionKey + ":distribution"}
		want, err := payload.Marshal()
		if err != nil || !bytes.Equal(want, b) {
			t.Fatalf("sketch origin or data changed on %s: %v, %v", r.URL.Path, got.Sketches, err)
		}
		if r.ContentLength != int64(len(b)) {
			t.Fatalf("wrong forwarded length: %d", r.ContentLength)
		}
		w.WriteHeader(http.StatusAccepted)
	}))
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/beta/sketches", "/api/v1/sketches"} {
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/x-protobuf")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusAccepted {
			t.Fatal(path, rec.Code)
		}
	}
}

func TestUnpairedSketchBuckets(test *testing.T) {
	wrap, err := (middleware{}).GetHTTPHandler(test.Context())
	if err != nil {
		test.Fatal(err)
	}
	handler, err := wrap(test.Context(), http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		test.Error("unpaired sketch buckets reached the translator")
	}))
	if err != nil {
		test.Fatal(err)
	}
	for _, path := range []string{"/api/beta/sketches", "/api/v1/sketches"} {
		for _, invalid := range []gogen.SketchPayload_Sketch_Dogsketch{
			{K: []int32{1, 2}, N: []uint32{3}},
			{K: []int32{1}, N: []uint32{3, 4}},
		} {
			payload := gogen.SketchPayload{Sketches: []gogen.SketchPayload_Sketch{
				{Metric: "sizes", Dogsketches: []gogen.SketchPayload_Sketch_Dogsketch{
					{K: []int32{1}, N: []uint32{3}}, invalid,
				}},
			}}
			body, err := payload.Marshal()
			if err != nil {
				test.Fatal(err)
			}
			recorder := httptest.NewRecorder()
			handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body)))
			if recorder.Code != http.StatusBadRequest {
				test.Errorf("%s with %d keys and %d counts returned %d", path, len(invalid.K), len(invalid.N), recorder.Code)
			}
		}
	}
}

func TestServiceCheckSubmissionTags(test *testing.T) {
	const check = `{"check":"db","status":0,"timestamp":1700000000,"Tags":["team:blue","hertzbeat_metric_submission:rate/10","hertzbeat.metric.submission:count","region:east"]}`
	const clean = `{"check":"db","status":0,"timestamp":1700000000,"Tags":["team:blue","region:east"]}`
	const other = `{"check":"disk","status":1,"tags":["hertzbeat-metric-submission:distribution","team:green"]}`
	const otherClean = `{"check":"disk","status":1,"tags":["team:green"]}`
	const ordinary = `{"status":1, "check":"disk", "tags":["team:green"], "message":"a < b"}`
	wrap, err := (middleware{}).GetHTTPHandler(test.Context())
	if err != nil {
		test.Fatal(err)
	}
	for _, sample := range []struct{ body, want string }{
		{check, clean},
		{"[" + check + "," + other + "]", "[" + clean + "," + otherClean + "]"},
		{ordinary, ordinary},
		{`{"check":"disk","status":0}`, `{"check":"disk","status":0}`},
	} {
		handler, err := wrap(test.Context(), http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			body, err := io.ReadAll(request.Body)
			if err != nil {
				test.Fatal(err)
			}
			var got, want any
			if json.Unmarshal(body, &got) != nil || json.Unmarshal([]byte(sample.want), &want) != nil || !reflect.DeepEqual(got, want) {
				test.Errorf("want %s, got %s", sample.want, body)
			}
			if sample.body == sample.want && string(body) != sample.body {
				test.Error("unmodified service check was rewritten")
			}
			if request.ContentLength != int64(len(body)) {
				test.Error("stale service check content length")
			}
			writer.WriteHeader(http.StatusAccepted)
		}))
		if err != nil {
			test.Fatal(err)
		}
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/check_run", bytes.NewBufferString(sample.body)))
		if recorder.Code != http.StatusAccepted {
			test.Errorf("service check returned %d", recorder.Code)
		}
	}
}

func TestHandlerRejectsInvalidSeries(t *testing.T) {
	wrap, err := (middleware{}).GetHTTPHandler(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	handler, err := wrap(t.Context(), http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Fatal("invalid series reached translator") }))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ path, body string }{
		{"/api/v1/series", "{"}, {"/api/v2/series", "{"}, {"/api/beta/sketches", "{"},
		{"/api/v1/check_run", `{"check":"disk","tags":"invalid"}`},
		{"/api/v1/check_run", `[{"check":"disk"},null]`},
		{"/api/v2/series", `{"series":[null]}`},
		{"/api/v2/series", `{"series":[{"metric":"work","type":4,"points":[{"timestamp":17,"value":3}]}]}`},
		{"/api/v1/series", `{"series":[{"metric":"work","type":"rate","points":[[1,null]]}]}`},
		{"/api/v2/series", `{"series":[{"metric":"work","type":2,"points":[null]}]}`},
		{"/api/v2/series", `{"series":[{"metric":"work","type":2,"resources":[null]}]}`},
	} {
		req := httptest.NewRequest(http.MethodPost, tc.path, bytes.NewBufferString(tc.body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid series returned %d", rec.Code)
		}
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/series", bytes.NewReader(make([]byte, 32)))
	rec := httptest.NewRecorder()
	req.Body = http.MaxBytesReader(rec, req.Body, 16)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("bounded body returned %d", rec.Code)
	}
}
