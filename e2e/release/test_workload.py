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

"""Release controls for the VM application and example choices."""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import guidance
import plan
import workload


class ApplicationChoiceTest(unittest.TestCase):
    def test_only_explicit_examples_accept_the_seven_fixed_entrypoints(self):
        for key in ("java", "spring", "node", "express", "php", "laravel", "dotnet"):
            route = next(r for r in plan.PATHS if r.guide_key == key)
            for wire in ("http", "grpc"):
                case = key + "-" + wire
                with self.subTest(case=case):
                    setup = {"transport": "grpc" if wire == "grpc" else "http_protobuf",
                             "entrypoint": guidance.APPS[key], "launch": {"mode": "sample"}}
                    guide = {"service": {"name": "orders"}, "setup": setup, "intakeProfileId": "server-direct"}
                    guidance.inputs(route, guide, case)
                    direct = {k: v for k, v in setup.items() if k != "launch"}
                    for bad in (direct, dict(setup, entrypoint="build/" + setup["entrypoint"]),
                                dict(setup, launch={"mode": "sample", "target": "start.sh"})):
                        with self.assertRaises(ValueError):
                            guidance.inputs(route, dict(guide, setup=bad), case)
                    if case == "spring-http":
                        guidance.inputs(route, dict(guide, setup=direct), "spring-script-http")
                        with self.assertRaises(ValueError):
                            guidance.inputs(route, guide, "spring-script-http")

    def test_installed_php_cannot_revive_an_example_peer(self):
        with tempfile.TemporaryDirectory() as folder, patch("workload.subprocess.Popen") as popen:
            with self.assertRaises(ValueError):
                with workload.psr_endpoint(Path(folder), {}, {}):
                    self.fail("A private endpoint must be limited to a copied PHP example")
            popen.assert_not_called()

    def test_php_does_not_silently_select_an_ini(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "bin").mkdir()
            (root / "bin/php").touch()
            env = {"PATH": "/usr/bin"}
            with patch("workload.run", return_value="Loaded Configuration File: /outside/php.ini"):
                with self.assertRaises(ValueError):
                    workload.configure_php(root, root, env, {"install_php_ini": "php --ini"}, False)
            self.assertNotIn("PHPRC", env)
            self.assertNotIn("PHP_INI_SCAN_DIR", env)
            self.assertFalse((root / "php.ini").exists())


