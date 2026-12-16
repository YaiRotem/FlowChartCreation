"""Tiny mDNS responder (RFC 6762) that publishes one A record, e.g. flowchartonlineviewer.local.
Python 3.8+, standard library only. Used by server.py; the server runs without it.

    r = Responder(name="flowchartonlineviewer", addresses=lambda: ["192.168.1.20"])
    full = r.start()      # "flowchartonlineviewer.local", "...-2.local" when taken, None if multicast is impossible
    r.stop()              # sends a goodbye (TTL 0)
"""
import random
import socket
import struct
import threading
import time

MDNS_GROUP = "224.0.0.251"
MDNS_PORT = 5353
TTL = 120
T_A, T_ANY, CLASS_IN = 1, 255, 1
MAX_NAME_TRIES = 20


# ---------------------------------------------------------------- packet helpers
def encode_name(name):
    out = b""
    for label in name.strip(".").split("."):
        b = label.encode("utf-8")[:63]
        out += bytes([len(b)]) + b
    return out + b"\0"


def read_name(data, pos):
    """Return (lowercase dotted name, position after the name in the original place). Raises ValueError when malformed."""
    labels, end, jumps, total = [], None, 0, 0
    while True:
        if pos >= len(data):
            raise ValueError("truncated")
        n = data[pos]
        if n == 0:
            pos += 1
            break
        if n & 0xC0 == 0xC0:
            if pos + 1 >= len(data):
                raise ValueError("truncated")
            ptr = ((n & 0x3F) << 8) | data[pos + 1]
            if end is None:
                end = pos + 2
            jumps += 1
            if jumps > 20 or ptr >= pos:      # pointers must go backwards: no loops
                raise ValueError("bad pointer")
            pos = ptr
            continue
        if n & 0xC0:
            raise ValueError("bad label")
        if pos + 1 + n > len(data):
            raise ValueError("truncated")
        total += n + 1
        if total > 255:
            raise ValueError("name too long")
        labels.append(data[pos + 1:pos + 1 + n].decode("utf-8", "replace").lower())
        pos += 1 + n
    return ".".join(labels), (pos if end is None else end)


def parse_packet(data):
    """-> dict(id, flags, questions=[(name,type,class,qu)], answers=[(name,type,class,ttl,rdata)], authority=[...]) or None."""
    try:
        if len(data) < 12:
            return None
        pid, flags, qd, an, ns, ar = struct.unpack("!6H", data[:12])
        if qd + an + ns + ar > 400:
            return None
        pos, qs, rrs = 12, [], []
        for _ in range(qd):
            name, pos = read_name(data, pos)
            if pos + 4 > len(data):
                return None
            t, c = struct.unpack("!HH", data[pos:pos + 4]); pos += 4
            qs.append((name, t, c & 0x7FFF, bool(c & 0x8000)))
        for _ in range(an + ns + ar):
            name, pos = read_name(data, pos)
            if pos + 10 > len(data):
                return None
            t, c, ttl, ln = struct.unpack("!HHIH", data[pos:pos + 10]); pos += 10
            if pos + ln > len(data):
                return None
            rrs.append((name, t, c & 0x7FFF, ttl, data[pos:pos + ln])); pos += ln
        return {"id": pid, "flags": flags, "questions": qs, "answers": rrs[:an], "authority": rrs[an:an + ns], "additional": rrs[an + ns:]}
    except (ValueError, struct.error, IndexError):
        return None


def a_record(name, ip, ttl=TTL, flush=True):
    return encode_name(name) + struct.pack("!HHIH", T_A, (0x8000 if flush else 0) | CLASS_IN, ttl, 4) + socket.inet_aton(ip)


def build_response(name, ip, ttl=TTL, pid=0, question=None, flush=True):
    head = struct.pack("!6H", pid, 0x8400, 1 if question else 0, 1, 0, 0)
    q = b""
    if question:
        q = encode_name(question[0]) + struct.pack("!HH", question[1], CLASS_IN)
    return head + q + a_record(name, ip, ttl, flush)


def build_probe(name, ip):
    head = struct.pack("!6H", 0, 0, 1, 0, 1, 0)
    q = encode_name(name) + struct.pack("!HH", T_ANY, 0x8000 | CLASS_IN)
    return head + q + a_record(name, ip, TTL, flush=False)


