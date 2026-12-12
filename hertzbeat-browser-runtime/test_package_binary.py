# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements. See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License. You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
import zipfile

import package_binary as binary
import package_runtime


class BinaryPackageTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.dir = Path(scratch.name).resolve()

    def test_source_archive_contains_the_embedded_practice_site(self):
        archive = self.dir / "source.tar.gz"
        package_runtime.package(archive)
        with tarfile.open(archive) as source:
            prefix = "browser-runtime/native/practice/"
            names = {name.removeprefix(prefix) for name in source.getnames() if name.startswith(prefix)}
        self.assertIn("serve.go", names)
        self.assertIn("page.html", names)
        for language in ("en-us", "zh-cn", "zh-tw", "ja-jp", "pt-br"):
            self.assertIn(f"locales/{language}.json", names)
        self.assertFalse(any(name.endswith("_test.go") for name in names))

    def test_checks_all_four_pins_and_the_native_target(self):
        recipe = {"target": binary.host_target()}
        for key in ("source", "node", "pnpm", "chromium"):
            payload = key.encode()
            (self.dir / key).write_bytes(payload)
            recipe[key] = {"file": key, "sha256": hashlib.sha256(payload).hexdigest()}
        inputs = self.dir / "materials.json"
        inputs.write_text(json.dumps(recipe))
        _, archives = binary.pinned_inputs(inputs)
        self.assertEqual(archives["source"], self.dir / "source")
        (self.dir / "pnpm").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "pnpm checksum"):
            binary.pinned_inputs(inputs)
        recipe["target"] = "other-target"
        inputs.write_text(json.dumps(recipe))
        with self.assertRaisesRegex(ValueError, "target"):
            binary.pinned_inputs(inputs)

    def test_node_distribution_contributes_only_the_executable_and_license(self):
        archive = self.dir / "node.zip"
        with zipfile.ZipFile(archive, "w") as z:
            for name, content in (("node.exe", b"host binary"), ("LICENSE", b"license"), ("npm.cmd", b"build tool")):
                z.writestr("node-v22.0.0-win-x64/" + name, content)
        root = self.dir / "runtime"
        node = binary.unpack_node(archive, root, "22.0.0", "win-x64")
        self.assertEqual(node.read_bytes(), b"host binary")
        self.assertEqual((root / "third-party/node/LICENSE").read_bytes(), b"license")
        self.assertEqual(list((root / "bin").iterdir()), [node])
        with self.assertRaisesRegex(ValueError, "Node 22"):
            binary.unpack_node(archive, root, "24.0.0", "win-x64")

    def test_produces_a_relocatable_archive_and_preserves_an_existing_output(self):
        root = self.dir / "stage"
        root.mkdir()
        (root / "worker").write_bytes(b"worker")
        out = self.dir / "package.tar.gz"
        binary.write_archive(root, out)
        with tarfile.open(out) as tar:
            self.assertEqual(tar.extractfile("browser-runtime/worker").read(), b"worker")
        frozen = out.read_bytes()
        with self.assertRaises(FileExistsError):
            binary.write_archive(root, out)
        self.assertEqual(out.read_bytes(), frozen)

    @unittest.skipIf(os.name == "nt", "Creating test symlinks can require Windows developer mode")
    def test_excludes_links_to_the_build_host(self):
        root = self.dir / "stage"
        root.mkdir()
        outside = self.dir / "outside"
        outside.write_bytes(b"outside")
        (root / "link").symlink_to(outside)
        out = self.dir / "package.tar.gz"
        with self.assertRaisesRegex(ValueError, "link"):
            binary.write_archive(root, out)
        self.assertFalse(out.exists())

    def test_missing_or_unexpected_browser_revision_is_rejected(self):
        descriptor = {"revision": "1194", "browserVersion": "141.0.7390.37"}
        binary.check_browser_pin(descriptor, dict(descriptor))
        for changed in ({"revision": "1195"}, {"browserVersion": "1"}, {}):
            with self.subTest(changed=changed), self.assertRaisesRegex(ValueError, "Chromium pin"):
                binary.check_browser_pin(descriptor, changed)

    def test_reads_the_pnpm_archive_version_before_executing_its_cli(self):
        root = self.dir / "runtime"
        root.mkdir()
        (root / "package.json").write_text(json.dumps({"packageManager": "pnpm@10.9.0"}))
        archive = self.dir / "pnpm.tar"
        content = json.dumps({"name": "pnpm", "version": "1.0.0"}).encode()
        with tarfile.open(archive, "w") as tar:
            member = tarfile.TarInfo("package/package.json")
            member.size = len(content)
            tar.addfile(member, io.BytesIO(content))
        with self.assertRaisesRegex(ValueError, "pnpm archive"):
            binary.install_dependencies(root, self.dir, {}, self.dir / "unused-node", archive, "https://registry.example")


if __name__ == "__main__":
    unittest.main()