class BusinessFixtureTest(unittest.TestCase):
    def test_restart_rechecks_installed_dependencies_even_when_lock_and_application_match(self):
        for framework in ("node", "express", "dotnet"):
            with self.subTest(framework=framework), tempfile.TemporaryDirectory() as temp:
                case = Path(temp)
                family = workload.FAMILY.get(framework, framework)
                entry = workload.EXISTING_ENTRY[family]
                (case / entry).parent.mkdir(parents=True, exist_ok=True)
                (case / entry).write_text("warehouse")
                versions = {"applicationSHA256": workload.sha(case / entry)}
                if family == "node":
                    pins = {"@opentelemetry/api": "1.10.0", "@opentelemetry/auto-instrumentations-node": "0.84.1"}
                    if framework == "express":
                        pins["express"] = "5.3.0"
                    for package, pin in pins.items():
                        path = case / "node_modules" / package / "package.json"
                        path.parent.mkdir(parents=True)
                        path.write_text(json.dumps({"version": pin}))
                    (case / "package.json").write_text(json.dumps({"dependencies": pins}))
                    lock = case / "package-lock.json"
                    lock.write_text(json.dumps({"packages": {"": {}, "node_modules/dependency": {"version": "1"}}}))
                    versions.update(pins, runtime="v22.0.0", packageLock=workload.sha(lock),
                                    dependenciesSHA256=workload.resolved_dependencies(lock))
                    changed = case / "node_modules/@opentelemetry/auto-instrumentations-node/package.json"
                    drift = '{"version":"0.85.0"}'
                else:
                    changed = case / ".otel-dotnet-auto/VERSION"
                    changed.parent.mkdir()
                    changed.write_text("1.20.0")
                    (changed.parent / "instrument.sh").write_text("#!/bin/sh")
                    versions.update(runtime="Microsoft.AspNetCore.App 10.0.16", agent="1.20.0")
                    drift = "1.21.0"
                (case / "installed.json").write_text(json.dumps(versions))

                def restart():
                    return workload.existing_environment(case, framework, family, case, {}, entry)[0]

                with patch.object(workload, "run", return_value=versions["runtime"] + "\n") as runtime:
                    self.assertEqual(restart(), versions)
                    changed.write_text(drift)
                    with self.assertRaises(ValueError):
                        restart()
                    self.assertTrue(runtime.called)

    def test_python_restart_reads_the_current_virtual_environment(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(workload, "run") as cli:
            case = Path(temp)
            (case / "app.py").write_text("warehouse")
            pins = {name: "1.0.0" for name in (*workload.PYTHON_PACKAGES, "flask")}
            versions = dict(pins, runtime="Python 3.12.2",
                            applicationSHA256=workload.existing_program(case, "flask", "python"))
            (case / "installed.json").write_text(json.dumps(versions))
            cli.side_effect = [json.dumps(pins), versions["runtime"],
                               json.dumps(dict(pins, flask="1.1.0")), versions["runtime"]]
            self.assertEqual(workload.existing_environment(case, "flask", "python", case, {}), (versions, None))
            with self.assertRaisesRegex(ValueError, "dependencies on restart"):
                workload.existing_environment(case, "flask", "python", case, {})

    def test_php_restart_reads_composer_installation_and_hook(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(workload, "php_ini") as ini, \
                patch.object(workload, "php_runtime") as runtime:
            case = Path(temp)
            (case / "warehouse.php").write_text("warehouse")
            (case / "composer.lock").write_text("lock")
            ini.return_value = case / "php.ini"
            ini.return_value.write_text("extension=opentelemetry")
            installed = case / "vendor/composer/installed.json"
            installed.parent.mkdir(parents=True)
            package = "open-telemetry/sdk"
            installed.write_text(json.dumps({"packages": [{"name": package, "version": "v1.0.0"}]}))
            versions = dict(applicationSHA256=workload.sha(case / "warehouse.php"),
                            composerLock=workload.sha(case / "composer.lock"), phpIniSHA256=workload.sha(ini.return_value),
                            packages={package: "1.0.0"}, runtime="8.5 1.5.0", hookManager="active")
            (case / "installed.json").write_text(json.dumps(versions))

            def restart():
                return workload.existing_environment(case, "php", "php", case, {}, "warehouse.php")

            runtime.return_value = versions["runtime"], versions["hookManager"]
            self.assertEqual(restart(), (versions, None))
            runtime.return_value = versions["runtime"], "different"
            with self.assertRaisesRegex(ValueError, "dependencies on restart"):
                restart()
            runtime.return_value = versions["runtime"], versions["hookManager"]
            installed.write_text(json.dumps({"packages": [{"name": package, "version": "v1.1.0"}]}))
            with self.assertRaisesRegex(ValueError, "Composer installation"):
                restart()

    def test_business_sources_are_independent_of_rendered_blocks(self):
        for app, entry in guidance.EXISTING_APPS.items():
            framework = app.removesuffix("-http")
            with self.subTest(framework=framework):
                files, build = workload.business_sources(framework, entry)
                text = "\n".join(files.values())
                self.assertIn("/warehouse/orders/", text)
                self.assertIn("warehouse order ", text)
                self.assertNotIn("19520", text)
                self.assertNotIn("OTEL_EXPORTER", text + build)
                self.assertNotIn("php -S", text + build)
                if framework == "php":
                    self.assertIn("stream_socket_server", text)
                    self.assertIn("proc_open([PHP_BINARY", text)
                    self.assertIn("proc_close(", text)
                    self.assertNotIn("pcntl_", text)
                    self.assertIn("sendRequest(", text)
                if framework == "laravel":
                    self.assertIn("$kernel->handle(", text)

    def test_offline_business_sources_survive_the_guided_install(self):
        for framework in ("php", "laravel", "node", "express"):
            entry = workload.EXISTING_ENTRY[workload.FAMILY.get(framework, framework)]
            with self.subTest(framework=framework), tempfile.TemporaryDirectory() as temp, patch("workload.run") as run:
                root = Path(temp)
                identity = workload.build_business(framework, entry, root, root, {})
                self.assertEqual(workload.installed_business(root, framework, entry), identity)
                self.assertIn("exec ", (root / "bin/run-orders.sh").read_text())
                run.assert_not_called()
                manifest = root / ("composer.json" if entry.endswith(".php") else "package.json")
                manifest.write_text("{}")
                with self.assertRaisesRegex(ValueError, "Wrong business source"):
                    workload.installed_business(root, framework, entry)
                (root / "installed.json").write_text("{}")
                self.assertEqual(workload.installed_business(root, framework, entry), identity)
                if framework == "php":
                    (root / "warehouse-worker.php").write_text("wrong")
                    with self.assertRaisesRegex(ValueError, "Wrong business source"):
                        workload.installed_business(root, framework, entry)

    def test_different_project_locks_must_resolve_the_same_transitive_dependencies(self):
        with tempfile.TemporaryDirectory() as temp:
            for name in ("package-lock.json", "composer.lock"):
                path = Path(temp) / name

                def resolve(root, version):
                    packages = [{"name": "indirect", "version": version}]
                    if name == "package-lock.json":
                        packages = {"": {"name": root}, "node_modules/indirect": packages[0]}
                    path.write_text(json.dumps({"name": root, "packages": packages}))
                    return workload.resolved_dependencies(path)

                sample = resolve("example", "1")
                self.assertEqual(sample, resolve("warehouse", "1"))
                self.assertNotEqual(sample, resolve("warehouse", "2"))

    def test_spring_wrapper_has_no_sample_input(self):
        files, build = workload.business_sources("spring", "checkout.jar")
        self.assertIn("SpringCheckout.java", files)
        self.assertIn("checkout.jar", build)
        self.assertIn("warehouse order ", files["Checkout.java"])
        with tempfile.TemporaryDirectory() as folder, patch("workload.run") as run:
            with self.assertRaises(ValueError):
                workload.build_business("spring", "build/other.jar", Path(folder), Path(folder), {})
            run.assert_not_called()

    def test_application_marker_cannot_be_satisfied_by_sample_output(self):
        trace = "a" * 32
        order = "order hb-test trace-id " + trace
        self.assertEqual(workload.order_trace("warehouse " + order, "hb-test", "php", True), trace)
        self.assertEqual(workload.order_trace(order, "hb-test", "php", False), trace)
        for bad in (order, "warehouse " + order + "\n" + order, "warehouse " + order + "xxx"):
            with self.assertRaises(ValueError):
                workload.order_trace(bad, "hb-test", "php", True)


class GuideEvidenceTest(unittest.TestCase):
    def test_explicit_sample_files_and_existing_spring_script_are_disjoint(self):
        for case in (*guidance.EXISTING_APPS, "spring-script-http"):
            key = case.split("-")[0]
            route = next(r for r in plan.PATHS if r.guide_key == key)
            sample = case != "spring-script-http"
            with self.subTest(case=case):
                files = guidance.files(route) if sample else {}
                names = {"configure_exporter", "start_start_command", *files, *guidance.REQUIRED.get(key, "").split()}
                names.add("install_install_and_verify_command" if route.source == "java" else "install_install_command")
                setup = {"entrypoint": guidance.APPS[key], "transport": "http_protobuf"}
                if sample:
                    setup["launch"] = {"mode": "sample"}
                    names.add("example_setup")
                    if key == "php":
                        names.add("example_serve")
                else:
                    names.update(["start_script_command", "start_script_persistent"])
                hashes = {k: workload.digest(k) for k in names}
                steps = {
                    "files": files, "protectedIds": ["configure_exporter"], "credential": "confirmed",
                    "downloads": {k: hashes[k] for k in files if k != "install_php_extension"},
                    "navigation": (["example"] if sample else []) + ["install", "configure", "send"],
                    "optional": ["example"] if sample else ["script"],
                    "phases": {k: "example" if k.startswith("example_") else
                               "send" if k.startswith("start_") else "prepare" for k in names},
                }
                guide = {"steps": steps, "setup": setup, "hashes": hashes}
                guidance.blocks(route, guide)
                blocks = {**hashes, "start_start_command": workload.START[workload.FAMILY.get(key, key)]}
                entry = workload.application_mode(key, blocks, False, not sample, False, None)
                self.assertEqual(entry, None if sample else "checkout.jar")
                wrong = dict(hashes)
                if sample:
                    wrong.pop("example_setup")
                else:
                    wrong["example_setup"] = workload.digest("foreign")
                with self.assertRaises(ValueError):
                    guidance.blocks(route, dict(guide, hashes=wrong))
                with self.assertRaises(ValueError):
                    workload.application_mode(key, {**wrong, "start_start_command": blocks["start_start_command"]},
                                              False, not sample, False, None)
                for option in ({"optional": ["example"] if not sample else []}, {"navigation": ["example"]}):
                    with self.assertRaises(ValueError):
                        guidance.blocks(route, dict(guide, steps={**steps, **option}))

    def test_no_demo_or_unselected_script_in_launch(self):
        for case, entry in guidance.EXISTING_APPS.items():
            app = case.removesuffix("-http")
            family = workload.FAMILY.get(app, app)
            with self.subTest(case=case):
                self.assertEqual(workload.application_mode(app, {}, False, False, False, entry), entry)
                with self.assertRaises(ValueError):
                    workload.application_mode(app, {"example_source": "foreign"}, False, False, False, entry)
                with self.assertRaises(ValueError):
                    workload.application_mode(app, {"example_setup": "foreign"}, False, False, True, None)
                with self.assertRaises(ValueError):
                    workload.application_mode(app, {"start_start_command": workload.START[family]}, False, False, False, None)
                with self.assertRaises(ValueError):
                    workload.application_mode(app, {}, True, False, False, entry)

    def test_reject_changed_business_or_agent_between_the_example_and_restart(self):
        entry = "warehouse.cjs"
        files, _ = workload.business_sources("node", entry)
        app = workload.digest(files[entry])
        fixture = workload.business_identity("node", entry, app)
        versions = {"applicationSHA256": app, "packageLock": "b" * 64, "npmInstall": "c" * 64,
                    "runtime": "node", "dependenciesSHA256": "d" * 64}
        first = {
            "existingApplication": fixture, "framework": "node", "applicationOrigin": "wizard-example",
            "versions": {**versions, "applicationSHA256": "a" * 64, "packageLock": "e" * 64},
            "orderMarker": "order", "traceId": "1" * 32,
        }
        service = {"name": "warehouse"}
        original = {"configure_exporter": "exporter", "install_install_command": versions["npmInstall"]}
        guide = {"hashes": original, "service": service}
        commands = {"configure_exporter": "exporter", "configure_private_file": "file",
                    "configure_launcher": "launcher", "send_launch": "launch"}
        launcher = {
            "service": service,
            "setup": {"transport": "http_protobuf", "launch": {"mode": "script", "target": "bin/run-orders.sh"}},
            "hashes": {**commands, **original},
        }
        last = {
            "framework": "node", "script": True, "cleanRestart": True, "preparedAt": 11, "launchedAt": 13,
            "commands": commands, "existingApplication": fixture, "applicationOrigin": "release-business-fixture",
            "orderMarker": "warehouse order", "versions": versions, "examples": {}, "traceId": "2" * 32,
        }

        def check(item):
            guidance.restart(guide, first, item, {"detectedAt": 10}, {"startedAt": 12, "windowEndAt": 120012}, launcher)

        check(last)
        for bad in ({"existingApplication": {**fixture, "sourceSHA256": {}}}, {"orderMarker": "order"},
                    {"versions": first["versions"]}, {"versions": {**versions, "npmInstall": "d" * 64}},
                    {"versions": {**versions, "dependenciesSHA256": "e" * 64}},
                    {"versions": {**versions, "packageLock": ""}}, {"examples": {"example_setup": "setup"}}):
            with self.assertRaises(ValueError):
                check({**last, **bad})


class PrivatePhpTest(unittest.TestCase):
    def test_installed_default_ini_survives_only_until_script_restart(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict("os.environ", {"HB_RELEASE_SCRATCH": temp + "/cases"}):
            root = Path(temp)
            (root / "bin").mkdir()
            (root / "bin/php").touch()
            ini = root / "php-cli.ini"
            baseline = f"extension_dir={root / 'ext'}\n"
            ini.write_text(baseline)
            ini.chmod(0o600)
            blocks = {"install_php_ini": "php --ini", "install_php_extension": "[opentelemetry]\nextension=opentelemetry.so",
                      "install_php_check": "php --ri opentelemetry"}
            env = {"PATH": "/usr/bin"}

            def cli(args, _cwd, environment):
                self.assertEqual(set(environment), {"PATH"})
                self.assertIn(args, [["php", "--ini"], ["php", "-m"], ["php", "--ri", "opentelemetry"]])
                if args == ["php", "--ini"]:
                    return f"Loaded Configuration File:          {ini}\n"
                return "opentelemetry\n" if ini.read_text() != baseline else ""

            with patch("workload.run", side_effect=cli):
                for invalid in ({"PHPRC": "hidden"}, {"PHP_INI_SCAN_DIR": "hidden"}):
                    with self.assertRaises(ValueError):
                        workload.php_ini(root, root, {**env, **invalid}, "php --ini")
                for entry in (None, "warehouse.php"):
                    with workload.php_session(root, root, env, blocks, entry=entry, restart=False):
                        digest = workload.configure_php(root, root, env, blocks, False)
                        self.assertEqual(digest, workload.sha(ini))
                        self.assertEqual(ini.read_text(), baseline + blocks["install_php_extension"] + "\n")
                    if not entry:
                        self.assertEqual(ini.read_text(), baseline)
                with workload.php_session(root, root, env, blocks, entry=None, restart=True):
                    self.assertEqual(digest, workload.sha(ini))
                self.assertEqual(ini.read_text(), baseline)
                with self.assertRaises(ValueError):
                    with workload.php_session(root, root, env, blocks, entry=None, restart=True):
                        self.fail("A restart must not silently re-enable the extension")

    def test_failed_order_releases_the_private_ini_and_rejects_concurrent_uses(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict("os.environ", {"HB_RELEASE_SCRATCH": temp + "/cases"}):
            root = Path(temp)
            (root / "bin").mkdir()
            (root / "bin/php").touch()
            ini = root / "php-cli.ini"
            baseline = f"extension_dir={root / 'ext'}\n"
            ini.write_text(baseline)
            ini.chmod(0o600)
            ext = "[opentelemetry]\nextension=opentelemetry.so\nextension=grpc.so"
            blocks = {"install_php_ini": "php --ini", "install_php_extension": ext}
            env = {"PATH": "/usr/bin"}

            def session():
                return workload.php_session(root, root, env, blocks, entry="warehouse.php", restart=False)

            with patch("workload.run", return_value=f"Loaded Configuration File: {ini}\n"):
                with self.assertRaisesRegex(ValueError, "Missing unique business trace"):
                    with session():
                        with self.assertRaises(BlockingIOError):
                            with session():
                                self.fail("A second sender must not change an active configuration")
                        ini.write_text(baseline + ext + "\n")
                        workload.order_trace("order hb-test trace-id " + "f" * 32, "hb-test", "php", True)
                self.assertEqual(ini.read_text(), baseline)
                with session():
                    ini.write_text("unrecognized data")
                with self.assertRaisesRegex(ValueError, "Unexpected active PHP"):
                    with session():
                        self.fail("A stale configuration must not be silently reused")
                self.assertEqual(ini.read_text(), "unrecognized data")


class PrivatePhpMountTest(unittest.TestCase):
    """Exercise Bash staging and bind guards without invoking unshare, sudo, mount or PHP."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.isolate = Path(__file__).with_name("isolate.sh").read_text()
        self.cli = self.root / "php8.3"
        self.binary = self.root / "tools/bin/php"
        self.ini = self.root / "php-cli.ini"

    def stage(self, group="php"):
        # Run only the unprivileged preparation, with a stand-in for the pinned CLI.
        start = self.isolate.index("php_ini=\n")
        script = self.isolate[start:self.isolate.index("# Do only the kernel setup", start)]
        self.assertNotIn("sudo", script)
        script = script.replace("/usr/bin/php8.3", str(self.cli))
        return subprocess.run(
            ["/bin/bash", "-euc", 'umask 077; work=$1; group=$2\n' + script + '\nprintf %s "$php_ini"',
             "--", self.root, group], capture_output=True, text=True, check=False,
        )

    def setup_cli(self):
        self.cli.touch(mode=0o700)
        self.binary.parent.mkdir(parents=True)
        self.binary.symlink_to(self.cli)
        (self.root / "tools/ext").mkdir()

    def test_php_shard_selects_the_staged_cli_and_private_extension_dir(self):
        self.setup_cli()
        result = self.stage()
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, str(self.ini))
        self.assertEqual(self.ini.read_text(), f"extension_dir={self.root}/tools/ext\n")
        self.assertEqual(self.ini.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.ini.stat().st_nlink, 1)
        self.assertEqual(self.stage().returncode, 0)
        self.binary.unlink()
        self.binary.touch(mode=0o700)
        self.assertNotEqual(self.stage().returncode, 0)

    def test_other_groups_need_no_php_and_do_not_touch_old_files(self):
        self.ini.write_text("preserve me")
        for group in ("relay", "application", "swift", "web", "critical"):
            result = self.stage(group)
            self.assertEqual((result.returncode, result.stdout), (0, ""))
            self.assertEqual(self.ini.read_text(), "preserve me")
        self.assertNotEqual(self.stage().returncode, 0)

    def test_staging_rejects_stale_or_linked_configs_without_overwriting(self):
        self.setup_cli()
        original = self.root / "original"
        original.write_text("unrelated")
        original.chmod(0o600)
        for link in (self.ini.symlink_to, self.ini.hardlink_to):
            link(original)
            self.assertNotEqual(self.stage().returncode, 0)
            self.assertEqual(original.read_text(), "unrelated")
            self.ini.unlink()
        self.ini.write_text("still in use")
        self.ini.chmod(0o600)
        self.assertNotEqual(self.stage().returncode, 0)
        self.assertEqual(self.ini.read_text(), "still in use")

    def test_mount_is_private_and_scoped_to_the_default_cli_file(self):
        self.assertIn("--propagation private", self.isolate)
        guard = self.isolate.index('test "$2" != "$(/usr/bin/readlink /proc/self/ns/mnt)"')
        self.assertLess(guard, self.isolate.index("/usr/bin/mount --bind"))
        self.assertLess(guard, self.isolate.index('if test -n "$1"; then'))
        self.assertIn('php_target=/etc/php/8.3/cli/php.ini', self.isolate)
        self.assertIn('test "$(/usr/bin/findmnt -no PROPAGATION -T "$php_target")" = private', self.isolate)
        self.assertIn('/usr/bin/mount --bind "$3" "$php_target"', self.isolate)
        self.assertIn('test "$3" -ef "$php_target"', self.isolate)
        self.assertNotIn("PHPRC", self.isolate)
        self.assertNotIn("PHP_INI_SCAN_DIR", self.isolate)
        self.assertIn('"$php_ini" "$work" "$(id -u)" "$(id -g)"', self.isolate)
        body = self.isolate.split("/bin/bash -ceu '", 1)[1].split("' -- ", 1)[0]
        subprocess.run(["/bin/bash", "-n", "-c", body], check=True)

    def test_bind_refuses_shared_propagation_and_ineffective_mounts(self):
        self.setup_cli()
        self.assertEqual(self.stage().returncode, 0)
        target = self.root / "system.ini"
        target.write_text("original")
        start = self.isolate.index('    if test -n "$3"; then')
        body = self.isolate[start:self.isolate.index("    shift 3", start)]
        # Isolate the guard logic. Only the final positive case simulates an inode alias.
        body = (body.replace("/etc/php/8.3/cli/php.ini", str(target))
                .replace("/usr/bin/findmnt", "propagation")
                .replace("/usr/bin/mount --bind", "bind_config"))
        self.assertNotIn("/usr/bin/mount", body)
        mocks = """
propagation() { echo "$PROPAGATION"; }
bind_config() {
    [[ "$1" == "$SOURCE" && "$2" == "$TARGET" ]]
    echo bind
    if [[ "$MODE" == bound ]]; then
        /usr/bin/mv "$2" "$2.saved"
        /usr/bin/ln -s "$1" "$2"
    fi
}
"""
        for shared, mode in (("shared", "bound"), ("private", "ineffective"), ("private", "bound")):
            env = {"PATH": "/nonexistent", "MODE": mode, "PROPAGATION": shared,
                   "SOURCE": str(self.ini), "TARGET": str(target)}
            result = subprocess.run(
                ["/bin/bash", "-euc", mocks + body, "--", "", "", self.ini, self.root, str(os.getuid())],
                cwd=self.root, env=env, capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.stdout, "" if shared == "shared" else "bind\n")
            self.assertEqual(result.returncode == 0, shared == "private" and mode == "bound")
        self.assertTrue(self.ini.samefile(target))
        self.assertEqual((self.root / "system.ini.saved").read_text(), "original")