# ---------------------------------------------------------------- responder
class Responder:
    def __init__(self, name="flowchartonlineviewer", addresses=None, port=MDNS_PORT, group=MDNS_GROUP):
        self.base = (name or "flowchartonlineviewer").lower()
        self._addresses = addresses or (lambda: [])
        self.port, self.group = port, group
        self.full = None
        self._sock = None
        self._joined = set()
        self._stop = threading.Event()
        self._thread = None
        self._lock = threading.Lock()
        self._conflict = False
        self._probing = False

    # -- sockets
    def _open(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        if hasattr(socket, "SO_REUSEPORT"):
            try: s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
            except OSError: pass
        try: s.setsockopt(socket.IPPROTO_IP, 49, 0)       # Linux IP_MULTICAST_ALL off: only groups joined here
        except OSError: pass
        s.bind(("", self.port))
        s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)
        s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
        s.settimeout(0.2)
        return s

    def _lan(self):
        try:
            out = []
            for a in self._addresses() or []:
                try: socket.inet_aton(a)
                except OSError: continue
                if a not in out: out.append(a)
            return out
        except Exception:
            return []

    def _sync_membership(self):
        want = set(self._lan())
        for a in list(self._joined - want):
            try: self._sock.setsockopt(socket.IPPROTO_IP, socket.IP_DROP_MEMBERSHIP, socket.inet_aton(self.group) + socket.inet_aton(a))
            except OSError: pass
            self._joined.discard(a)
        for a in want - self._joined:
            try:
                self._sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(self.group) + socket.inet_aton(a))
                self._joined.add(a)
            except OSError:
                pass
        return sorted(self._joined)

    def _send(self, data, iface_ip, dest):
        with self._lock:
            try:
                if dest[0] == self.group:
                    self._sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(iface_ip))
                self._sock.sendto(data, dest)
            except OSError:
                pass

    # -- lifecycle
    def start(self):
        try:
            self._sock = self._open()
        except OSError:
            self._sock = None
            return None
        ips = self._sync_membership()
        if not ips:
            self._close(); return None
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="fcc-mdns", daemon=True)
        self._thread.start()
        for n in range(1, MAX_NAME_TRIES + 1):
            cand = self.base + ("" if n == 1 else "-%d" % n) + ".local"
            if self._probe(cand, ips):
                self.full = cand
                break
        else:
            self.stop(); return None
        self._announce()
        threading.Thread(target=self._announce_again, daemon=True).start()
        return self.full

    def _probe(self, cand, ips):
        self._conflict, self._probing, self._probe_name = False, True, cand
        try:
            time.sleep(random.uniform(0, 0.25))
            for _ in range(3):
                for ip in ips:
                    self._send(build_probe(cand, ip), ip, (self.group, self.port))
                end = time.time() + 0.25
                while time.time() < end and not self._conflict:
                    time.sleep(0.02)
                if self._conflict:
                    return False
            return True
        finally:
            self._probing = False

    def _announce(self, ttl=TTL):
        for ip in self._joined_list():
            self._send(build_response(self.full, ip, ttl), ip, (self.group, self.port))

    def _announce_again(self):
        if not self._stop.wait(1.0):
            self._announce()

    def _joined_list(self):
        return sorted(self._joined)

    def stop(self):
        if self._sock is None:
            return
        try:
            if self.full:
                for _ in range(2):
                    self._announce(0)
        except Exception:
            pass
        self._stop.set()
        if self._thread and self._thread is not threading.current_thread():
            self._thread.join(2)
        self._close()
        self.full = None

    def _close(self):
        try: self._sock.close()
        except Exception: pass
        self._sock = None; self._joined = set()

    # -- receive loop
    def _run(self):
        last = time.time()
        while not self._stop.is_set():
            if time.time() - last > 15:
                last = time.time()
                try: self._sync_membership()
                except Exception: pass
            try:
                data, src = self._sock.recvfrom(9000)
            except socket.timeout:
                continue
            except OSError:
                if self._stop.is_set(): return
                time.sleep(0.2); continue
            try:
                self._handle(data, src)
            except Exception:
                pass

    def _iface_for(self, peer_ip):
        """The own LAN address the OS would use to reach this peer (None if none of ours)."""
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect((peer_ip, 9))
            mine = s.getsockname()[0]
        except OSError:
            return None
        finally:
            s.close()
        return mine if mine in self._joined else None

    def _handle(self, data, src):
        pkt = parse_packet(data)
        if not pkt:
            return
        is_response = bool(pkt["flags"] & 0x8000)
        target = self._probe_name if self._probing else self.full
        if is_response:
            if self._probing:
                mine = set(self._joined)
                for name, t, _c, _ttl, rd in pkt["answers"]:
                    if name == target and t == T_A and len(rd) == 4 and socket.inet_ntoa(rd) not in mine:
                        self._conflict = True
            return
        if self._probing:
            # simultaneous probe by another host for the same name: lexicographically later data wins
            if any(q[0] == target for q in pkt["questions"]) and pkt["authority"]:
                ours = sorted(socket.inet_aton(a) for a in self._joined)
                for name, t, _c, _ttl, rd in pkt["authority"]:
                    if name == target and t == T_A and rd not in ours and ours and rd > ours[0]:
                        self._conflict = True
            return
        if not self.full or (pkt["flags"] >> 11) & 0xF:      # not a standard query
            return
        want = [q for q in pkt["questions"] if q[0] == self.full and q[1] in (T_A, T_ANY) and q[2] in (CLASS_IN, 255)]
        if not want:
            return
        legacy = src[1] != MDNS_PORT
        if legacy and len(pkt["questions"]) != 1:
            return
        peer = src[0]
        iface = self._iface_for(peer)
        if not iface:
            return                                             # not reachable through a LAN address of ours
        # known-answer suppression
        for name, t, _c, ttl, rd in pkt["answers"]:
            if name == self.full and t == T_A and rd == socket.inet_aton(iface) and ttl >= TTL // 2:
                return
        q = want[0]
        if legacy:
            self._send(build_response(self.full, iface, 10, pkt["id"], (self.full, q[1]), flush=False), iface, src)
        elif q[3]:
            self._send(build_response(self.full, iface), iface, src)
        else:
            self._send(build_response(self.full, iface), iface, (self.group, self.port))
