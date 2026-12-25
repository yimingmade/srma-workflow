"""Serve Cell Verify Team Copy on this computer only (127.0.0.1) and open it in the default browser.

Usage: python serve_cell_verify.py <cell-verify-team-copy folder>
For computers without the Claude desktop app. In the browser, Cell Verify opens a project with
"Pick a folder" (read-only session; Save downloads your corrections). Close the window to stop.
"""
import functools, http.server, socket, sys, threading, webbrowser
from pathlib import Path


def main(folder: Path) -> int:
    if not (folder / "index.html").is_file():
        print(f"Cell Verify not found in {folder}")
        return 1
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(folder))
    handler.log_message = lambda *a, **k: None
    with socket.socket() as s:  # a free port, so two copies never clash
        s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    url = f"http://127.0.0.1:{port}/index.html"
    print(f"Cell Verify is running at {url}\nClose this window (or press Ctrl-C) to stop it.")
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "cell-verify-team-copy"))
