"""Windows notification-area icon (ctypes, standard library only). On other systems available() is False.

    t = Tray(get_status, on_open, on_stop_sharing, on_quit); t.start(); t.update(); t.stop()
get_status() returns the /api/status dict. Green icon = this computer only, orange = open to the network.
Left click = open the app. Right click = menu: Open, Stop sharing (only while the network is open), Quit.
"""
import ctypes
import sys
import threading

# plain C types, so that structure sizes can be checked on any system (pointers are 8 bytes on 64-bit)
_HANDLE = ctypes.c_void_p
_UINT, _DWORD, _INT, _LONG = ctypes.c_uint, ctypes.c_uint32, ctypes.c_int, ctypes.c_int32
_WPARAM, _LPARAM, _LRESULT = ctypes.c_size_t, ctypes.c_ssize_t, ctypes.c_ssize_t
_WCHAR16 = ctypes.c_uint16            # a Windows WCHAR is 16 bit (c_wchar is 32 bit on Linux)

WM_NULL, WM_DESTROY, WM_CLOSE, WM_COMMAND = 0x0000, 0x0002, 0x0010, 0x0111
WM_LBUTTONUP, WM_RBUTTONUP, WM_CONTEXTMENU, WM_APP = 0x0202, 0x0205, 0x007B, 0x8000
WM_TRAY, WM_REFRESH = WM_APP + 1, WM_APP + 2
NIM_ADD, NIM_MODIFY, NIM_DELETE = 0, 1, 2
NIF_MESSAGE, NIF_ICON, NIF_TIP = 1, 2, 4
TPM_RIGHTBUTTON, TPM_RETURNCMD, TPM_BOTTOMALIGN = 0x0002, 0x0100, 0x0020
MF_STRING, MF_SEPARATOR = 0, 0x800
ID_OPEN, ID_STOP, ID_QUIT = 1, 2, 3
LANG_HEBREW = 0x0D

TEXTS = {
    "en": {"open": "Open FlowChartCreation", "stop": "Stop sharing", "quit": "Quit",
           "local": "This computer only", "net": "Open to the network"},
    "he": {"open": "פתח את FlowChartCreation", "stop": "הפסק שיתוף", "quit": "יציאה",
           "local": "המחשב הזה בלבד", "net": "פתוח לרשת"},
}


class NOTIFYICONDATAW(ctypes.Structure):
    _fields_ = [("cbSize", _DWORD), ("hWnd", _HANDLE), ("uID", _UINT), ("uFlags", _UINT), ("uCallbackMessage", _UINT),
                ("hIcon", _HANDLE), ("szTip", _WCHAR16 * 128), ("dwState", _DWORD), ("dwStateMask", _DWORD),
                ("szInfo", _WCHAR16 * 256), ("uTimeout", _UINT), ("szInfoTitle", _WCHAR16 * 64), ("dwInfoFlags", _DWORD),
                ("guidItem", ctypes.c_ubyte * 16), ("hBalloonIcon", _HANDLE)]


_WNDPROC = None


def _wndproc_type():
    global _WNDPROC
    if _WNDPROC is None:
        _WNDPROC = ctypes.WINFUNCTYPE(_LRESULT, _HANDLE, _UINT, _WPARAM, _LPARAM)
    return _WNDPROC


class WNDCLASSW(ctypes.Structure):
    pass


def _define_wndclass():
    if getattr(WNDCLASSW, "_fields_", None):
        return
    WNDCLASSW._fields_ = [("style", _UINT), ("lpfnWndProc", _wndproc_type()), ("cbClsExtra", _INT), ("cbWndExtra", _INT),
                          ("hInstance", _HANDLE), ("hIcon", _HANDLE), ("hCursor", _HANDLE), ("hbrBackground", _HANDLE),
                          ("lpszMenuName", ctypes.c_wchar_p), ("lpszClassName", ctypes.c_wchar_p)]


class POINT(ctypes.Structure):
    _fields_ = [("x", _LONG), ("y", _LONG)]


class MSG(ctypes.Structure):
    _fields_ = [("hwnd", _HANDLE), ("message", _UINT), ("wParam", _WPARAM), ("lParam", _LPARAM), ("time", _DWORD), ("pt", POINT)]


class ICONINFO(ctypes.Structure):
    _fields_ = [("fIcon", _INT), ("xHotspot", _DWORD), ("yHotspot", _DWORD), ("hbmMask", _HANDLE), ("hbmColor", _HANDLE)]


def available():
    return sys.platform == "win32" and hasattr(ctypes, "windll")


