"""보험 분석 앱 로컬 서버.

- 앱 파일을 제공하고, 같은 Wi-Fi의 휴대폰에서도 접속할 수 있게 0.0.0.0에 엽니다.
- PUT /api/terms, /api/cases 로 받은 데이터를 data/*.json 에 저장합니다 (저장 전 data/backup 에 백업).
- data/*.json 은 캐시하지 않으므로, 파일을 직접 고쳐도 열린 화면이 30초 안에 새 내용을 표시합니다.

사용: python server.py [--port 8000] [--root 폴더]
"""
import argparse, datetime, json, os, socket, sys, tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

FILES = {"/api/terms": ("terms.json", "products"), "/api/cases": ("cases.json", "cases")}
MAX_BODY = 20 * 1024 * 1024
# 안드로이드 앱(WebView)의 출처. 이 출처에서 오는 요청만 교차 출처로 허용합니다.
APP_ORIGINS = {"https://appassets.androidplatform.net"}
KEEP_BACKUPS = 30


def now_iso():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def validate(key, items, company_ids):
    if not isinstance(items, list):
        return [f"{key} 배열이 필요합니다"]
    errs, ids = [], set()
    for x in items:
        if not isinstance(x, dict) or not x.get("id"):
            errs.append("id 없는 항목"); continue
        if x["id"] in ids:
            errs.append(f"중복 id: {x['id']}")
        ids.add(x["id"])
        if x.get("company") not in company_ids:
            errs.append(f"{x['id']}: 알 수 없는 보험사")
        if key == "products" and not x.get("name"):
            errs.append(f"{x['id']}: 상품명 없음")
        if key == "cases" and not x.get("title"):
            errs.append(f"{x['id']}: 제목 없음")
    return errs[:5]


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      ".webmanifest": "application/manifest+json", ".json": "application/json; charset=utf-8",
                      ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
                      ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml"}

    def log_message(self, fmt, *args):
        if self.command != "GET":
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def end_headers(self):
        origin = self.headers.get("Origin") if hasattr(self, "headers") and self.headers else None
        if origin in APP_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        p = self.path.split("?")[0]
        if p.startswith("/data/") or p.startswith("/api/") or p in ("/", "/index.html", "/sw.js"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/api/status":
            return self.send_json(200, {"ok": True, "mode": "server", "time": now_iso()})
        return super().do_GET()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        return self.do_PUT()

    def do_PUT(self):
        path = self.path.split("?")[0]
        if path not in FILES:
            return self.send_json(404, {"ok": False, "error": "없는 주소"})
        fname, key = FILES[path]
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > MAX_BODY:
                return self.send_json(413, {"ok": False, "error": "본문 크기 오류"})
            body = json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            return self.send_json(400, {"ok": False, "error": f"JSON 오류: {e}"})
        data_dir = os.path.join(self.directory, "data")
        with open(os.path.join(data_dir, "companies.json"), encoding="utf-8") as f:
            company_ids = {c["id"] for c in json.load(f)["companies"]}
        items = body.get(key) if isinstance(body, dict) else None
        errs = validate(key, items, company_ids)
        if errs:
            return self.send_json(422, {"ok": False, "error": ", ".join(errs)})
        target = os.path.join(data_dir, fname)
        # 백업
        bdir = os.path.join(data_dir, "backup")
        os.makedirs(bdir, exist_ok=True)
        if os.path.exists(target):
            stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            with open(target, "rb") as src, open(os.path.join(bdir, f"{fname[:-5]}-{stamp}.json"), "wb") as dst:
                dst.write(src.read())
            olds = sorted(x for x in os.listdir(bdir) if x.startswith(fname[:-5] + "-"))
            for x in olds[:-KEEP_BACKUPS]:
                os.remove(os.path.join(bdir, x))
        meta = body.get("meta") if isinstance(body.get("meta"), dict) else {}
        meta["updatedAt"] = now_iso()
        out = {"meta": meta, key: items}
        fd, tmp = tempfile.mkstemp(dir=data_dir, suffix=".tmp")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, indent=1)
        os.replace(tmp, target)
        # 두 파일의 meta.updatedAt 을 맞춰 둠 (화면의 '데이터 기준' 시각)
        return self.send_json(200, {"ok": True, "updatedAt": meta["updatedAt"], "count": len(items)})


def lan_ips():
    try:
        return sorted({ip for ip in socket.gethostbyname_ex(socket.gethostname())[2] if not ip.startswith("127.")})
    except OSError:
        return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--root", default=os.path.dirname(os.path.abspath(__file__)))
    a = ap.parse_args()
    root = os.path.abspath(a.root)
    handler = lambda *x, **k: Handler(*x, directory=root, **k)  # noqa: E731
    srv = ThreadingHTTPServer(("0.0.0.0", a.port), handler)
    print("보험 분석 서버 실행 중 (끄려면 Ctrl+C)")
    print(f"  PC에서:      http://localhost:{a.port}")
    for ip in lan_ips():
        print(f"  휴대폰에서:  http://{ip}:{a.port}  (같은 Wi-Fi)")
    sys.stdout.flush()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
