# Inspection graph worker

This optional Python worker evaluates a frozen inspection workflow using Graphon 0.8.0. A host starts one worker per root execution, sends its inputs on standard input and reads action requests, invocation events and the terminal result on standard output. The host performs browser, model and delivery actions. See the visual inspection proposal for the planned Manager and Collector integration. [HIP-02](https://github.com/apache/hertzbeat/pull/4639)

## Local assembly

Use Python 3.12 or 3.13. Run the following commands from this directory. The preparation script checks the archive against the revision and SHA-256 in `runtime-source.json`. Choose a new output directory for each assembly.

```sh
curl -fsSL -o graphon.tar.gz https://codeload.github.com/langgenius/graphon/tar.gz/4fa22141774dff80e90e4dfa98ea3e6fbf0421bb
python3 prepare_runtime.py --archive graphon.tar.gz --output dist/worker
python3 -m venv dist/worker/.venv
dist/worker/.venv/bin/python -m pip install --only-binary=:all: --require-hashes -r dist/worker/requirements-core.lock
```

The assembly includes Graphon’s source and license, the HertzBeat worker and a checksum manifest. Its dependency lock covers the restricted engine. A distribution that includes the assembled dependencies also needs to carry their applicable license and notice files.

## Execution contract

The first frame identifies the run, its protocol version and its deadline. Subsequent frames carry the same run identity. Each host action receives a request ID. The response reader delivers its reply to the corresponding execution. The host supervises the process and enforces the hard deadline.

A workflow can use typed inputs and outputs, a conditional, a frozen child workflow or a bounded batch. Batches support at most 100 items and concurrency from one to four. Child workflows have isolated variables and share the root deadline. A run distinguishes execution failure, business assertion failure, cancellation and an uncertain action outcome.

## Tests

The tests use the pinned engine, synthetic host replies and a real worker subprocess. Install pytest into the local environment, then run the following from this directory.

```sh
dist/worker/.venv/bin/python -m pip install pytest
PYTHONPATH="$PWD/src:$PWD/dist/worker/vendor/graphon/src:$PWD" dist/worker/.venv/bin/python -m pytest -q tests
```

To run the Java host and the assembled worker together, start in the repository root. The tests use the same synthetic workflow as the Python suite. Set `worker` to the local assembly prepared above.

```sh
worker="$PWD/hertzbeat-inspection-runtime/dist/worker"
PYTHONPATH="$PWD/hertzbeat-inspection-runtime/tests" "$worker/.venv/bin/python" -B -c \
  'import json; from workflow_fixture import snapshot; print(json.dumps(snapshot()))' > "$worker/test-snapshot.json"
./mvnw -pl hertzbeat-manager -am test -Dtest=GraphonProcessDriverTest,GraphonInvocationRegistryTest \
  -Dsurefire.failIfNoSpecifiedTests=false \
  -Dhertzbeat.test.graphon.python="$worker/.venv/bin/python" \
  -Dhertzbeat.test.graphon.worker="$worker/worker.py" \
  -Dhertzbeat.test.graphon.pythonPath="$worker/src:$worker/vendor/graphon/src" \
  -Dhertzbeat.test.graphon.snapshot="$worker/test-snapshot.json"
```
