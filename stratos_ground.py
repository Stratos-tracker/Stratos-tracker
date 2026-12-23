"""Ground services for the EFB's Ground page.

The page's format is Stratos's own (see snapshot()): it names no GSX ids or
states, so another source, such as an X-Plane ground crew plugin, can fill it.

The source here is GSX Pro in Microsoft Flight Simulator, over the Couatl
Remote API v2: JSON over a WebSocket that GSX serves on this PC only. The GSX
manual (GSX_manual_MSFS.pdf, from page 265) documents it as the replacement for
the older L: variables and menu numbers. It has its own connection and thread,
so a missing or broken GSX never reaches the simulator connection.

Standard library only, like the rest of the bridge.
"""

import configparser
import os
import threading
import time

DEFAULT_PORT = 8744
PROTOCOL = 1
RETRY_S = 3.0
ANSWER_S = 5.0

# GSX's service ids (manual, Appendix B), in the order of a turnaround.
SERVICES = (("Deboarding", "deboarding"), ("Refueling", "refuelling"), ("Catering", "catering"),
            ("Boarding", "boarding"), ("DeIce", "deice"), ("Departure", "pushback"))
# GSX's states (manual, Appendix A).
STATES = {"available": "available", "unavailable": "unavailable", "bypassed": "skipped", "requested": "requested",
          "performing": "active", "completing": "active", "completed": "done"}
KEPT = ("services", "menu", "menuShown", "message")
REFUSALS = {"gsx_not_running": "GSX is not ready.", "not_available": "GSX cannot do that now.",
            "disabled": "GSX does not offer that choice now."}


class GroundError(Exception):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


def gsx_port():
    """The port set in GSX, read on every connection so a change needs no restart."""
    parser = configparser.ConfigParser(strict=False, interpolation=None, allow_no_value=True)
    try:
        parser.read(os.path.join(os.environ.get("APPDATA", ""), "Virtuali", "CouatlAddons.ini"), encoding="utf-8-sig")
        return parser.getint("gsx", "remote_server_port", fallback=DEFAULT_PORT)
    except (configparser.Error, OSError, TypeError, ValueError):
        return DEFAULT_PORT


def _dict(value):
    return value if isinstance(value, dict) else {}


def _list(value):
    return value if isinstance(value, list) else []


def _text(value, limit=200):
    return value.strip()[:limit] if isinstance(value, str) else ""


def _progress(what, counts, done="done", unit="", hold=""):
    done, total = counts.get(done), counts.get("total")
    if any(isinstance(n, bool) or not isinstance(n, (int, float)) for n in (done, total)) or total <= 0:
        return []
    return [{"what": what, "hold": hold, "done": max(0, min(done, total)), "total": total, "unit": unit}]


def service_progress(service):
    """Passengers and cargo moved so far. GSX leaves these out while a service is idle."""
    detail, main = _dict(service.get("detail")), _dict(service.get("progress"))
    unit = _text(main.get("unit"), 12)
    rows = _progress("passengers", _dict(detail.get("pax")))
    if not rows and unit == "pax":
        rows = _progress("passengers", main, "current")
    cargo = []
    for hold in map(_dict, _list(detail.get("cargo"))):
        cargo += _progress("cargo", hold, unit=_text(hold.get("unit"), 12), hold=_text(hold.get("hold"), 12))
    if not cargo and unit in ("ULDs", "bags"):
        cargo = _progress("cargo", main, "current", unit)
    return rows + (cargo or _progress("cargo", {"done": detail.get("bagsPercent"), "total": 100}, unit="%"))


def service_row(own_id, service):
    progress = service_progress(service)
    # GSX's status text repeats the counts, so it is only for a service without any.
    text = "" if progress else ", ".join(filter(None, map(str.strip, _text(service.get("statusText"), 400).split("\n"))))
    return {
        "id": own_id,
        "state": STATES.get(service.get("state"), "unknown"),
        "canRequest": service.get("canTrigger") is True,
        "waiting": service.get("waiting") is True,
        "waitingFor": [_text(item) for item in _list(_dict(service.get("detail")).get("waitingFor")) if _text(item)],
        "operator": _text(service.get("operator"), 60),
        "text": text,
        "progress": progress,
    }


