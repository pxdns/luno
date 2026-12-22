"""Reads and writes Firefox's omni.ja archives.

Firefox stores the index at the front of the file ("optimised" zip), which Python's zipfile
rejects, so reading is done here. An ordinary zip is accepted back by the browser.
"""
import struct
import zipfile
import zlib


def read(path):
    """Returns {name: bytes} in archive order."""
    data = open(path, "rb").read()
    end = data.rfind(b"PK\x05\x06")
    if end < 0:
        raise ValueError(f"{path}: not a zip archive")
    count, _size, pos = struct.unpack_from("<HII", data, end + 10)
    files = {}
    for _ in range(count):
        if data[pos : pos + 4] != b"PK\x01\x02":
            raise ValueError(f"{path}: damaged index at {pos}")
        method, = struct.unpack_from("<H", data, pos + 10)
        crc, packed, size, n, x, c = struct.unpack_from("<IIIHHH", data, pos + 16)
        start, = struct.unpack_from("<I", data, pos + 42)
        name = data[pos + 46 : pos + 46 + n].decode()
        ln, lx = struct.unpack_from("<HH", data, start + 26)
        at = start + 30 + ln + lx
        raw = data[at : at + packed]
        body = zlib.decompress(raw, -15) if method == 8 else raw
        if method not in (0, 8) or len(body) != size or zlib.crc32(body) != crc:
            raise ValueError(f"{path}: cannot read {name}")
        files[name] = body
        pos += 46 + n + x + c
    return files


def write(path, files):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name, body in files.items():
            info = zipfile.ZipInfo(name, (2010, 1, 1, 0, 0, 0))  # fixed date: same input, same file
            info.external_attr = 0o644 << 16
            z.writestr(info, body, zipfile.ZIP_DEFLATED, 9)
