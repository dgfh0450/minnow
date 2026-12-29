"""minnow-app을 띄워 WebView2 디버그 포트로 조작하고 캡처한다 (Windows 전용 시험 도구).

사용법: python cdp.py <minnow-app.exe> <시나리오.py>
시나리오에서 쓸 수 있는 것: js(식), shot(파일), key(이름, ctrl=, shift=, alt=), text(글), click(선택자 또는 (x, y)), drag((x,y),(x,y)), wait(초), pid
"""
import base64, json, os, socket, struct, subprocess, sys, time, urllib.request
PORT = int(os.environ.get("PORT", 9333))
env = {k: v for k, v in os.environ.items() if k == "CLAUDE_CONFIG_DIR" or not k.startswith(("ORCA_", "CLAUDE"))}
env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={PORT}"
# 쓰고 있는 앱과 설정, 브라우저 프로세스가 섞이지 않게 한다.
env["WEBVIEW2_USER_DATA_FOLDER"] = os.path.join(os.environ.get("OUT", os.getcwd()), "webview")
app = subprocess.Popen([os.path.abspath(sys.argv[1])], env=env)
pid = app.pid

class Ws:
    def __init__(self, url):
        host, path = url[5:].split("/", 1)
        self.s = socket.create_connection(host.split(":"), 20)
        self.s.sendall(f"GET /{path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
        self.b = b""
        while b"\r\n\r\n" not in self.b: self.b += self.s.recv(4096)
        self.b = self.b.split(b"\r\n\r\n", 1)[1]
        self.n = 0
    def need(self, n):
        while len(self.b) < n: self.b += self.s.recv(1 << 20)
        r, self.b = self.b[:n], self.b[n:]
        return r
    def recv(self):
        out = b""
        while True:
            a, l = self.need(2)
            l &= 127
            if l == 126: l = struct.unpack(">H", self.need(2))[0]
            elif l == 127: l = struct.unpack(">Q", self.need(8))[0]
            out += self.need(l)
            if a & 128: return json.loads(out)
    def call(self, method, **params):
        self.n += 1
        d = json.dumps({"id": self.n, "method": method, "params": params}).encode()
        m = os.urandom(4)
        h = bytes([129, 128 | len(d)]) if len(d) < 126 else bytes([129, 254]) + struct.pack(">H", len(d)) if len(d) < 65536 else bytes([129, 255]) + struct.pack(">Q", len(d))
        self.s.sendall(h + m + bytes(c ^ m[i % 4] for i, c in enumerate(d)))
        while True:
            r = self.recv()
            if r.get("method") in ("Runtime.exceptionThrown", "Runtime.consoleAPICalled"): print("콘솔:", json.dumps(r["params"], ensure_ascii=False)[:600])
            if r.get("id") == self.n:
                if "error" in r: raise RuntimeError(r["error"])
                return r["result"]

def wait(s): time.sleep(s)
def js(code):
    r = ws.call("Runtime.evaluate", expression=code, awaitPromise=True, returnByValue=True)
    if "exceptionDetails" in r: raise RuntimeError(json.dumps(r["exceptionDetails"], ensure_ascii=False)[:800])
    return r["result"].get("value")
def shot(path):
    open(path, "wb").write(base64.b64decode(ws.call("Page.captureScreenshot", format="png")["data"]))
CODES = {"Enter": 13, "Escape": 27, "Tab": 9, "Backspace": 8, "ArrowUp": 38, "ArrowDown": 40, "ArrowLeft": 37, "ArrowRight": 39}
def key(k, ctrl=False, shift=False, alt=False):
    m = alt * 1 + ctrl * 2 + shift * 8
    vk = CODES.get(k) or ord(k.upper())
    code = k if k in CODES else f"Digit{k}" if k.isdigit() else f"Key{k.upper()}"
    p = dict(modifiers=m, key=k.upper() if shift and len(k) == 1 else k, code=code, windowsVirtualKeyCode=vk)
    ws.call("Input.dispatchKeyEvent", type="rawKeyDown", **p)
    ws.call("Input.dispatchKeyEvent", type="keyUp", **p)
def text(t): ws.call("Input.insertText", text=t)
def mouse(kind, x, y, button="left", **k): ws.call("Input.dispatchMouseEvent", type=kind, x=x, y=y, button=button, clickCount=k.pop("clickCount", 1), **k)
def at(sel):
    p = js(f"(()=>{{const e=document.querySelector({json.dumps(sel)});if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
    if not p: raise RuntimeError(f"{sel} 없음")
    return p
def click(where, button="left"):
    x, y = at(where) if isinstance(where, str) else where
    mouse("mouseMoved", x, y, "none"); mouse("mousePressed", x, y, button); mouse("mouseReleased", x, y, button)
def drag(a, b):
    mouse("mouseMoved", *a, "none"); mouse("mousePressed", *a)
    for i in range(1, 6): mouse("mouseMoved", a[0] + (b[0] - a[0]) * i / 5, a[1] + (b[1] - a[1]) * i / 5, buttons=1)
    mouse("mouseReleased", *b)

try:
    for _ in range(100):
        try:
            pages = [p for p in json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json", timeout=2)) if p["type"] == "page"]
            if pages: break
        except OSError: pass
        time.sleep(0.1)
    ws = Ws(pages[0]["webSocketDebuggerUrl"])
    ws.call("Runtime.enable"); ws.call("Page.enable")
    wait(1.5)
    exec(compile(open(sys.argv[2], encoding="utf-8").read(), sys.argv[2], "exec"))
finally:
    app.terminate()
