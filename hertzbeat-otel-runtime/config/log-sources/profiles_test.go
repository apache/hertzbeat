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

package logsources

import (
	"os"
	"testing"

	"go.yaml.in/yaml/v3"
)

func TestFileReceiversRetryQueueRejectionsAndRereadTruncations(t *testing.T) {
	for _, profile := range []struct{ file, receiver string }{
		{"json-file.yaml", "filelog/json"},
		{"docker-json-file.yaml", "filelog/docker"},
	} {
		t.Run(profile.receiver, func(t *testing.T) {
			data, err := os.ReadFile(profile.file)
			if err != nil {
				t.Fatal(err)
			}
			var config struct {
				Receivers map[string]struct {
					Storage    string `yaml:"storage"`
					OnTruncate string `yaml:"on_truncate"`
					Retry      struct {
						Enabled        bool   `yaml:"enabled"`
						MaxElapsedTime string `yaml:"max_elapsed_time"`
					} `yaml:"retry_on_failure"`
				} `yaml:"receivers"`
			}
			if err := yaml.Unmarshal(data, &config); err != nil {
				t.Fatal(err)
			}
			receiver := config.Receivers[profile.receiver]
			if !receiver.Retry.Enabled || receiver.Retry.MaxElapsedTime != "0s" {
				t.Errorf("retryable queue rejections must pause reading without a cutoff, got %+v", receiver.Retry)
			}
			if receiver.Storage != "file_storage" || receiver.OnTruncate != "read_whole_file" {
				t.Errorf("unexpected offset or truncation policy: %+v", receiver)
			}
		})
	}
}
