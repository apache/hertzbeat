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
"""Rebuild the pinned CRX3 from the two extension sources and their detached signature."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import struct
import tempfile
import zipfile


CRX_SHA256 = "734516d6a0c21d462bd2db02cbec5a0eae6463911815a8731e1d463e51dc8baf"


def varint(value):
    result = bytearray()
    while value >= 128:
        result.append(128 | (value & 127))
        value >>= 7
    result.append(value)
    return bytes(result)


def bytes_field(number, data):
    return varint(number * 8 + 2) + varint(len(data)) + data


def gate_bytes(root):
    sources = root / "target-gate/source"
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as payload:
        for name in ("manifest.json", "gate.js"):
            content = (sources / name).read_bytes()
            if name == "manifest.json":
                key = base64.b64decode(json.loads(content)["key"], validate=True)
            entry = zipfile.ZipInfo(name, (2026, 11, 7, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o600 << 16
            payload.writestr(entry, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)

    signature = base64.b64decode((root / "target-gate-signature.txt").read_bytes().strip(), validate=True)
    proof = bytes_field(1, key) + bytes_field(2, signature)
    signed_header = bytes_field(1, hashlib.sha256(key).digest()[:16])
    header = bytes_field(2, proof) + bytes_field(10000, signed_header)
    packed = b"Cr24" + struct.pack("<II", 3, len(header)) + header + archive.getvalue()
    if hashlib.sha256(packed).hexdigest() != CRX_SHA256:
        raise ValueError("Extension sources, signature or ZIP encoding do not match the approved CRX")
    return packed


def prepare(root):
    packed = gate_bytes(root)
    output = root / "target-gate/target-gate.crx"
    # Stage beside the asset directory so runtime inventory checks never see a partial file.
    with tempfile.TemporaryDirectory(dir=root) as directory:
        pending = Path(directory) / output.name
        pending.write_bytes(packed)
        pending.chmod(0o644)
        try:
            os.link(pending, output)
        except FileExistsError:
            if output.is_symlink() or not output.is_file() or output.read_bytes() != packed:
                raise ValueError("Existing target-gate.crx differs from the approved extension") from None
        finally:
            pending.unlink(missing_ok=True)


if __name__ == "__main__":
    prepare(Path(__file__).resolve().parent)