class GsxGround:
    """Keeps a copy of what GSX reports and passes requests to it.

    `connect(url)` opens a WebSocket with send, receive and close; `simulator()`
    names the simulator the bridge is reading ("MSFS", "X-Plane", ... or "").
    """

    def __init__(self, connect, simulator, log=lambda message: None):
        self.connect, self.simulator, self.log = connect, simulator, log
        self.lock = threading.Lock()
        self.link = "closed"      # closed, starting, ready or outdated
        self.data = {}
        self.outbox = []
        self.waiting = {}
        self.sent = 0

    # ── the connection, on its own thread ───────────────────────────
    def run(self):
        while True:
            if self.simulator() == "MSFS":
                try:
                    self.session()
                except Exception as exc:    # not running, closed, or an answer that makes no sense
                    if self.link in ("starting", "ready"):
                        self.log("GSX disconnected: %s" % exc)
                self.drop()
            time.sleep(RETRY_S)

    def session(self):
        socket = self.connect("ws://127.0.0.1:%d/" % gsx_port())
        try:
            socket.send({"type": "subscribe", "channels": ["state"]})
            while self.simulator() == "MSFS" and self.link != "outdated":
                for message in socket.receive(0.2):
                    self.handle(_dict(message))
                with self.lock:
                    outgoing, self.outbox = self.outbox, []
                for command in outgoing:
                    socket.send(command)
        finally:
            socket.close()

    def drop(self):
        """Forget everything: a request must never reach GSX after a reconnection."""
        with self.lock:
            if self.link != "outdated" or self.simulator() != "MSFS":
                self.link = "closed"
            self.data, self.outbox = {}, []
            for waiter in self.waiting.values():
                waiter["error"] = {"code": "gsx_not_running"}
                waiter["done"].set()

    def handle(self, message):
        kind = message.get("type")
        with self.lock:
            if kind == "hello":
                if message.get("protocol", PROTOCOL) != PROTOCOL:
                    self.link = "outdated"
                    return
                self.link = "ready" if message.get("gsxRunning") is True else "starting"
            elif kind == "event" and message.get("topic") == "engine":
                self.link = "ready" if message.get("gsxRunning") is True else "starting"
            elif kind == "snapshot":
                self.data = {key: message.get(key) for key in KEPT}
            elif kind == "patch" and str(message.get("path"))[1:] in KEPT:
                self.data[message["path"][1:]] = message.get("value")
            elif kind == "result" and message.get("id") in self.waiting:
                waiter = self.waiting[message["id"]]
                waiter["error"] = None if message.get("ok") is True else _dict(message.get("error"))
                waiter["done"].set()

    # ── what the page reads and asks ────────────────────────────────
    def snapshot(self):
        """The Ground page's whole input.

        status: no-sim, wrong-sim, offline, outdated, starting or ready.
        state: available, unavailable, skipped, requested, active, done or unknown.
        """
        simulator = self.simulator()
        with self.lock:
            status = ("no-sim" if not simulator else "wrong-sim" if simulator != "MSFS"
                      else {"closed": "offline"}.get(self.link, self.link))
            data = self.data if status == "ready" else {}
            known = {service.get("id"): service for service in map(_dict, _list(data.get("services")))}
            message = _dict(data.get("message"))
            return {
                "provider": "GSX", "simulator": simulator, "status": status,
                "services": [service_row(own, known[gsx]) for gsx, own in SERVICES if gsx in known],
                "question": self._question(data),
                "message": _text(message.get("text"), 300) if message.get("visible") is True else "",
            }

    @staticmethod
    def _question(data):
        menu = _dict(data.get("menu"))
        entries = _list(menu.get("entries"))
        if data.get("menuShown") is not True or not entries:
            return None
        disabled = _list(menu.get("disabled"))
        return {"title": _text(menu.get("title")), "subtitle": _text(menu.get("subtitle")),
                "options": [{"text": _text(entry), "disabled": index < len(disabled) and disabled[index] is True}
                            for index, entry in enumerate(entries)]}

    def request(self, own_id):
        name = {own: gsx for gsx, own in SERVICES}.get(own_id if isinstance(own_id, str) else "")
        if not name:
            raise GroundError("Stratos does not know that ground service.", 400)
        row = next((row for row in self.snapshot()["services"] if row["id"] == own_id), None)
        if not row or not row["canRequest"]:
            raise GroundError("GSX cannot do that now.")
        return self._command("service.trigger", {"service": name})

    def answer(self, index, text):
        """Pick a line of GSX's menu. Its lines move, so the wording the pilot saw must still be there."""
        question = self.snapshot()["question"]
        options = question["options"] if question else []
        if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(options) or options[index]["text"] != text:
            raise GroundError("The GSX menu has changed. Choose again.")
        return self._command("menu.pick", {"index": index})

    def _command(self, verb, args):
        waiter = {"done": threading.Event(), "error": None}
        with self.lock:
            if self.link != "ready":
                raise GroundError(REFUSALS["gsx_not_running"])
            self.sent += 1
            key = "stratos-%d" % self.sent
            self.waiting[key] = waiter
            self.outbox.append({"type": "command", "id": key, "verb": verb, "args": args})
        answered = waiter["done"].wait(ANSWER_S)
        with self.lock:
            del self.waiting[key]
            self.outbox = [command for command in self.outbox if command["id"] != key]
        if not answered:
            raise GroundError("GSX did not answer.", 504)
        if waiter["error"] is not None:
            raise GroundError(REFUSALS.get(waiter["error"].get("code"), "GSX refused that."))
        return self.snapshot()
