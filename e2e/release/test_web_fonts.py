# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.


import tempfile
import unittest
from pathlib import Path

import package
from versions import ROOT


class WebFontsTest(unittest.TestCase):
    def test_release_licenses_follow_the_distributed_web_fonts(self):
        with tempfile.TemporaryDirectory() as folder:
            manager = Path(folder)
            dist = manager / "dist"
            for font in ("fonts/geist/Geist-Variable.woff2", "assets/inter-latin-400-normal-abc.woff"):
                path = dist / font
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            index = manager / "LICENSE"
            index.write_text((ROOT / "material/licenses/LICENSE").read_text())
            resources = dist / "assets/licenses"
            resources.mkdir()
            for name in ("geist", "inter"):
                path = resources / f"LICENSE-{name}.txt"
                with self.assertRaisesRegex(ValueError, "Wrong OFL text for " + name):
                    package.verify_fonts(manager)
                license_text = (ROOT / "web-app/public/assets/licenses" / path.name).read_text()
                self.assertIn("SIL OPEN FONT LICENSE Version 1.1", license_text)
                self.assertIn(f"The {name.title()} Project Authors", license_text)
                path.write_text(license_text)
            package.verify_fonts(manager)
            path.write_text("truncated")
            with self.assertRaisesRegex(ValueError, "Wrong OFL text for inter"):
                package.verify_fonts(manager)
            index.write_text("")
            with self.assertRaisesRegex(ValueError, "Missing font entry"):
                package.verify_fonts(manager)
