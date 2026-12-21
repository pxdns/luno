"""A stand-in system tray for scripts/test-desktop (StatusNotifierWatcher on a private bus).
  tray.py serve | tray.py click X Y | tray.py menu "Item label" """
import sys
import gi
gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib

NAME, PATH = "org.kde.StatusNotifierWatcher", "/StatusNotifierWatcher"
XML = """<node><interface name="org.kde.StatusNotifierWatcher">
<method name="RegisterStatusNotifierItem"><arg type="s" direction="in"/></method>
<method name="RegisterStatusNotifierHost"><arg type="s" direction="in"/></method>
<property name="RegisteredStatusNotifierItems" type="as" access="read"/>
<property name="IsStatusNotifierHostRegistered" type="b" access="read"/>
<property name="ProtocolVersion" type="i" access="read"/>
<signal name="StatusNotifierHostRegistered"/></interface></node>"""
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)


def call(dest, path, iface, method, args=None):
    return bus.call_sync(dest, path, iface, method, args, None, 0, 5000, None).unpack()


def prop(dest, path, iface, name):
    return call(dest, path, "org.freedesktop.DBus.Properties", "Get", GLib.Variant("(ss)", (iface, name)))[0]


def serve():
    items = []

    def on_call(_c, sender, _p, _i, method, args, inv):
        if method == "RegisterStatusNotifierItem":
            s = args.unpack()[0]
            items.append(sender + (s if s.startswith("/") else "/StatusNotifierItem"))
            print("registered", flush=True)
        inv.return_value(None)

    def on_get(_c, _s, _p, _i, name):
        return {"RegisteredStatusNotifierItems": GLib.Variant("as", items), "ProtocolVersion": GLib.Variant("i", 0)}.get(name, GLib.Variant("b", True))

    bus.register_object(PATH, Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0], on_call, on_get, None)
    Gio.bus_own_name_on_connection(bus, NAME, 0, lambda *_: print("ready", flush=True), None)
    GLib.MainLoop().run()


if sys.argv[1] == "serve":
    serve()
item = prop(NAME, PATH, NAME, "RegisteredStatusNotifierItems")[-1]
dest, path = item.split("/", 1)[0], "/" + item.split("/", 1)[1]
SNI = "org.kde.StatusNotifierItem"
if sys.argv[1] == "click":
    call(dest, path, SNI, "Activate", GLib.Variant("(ii)", (int(sys.argv[2]), int(sys.argv[3]))))
else:
    menu, iface = prop(dest, path, SNI, "Menu"), "com.canonical.dbusmenu"
    _, root = call(dest, menu, iface, "GetLayout", GLib.Variant("(iias)", (0, -1, [])))
    ids = {c[1].get("label", "").replace("_", ""): c[0] for c in root[2]}
    call(dest, menu, iface, "Event", GLib.Variant("(isvu)", (ids[sys.argv[2]], "clicked", GLib.Variant("i", 0), 0)))
