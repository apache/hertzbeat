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
"""Dismiss the English automation notice on a fresh private Neko X11 desktop."""
from array import array
import csv
import ctypes as c
import io
import subprocess
import sys


def close_position(strip, width, height):
    gray = bytes(pixel & 255 for pixel in strip)
    image = f"P5\n{width} {height}\n255\n".encode() + gray
    ocr = subprocess.run(
        ["/usr/bin/tesseract", "stdin", "stdout", "-l", "eng", "--psm", "7", "tsv"],
        input=image, capture_output=True, check=True, timeout=1,
    )
    words = [row for row in csv.DictReader(io.StringIO(ocr.stdout.decode()), delimiter="\t")
             if row["level"] == "5"]
    caption = " ".join(row["text"] for row in words[:-1]).removesuffix(".")
    if caption not in ("Chrome is being controlled by automated test software",
                       "Chromium is being controlled by automated test software"):
        return None
    close = words[-1]
    if close["text"] not in ("x", "X", "×") or any(float(row["conf"]) < 80 for row in words):
        return None
    left, top, w, h = (int(close[key]) for key in ("left", "top", "width", "height"))
    x, y = left + w // 2, top + h // 2
    if 5 <= w <= 24 and 5 <= h <= 24 and width - 64 < x < width and abs(y - height // 2) <= 5:
        return x, y
    return None


def dismiss(width, height):
    if width not in (1279, 1280) or not 32 <= height <= 80:
        return False
    x11 = c.CDLL("libX11.so.6")
    xtest = c.CDLL("libXtst.so.6")
    x11.XOpenDisplay.restype = c.c_void_p
    display = c.c_void_p(x11.XOpenDisplay(None))
    if not display:
        return False
    x11.XDefaultRootWindow.restype = c.c_ulong
    root = c.c_ulong(x11.XDefaultRootWindow(display))
    x11.XGetImage.restype = c.c_void_p

    def capture():
        # XGetPixel reads a client-side XImage. Neko's Xvfb uses 24-bit TrueColor.
        image = c.c_void_p(x11.XGetImage(display, root, 0, 0, width, height, c.c_ulong(-1), 2))
        if not image:
            return None
        try:
            return array("I", (x11.XGetPixel(image, x, y) for y in range(height) for x in range(width)))
        finally:
            x11.XDestroyImage(image)

    def pointer():
        parent, child = c.c_ulong(), c.c_ulong()
        rx, ry, wx, wy, mask = c.c_int(), c.c_int(), c.c_int(), c.c_int(), c.c_uint()
        if x11.XQueryPointer(display, root, c.byref(parent), c.byref(child), c.byref(rx), c.byref(ry),
                             c.byref(wx), c.byref(wy), c.byref(mask)):
            return rx.value, ry.value
        return None

    try:
        original = capture()
        position = close_position(original, width, height) if original else None
        if position is None:
            # The sandbox check's window may still be yielding the display to the blank page.
            refreshed = capture()
            if not refreshed or refreshed == original:
                return False
            original = refreshed
            position = close_position(original, width, height)
            if position is None:
                return False
        # Hold only our private X server for the final comparison and one button press/release.
        x11.XGrabServer(display)
        try:
            if capture() != original:
                return False
            previous = pointer()
            if previous is None or not xtest.XTestFakeMotionEvent(display, 0, *position, c.c_ulong(0)):
                return False
            try:
                if pointer() != position:
                    return False
                xtest.XTestFakeButtonEvent(display, 1, 1, c.c_ulong(0))
                xtest.XTestFakeButtonEvent(display, 1, 0, c.c_ulong(0))
            finally:
                xtest.XTestFakeMotionEvent(display, 0, *previous, c.c_ulong(0))
        finally:
            x11.XUngrabServer(display)
            x11.XSync(display, 0)
        return True
    finally:
        x11.XCloseDisplay(display)


if __name__ == "__main__":
    sys.exit(0 if dismiss(int(sys.argv[1]), int(sys.argv[2])) else 1)