def icon_pixels(rgb, size=32):
    """BGRA pixels (top row first) of a round coloured badge with a white flow-chart box in it."""
    r, g, b = rgb
    px = bytearray(size * size * 4)
    c, rad = (size - 1) / 2.0, size / 2.0 - 1
    for y in range(size):
        for x in range(size):
            d = ((x - c) ** 2 + (y - c) ** 2) ** 0.5
            i = (y * size + x) * 4
            if d <= rad:
                inner = abs(x - c) < size * 0.22 and abs(y - c) < size * 0.16
                col = (255, 255, 255) if inner else ((r * 3 // 4, g * 3 // 4, b * 3 // 4) if d > rad - 2 else (r, g, b))
                px[i:i + 4] = bytes((col[2], col[1], col[0], 255))
    return bytes(px)


def _api():
    """The Windows functions with exact 64-bit safe signatures."""
    u, g, k = ctypes.windll.user32, ctypes.windll.gdi32, ctypes.windll.kernel32
    H, W, S = _HANDLE, ctypes.c_wchar_p, ctypes.c_size_t
    pn = ctypes.POINTER

    def sig(f, res, *args):
        f.restype, f.argtypes = res, list(args)
    sig(u.DefWindowProcW, _LRESULT, H, _UINT, _WPARAM, _LPARAM)
    sig(u.RegisterClassW, ctypes.c_uint16, pn(WNDCLASSW))
    sig(u.UnregisterClassW, _INT, W, H)
    sig(u.CreateWindowExW, H, _DWORD, W, W, _DWORD, _INT, _INT, _INT, _INT, H, H, H, ctypes.c_void_p)
    sig(u.DestroyWindow, _INT, H)
    sig(u.PostMessageW, _INT, H, _UINT, _WPARAM, _LPARAM)
    sig(u.PostQuitMessage, None, _INT)
    sig(u.GetMessageW, _INT, pn(MSG), H, _UINT, _UINT)
    sig(u.TranslateMessage, _INT, pn(MSG))
    sig(u.DispatchMessageW, _LRESULT, pn(MSG))
    sig(u.RegisterWindowMessageW, _UINT, W)
    sig(u.CreatePopupMenu, H)
    sig(u.AppendMenuW, _INT, H, _UINT, S, W)
    sig(u.DestroyMenu, _INT, H)
    sig(u.GetCursorPos, _INT, pn(POINT))
    sig(u.SetForegroundWindow, _INT, H)
    sig(u.TrackPopupMenu, _INT, H, _UINT, _INT, _INT, _INT, H, ctypes.c_void_p)
    sig(u.CreateIconIndirect, H, pn(ICONINFO))
    sig(u.DestroyIcon, _INT, H)
    sig(u.LoadCursorW, H, H, ctypes.c_void_p)
    sig(g.CreateBitmap, H, _INT, _INT, _UINT, _UINT, ctypes.c_void_p)
    sig(g.DeleteObject, _INT, H)
    sig(k.GetModuleHandleW, H, W)
    sig(k.GetUserDefaultUILanguage, ctypes.c_uint16)
    sig(ctypes.windll.shell32.Shell_NotifyIconW, _INT, _DWORD, pn(NOTIFYICONDATAW))
    return u, g, k, ctypes.windll.shell32


def ui_language(api=None):
    try:
        k = (api or _api())[2]
        return "he" if (k.GetUserDefaultUILanguage() & 0x3FF) == LANG_HEBREW else "en"
    except Exception:
        return "en"


def tooltip_text(status, tx):
    st = status or {}
    if st.get("network"):
        urls = st.get("lan_urls") or []
        addr = st.get("name_url") or (urls[0] if urls else "")
        s = "FlowChartCreation - " + tx["net"] + ("\n" + addr if addr else "")
    else:
        s = "FlowChartCreation - " + tx["local"] + ("\n" + st["own_url"] if st.get("own_url") else "")
    return s[:127]


class Tray:
    def __init__(self, get_status, on_open, on_stop_sharing, on_quit):
        self.get_status, self.on_open, self.on_stop_sharing, self.on_quit = get_status, on_open, on_stop_sharing, on_quit
        self._thread = None
        self._ready = threading.Event()
        self._hwnd = None
        self._ok = False
        self._proc = None            # reference kept alive: Windows calls it from native code
        self._icons = {}
        self._added = False
        self._taskbar_msg = 0
        self._api = None
        self._tx = TEXTS["en"]

    # -- public
    def start(self):
        if not available() or self._thread:
            return False
        self._thread = threading.Thread(target=self._run, name="fcc-tray", daemon=True)
        self._thread.start()
        self._ready.wait(5)
        return self._ok

    def update(self):
        if self._ok and self._hwnd:
            self._api[0].PostMessageW(self._hwnd, WM_REFRESH, 0, 0)

    def stop(self):
        if self._ok and self._hwnd:
            self._api[0].PostMessageW(self._hwnd, WM_CLOSE, 0, 0)
            if self._thread and self._thread is not threading.current_thread():
                self._thread.join(3)
        self._ok = False

    # -- helpers (tray thread only)
    def _make_icon(self, rgb):
        u, g = self._api[0], self._api[1]
        px = (ctypes.c_ubyte * (32 * 32 * 4)).from_buffer_copy(icon_pixels(rgb))
        mask = (ctypes.c_ubyte * (32 * 4)).from_buffer_copy(bytes(32 * 4))      # 1 bit per pixel, 4 bytes a row, all 0 = opaque
        color = g.CreateBitmap(32, 32, 1, 32, ctypes.cast(px, ctypes.c_void_p))
        mbm = g.CreateBitmap(32, 32, 1, 1, ctypes.cast(mask, ctypes.c_void_p))
        ii = ICONINFO(1, 0, 0, mbm, color)
        h = u.CreateIconIndirect(ctypes.byref(ii))
        g.DeleteObject(color); g.DeleteObject(mbm)
        return h

    def _status(self):
        try:
            return self.get_status() or {}
        except Exception:
            return {}

    def _nid(self):
        st = self._status()
        n = NOTIFYICONDATAW()
        n.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        n.hWnd, n.uID, n.uFlags, n.uCallbackMessage = self._hwnd, 1, NIF_MESSAGE | NIF_ICON | NIF_TIP, WM_TRAY
        n.hIcon = self._icons["net" if st.get("network") else "local"]
        tip = tooltip_text(st, self._tx)
        for i, ch in enumerate(tip[:127]):
            n.szTip[i] = ord(ch) if ord(ch) < 0x10000 else 0x3F
        return n

    def _add_or_modify(self):
        s = self._api[3].Shell_NotifyIconW
        n = self._nid()
        if not self._added or not s(NIM_MODIFY, ctypes.byref(n)):
            self._added = bool(s(NIM_ADD, ctypes.byref(n)))

    def _menu(self):
        u = self._api[0]
        st = self._status()
        m = u.CreatePopupMenu()
        u.AppendMenuW(m, MF_STRING, ID_OPEN, self._tx["open"])
        if st.get("network"):
            u.AppendMenuW(m, MF_STRING, ID_STOP, self._tx["stop"])
        u.AppendMenuW(m, MF_SEPARATOR, 0, None)
        u.AppendMenuW(m, MF_STRING, ID_QUIT, self._tx["quit"])
        pt = POINT()
        u.GetCursorPos(ctypes.byref(pt))
        u.SetForegroundWindow(self._hwnd)         # needed or the menu does not close when clicking elsewhere
        cmd = u.TrackPopupMenu(m, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN, pt.x, pt.y, 0, self._hwnd, None)
        u.PostMessageW(self._hwnd, WM_NULL, 0, 0)
        u.DestroyMenu(m)
        if cmd == ID_OPEN: self._call(self.on_open)
        elif cmd == ID_STOP: self._call(self.on_stop_sharing)
        elif cmd == ID_QUIT: self._call(self.on_quit)

    def _call(self, fn):
        def run():
            try: fn()
            except Exception: pass
        threading.Thread(target=run, daemon=True).start()      # never block the message loop

    def _wndproc(self, hwnd, msg, wp, lp):
        u = self._api[0]
        try:
            if msg == WM_TRAY:
                ev = lp & 0xFFFF
                if ev == WM_LBUTTONUP: self._call(self.on_open)
                elif ev in (WM_RBUTTONUP, WM_CONTEXTMENU): self._menu()
                return 0
            if msg == WM_REFRESH:
                self._add_or_modify(); return 0
            if self._taskbar_msg and msg == self._taskbar_msg:    # Explorer restarted: the icon is gone
                self._added = False; self._add_or_modify(); return 0
            if msg == WM_CLOSE:
                u.DestroyWindow(hwnd); return 0
            if msg == WM_DESTROY:
                if self._added:
                    n = self._nid(); self._api[3].Shell_NotifyIconW(NIM_DELETE, ctypes.byref(n)); self._added = False
                u.PostQuitMessage(0); return 0
        except Exception:
            return 0
        return u.DefWindowProcW(hwnd, msg, wp, lp)

    def _run(self):
        try:
            self._api = _api()
            u, g, k, sh = self._api
            self._tx = TEXTS[ui_language(self._api)]
            self._icons = {"local": self._make_icon((46, 160, 67)), "net": self._make_icon((240, 140, 20))}
            self._taskbar_msg = u.RegisterWindowMessageW("TaskbarCreated")
            _define_wndclass()
            self._proc = _wndproc_type()(self._wndproc)
            hinst = k.GetModuleHandleW(None)
            cls = WNDCLASSW()
            cls.lpfnWndProc, cls.hInstance, cls.lpszClassName = self._proc, hinst, "FlowChartCreationTray"
            u.RegisterClassW(ctypes.byref(cls))
            self._hwnd = u.CreateWindowExW(0, "FlowChartCreationTray", "FlowChartCreation", 0, 0, 0, 0, 0, None, None, hinst, None)
            if not self._hwnd:
                self._ready.set(); return
            self._ok = True
            self._add_or_modify()
            self._ready.set()
            msg = MSG()
            while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                u.TranslateMessage(ctypes.byref(msg)); u.DispatchMessageW(ctypes.byref(msg))
        except Exception:
            pass
        finally:
            self._ok = False
            self._ready.set()
            try:
                for h in self._icons.values(): self._api[0].DestroyIcon(h)
                self._api[0].UnregisterClassW("FlowChartCreationTray", None)
            except Exception:
                pass
