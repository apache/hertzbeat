#!/usr/bin/env python3

# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements.  See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License.  You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import subprocess
import tempfile
import unittest
from contextlib import chdir
from pathlib import Path

from pr_scope import merge_scope, scope


class PullRequestScopeTest(unittest.TestCase):
    def test_feature_only(self):
        self.assertEqual(scope(["web-app/src/features/logs/Page.tsx"]), (False, False, False, False))

    def test_browser_inputs(self):
        for path in ["src/layout/Menu.tsx", "src/features/logs/style.css", "pnpm-lock.yaml",
                     "tests/browser/ui.spec.ts", "playwright.ui.config.ts"]:
            with self.subTest(path=path):
                self.assertEqual(scope(["web-app/" + path]), (False, False, True, False))

    def test_mixed_changes(self):
        self.assertEqual(scope(["web-app/src/features/logs/Page.tsx", "hertzbeat-manager/Service.java"]),
                         (True, False, False, False))

    def test_database_inputs(self):
        for path in ["pom.xml", "module/pom.xml", "module/src/test/resources/db/schema.sql",
                     "module/manager/setup/api/SetupApiContract.java", "module/entity/Account.java"]:
            with self.subTest(path=path):
                self.assertTrue(scope([path])[1])

    def test_runtime_policy(self):
        self.assertFalse(scope(["hertzbeat-manager/CollectorController.java"])[3])
        for path in ["hertzbeat-otel-runtime/go.mod", "script/assembly/collector/bin/start",
                     "hertzbeat-common-core/dto/ManagedOtelRuntimeConfig.java",
                     "hertzbeat-collector/module/runtime/otel/OtelRuntimeSourcePolicy.java"]:
            with self.subTest(path=path):
                self.assertTrue(scope([path])[3])

    def test_merge_diff(self):
        def git(*args):
            subprocess.run(["git", *args], check=True, capture_output=True)

        with tempfile.TemporaryDirectory() as directory, chdir(directory):
            git("init", "-b", "base")
            git("config", "user.name", "CI")
            git("config", "user.email", "ci@example.org")
            git("config", "commit.gpgsign", "false")
            entity = Path("Account.java")
            entity.write_text("@Entity class Account {}")
            git("add", ".")
            git("commit", "-m", "base")
            self.assertTrue(all(merge_scope()))

            git("checkout", "-b", "feature")
            page = Path("web-app/src/features/logs/Page.tsx")
            page.parent.mkdir(parents=True)
            page.write_text("navigator.userAgent")
            git("add", ".")
            git("commit", "-m", "browser detection")
            git("checkout", "base")
            git("merge", "--no-ff", "feature", "-m", "merge")
            self.assertEqual(merge_scope(), (False, False, True, False))

            git("checkout", "feature")
            entity.rename(page.with_name("Account.ts"))
            git("add", "-A")
            git("commit", "-m", "move entity out of backend")
            git("checkout", "base")
            git("merge", "--no-ff", "feature", "-m", "merge")
            self.assertEqual(merge_scope(), (True, True, False, False))

    def test_unknown_diff_runs_all_checks(self):
        self.assertTrue(all(scope([])))


if __name__ == "__main__":
    unittest.main()
