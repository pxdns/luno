# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Puts luno's icon, name and version into a Windows program, with Windows' own resource functions."""
import ctypes
import struct

ICON, GROUP_ICON, VERSION_INFO = 3, 14, 16
US_ENGLISH = 0x409


def icon_parts(path):
    """The pictures of an .ico, and the directory Windows wants beside them inside a program."""
    with open(path, "rb") as f:
        body = f.read()
    count = struct.unpack("<3H", body[:6])[2]
    group, pictures = body[:6], []
    for i in range(count):
        entry = body[6 + i * 16 : 22 + i * 16]
        size, offset = struct.unpack("<2I", entry[8:])
        pictures.append(body[offset : offset + size])
        group += entry[:12] + struct.pack("<H", i + 1)
    return group, pictures


def block(key, value=b"", text=False, children=()):
    """One node of a VERSIONINFO resource: length, value length, type, name, value, children."""
    def pad(data):
        return data + b"\0" * (-len(data) % 4)
    length = len(value) // 2 if text else len(value)
    body = pad(b"\0" * 6 + (key + "\0").encode("utf-16le")) + value
    for child in children:
        body = pad(body) + child
    return struct.pack("<3H", len(body), length, int(text)) + body[6:]


def version_info(version, file):
    numbers = [int(n) for n in version.split(".")] + [0] * 4
    high, low = numbers[0] << 16 | numbers[1], numbers[2] << 16 | numbers[3]
    fixed = struct.pack("<13I", 0xFEEF04BD, 0x10000, high, low, high, low, 0x3F, 0, 0x40004, 1, 0, 0, 0)
    strings = {"CompanyName": "luno contributors", "FileDescription": "luno", "FileVersion": version,
               "InternalName": "luno", "LegalCopyright": "luno contributors and Mozilla contributors; MPL 2.0",
               "OriginalFilename": file, "ProductName": "luno", "ProductVersion": version}
    table = block("040904b0", children=[block(k, (v + "\0").encode("utf-16le"), True) for k, v in strings.items()])
    return block("VS_VERSION_INFO", fixed, children=[
        block("StringFileInfo", children=[table]),
        block("VarFileInfo", children=[block("Translation", struct.pack("<2H", US_ENGLISH, 1200))])])


def brand(path, icon, version):
    from ctypes import wintypes as w
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    each_name = ctypes.WINFUNCTYPE(w.BOOL, w.HMODULE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)
    each_language = ctypes.WINFUNCTYPE(w.BOOL, w.HMODULE, ctypes.c_void_p, ctypes.c_void_p, w.WORD, ctypes.c_void_p)
    k.LoadLibraryExW.restype = k.BeginUpdateResourceW.restype = ctypes.c_void_p
    k.LoadLibraryExW.argtypes = [w.LPCWSTR, ctypes.c_void_p, w.DWORD]
    k.FreeLibrary.argtypes = [ctypes.c_void_p]
    k.EnumResourceNamesW.argtypes = [ctypes.c_void_p, ctypes.c_void_p, each_name, ctypes.c_void_p]
    k.EnumResourceLanguagesW.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, each_language, ctypes.c_void_p]
    k.BeginUpdateResourceW.argtypes = [w.LPCWSTR, w.BOOL]
    k.UpdateResourceW.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, w.WORD, ctypes.c_char_p, w.DWORD]
    k.EndUpdateResourceW.argtypes = [ctypes.c_void_p, w.BOOL]

    def must(result):
        if not result:
            raise ctypes.WinError(ctypes.get_last_error())
        return result

    old, names = [], []  # (type, name, language); text names are kept alive in `names`
    module = must(k.LoadLibraryExW(path, None, 0x22))  # as data only: the program does not run
    for kind in (ICON, GROUP_ICON, VERSION_INFO):
        @each_name
        def found(_module, _kind, name, _):
            if name >> 16:
                names.append(ctypes.create_unicode_buffer(ctypes.wstring_at(name)))
                name = ctypes.addressof(names[-1])

            @each_language
            def language(_module, _kind, _name, number, _):
                old.append((kind, name, number))
                return True
            k.EnumResourceLanguagesW(module, kind, name, language, None)
            return True
        k.EnumResourceNamesW(module, kind, found, None)
    k.FreeLibrary(module)

    group, pictures = icon_parts(icon)
    update = must(k.BeginUpdateResourceW(path, False))

    def put(kind, name, language, data):
        must(k.UpdateResourceW(update, kind, name, language, data, len(data) if data else 0))
    for kind, name, language in old:
        put(kind, name, language, group if kind == GROUP_ICON else None)
    if not any(kind == GROUP_ICON for kind, _, _ in old):
        put(GROUP_ICON, 1, US_ENGLISH, group)
    for i, picture in enumerate(pictures):
        put(ICON, i + 1, US_ENGLISH, picture)
    file = path.replace("\\", "/").rsplit("/", 1)[-1]
    put(VERSION_INFO, 1, US_ENGLISH, version_info(version, file))
    must(k.EndUpdateResourceW(update, False))
