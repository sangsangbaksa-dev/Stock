#!/usr/bin/env python3
"""Stock Desk local Python auto-approver.

Polls the local Stock Desk HTTP server (127.0.0.1 only) using the per-installation
secret token in <state_root>/auto-approve.json. Only during an active daily passkey
authorization, it submits eligible scheduled batches through POST /api/auto-approve, preserving all
existing risk limits, quote freshness checks, duplicate guards, and Emergency Stop.

Uses only the Python standard library (zero external dependencies).
"""

from __future__ import annotations

import argparse
import ctypes
import datetime as dt
import http.client
import json
import logging
import os
import signal
import sys
import time
from pathlib import Path
from typing import Any

DEFAULT_LIVE_PORT = 31847
DEFAULT_DEMO_PORT = 31848
AUTO_APPROVE_FILE = "auto-approve.json"
PID_FILE = "auto-approver.pid"
LOG_FILE = "auto-approver.log"


def default_state_root(demo: bool) -> Path:
    if demo and os.environ.get("STOCK_DESK_DEMO_ROOT"):
        return Path(os.environ["STOCK_DESK_DEMO_ROOT"])
    base = Path.home() / ".market-desk-private"
    return base / ("desk-app-demo" if demo else "desk-app")


def load_config(root: Path) -> dict[str, Any] | None:
    cfg_path = root / AUTO_APPROVE_FILE
    if not cfg_path.is_file():
        return None
    try:
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not isinstance(data.get("token"), str) or len(data["token"]) < 32:
            return None
        return data
    except Exception:
        return None


def set_enabled(root: Path, enabled: bool) -> bool:
    cfg_path = root / AUTO_APPROVE_FILE
    cfg = load_config(root)
    if cfg is None:
        return False
    cfg["enabled"] = bool(enabled)
    cfg["updatedAt"] = dt.datetime.now(dt.timezone.utc).isoformat()
    tmp = cfg_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    os.replace(tmp, cfg_path)
    return True


def is_pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        handle = ctypes.windll.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            if ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return code.value == STILL_ACTIVE
            return False
        finally:
            ctypes.windll.kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def acquire_pid_lock(root: Path) -> Path | None:
    root.mkdir(parents=True, exist_ok=True)
    pid_path = root / PID_FILE
    if pid_path.is_file():
        try:
            old_pid = int(pid_path.read_text(encoding="utf-8").strip())
            if old_pid != os.getpid() and is_pid_alive(old_pid):
                return None
        except Exception:
            pass
    pid_path.write_text(str(os.getpid()), encoding="utf-8")
    return pid_path


def release_pid_lock(pid_path: Path | None) -> None:
    if not pid_path:
        return
    try:
        if pid_path.is_file() and pid_path.read_text(encoding="utf-8").strip() == str(os.getpid()):
            pid_path.unlink(missing_ok=True)
    except Exception:
        pass


def setup_logger(root: Path, quiet: bool = False) -> logging.Logger:
    root.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("stock_desk_auto_approver")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", datefmt="%Y-%m-%d %H:%M:%S")
    try:
        fh = logging.FileHandler(root / LOG_FILE, encoding="utf-8")
        fh.setFormatter(fmt)
        logger.addHandler(fh)
    except Exception:
        pass
    if not quiet and sys.stdout is not None:
        sh = logging.StreamHandler(sys.stdout)
        sh.setFormatter(fmt)
        logger.addHandler(sh)
    return logger


def api_request(
    port: int,
    path: str,
    token: str,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    timeout: float = 15.0,
    watching: bool = False,
) -> tuple[int, dict[str, Any]]:
    # Connect directly to loopback. Never forward the local token to a proxy or redirect.
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Host": f"localhost:{port}",
        "X-Auto-Approve-Token": token,
    }
    if watching:
        headers["X-Stock-Watcher"] = "active"
    if data is not None:
        headers["Content-Type"] = "application/json"
    try:
        conn.request(method, path, body=data, headers=headers)
        with conn.getresponse() as resp:
            body = json.loads(resp.read().decode("utf-8"))
            if not isinstance(body, dict):
                raise ValueError("Invalid Stock Desk response")
            return resp.status, body
    finally:
        conn.close()


def batch_key(batch: dict[str, Any]) -> str:
    items = batch.get("items") or []
    ids = ",".join(str(item.get("id", "")) for item in items)
    return f"{batch.get('day', '')}|{batch.get('at', '')}|{ids}"


def is_expired(iso_str: str | None, *, reference: str | None = None) -> bool:
    if not isinstance(iso_str, str):
        return True
    try:
        ts = dt.datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        now = (dt.datetime.now(dt.timezone.utc) if reference is None
               else dt.datetime.fromisoformat(reference.replace("Z", "+00:00")))
        return ts.tzinfo is None or now.tzinfo is None or now >= ts
    except (ValueError, AttributeError):
        return True


def summarize_batch(batch: dict[str, Any]) -> str:
    items = batch.get("items") or []
    parts = []
    for it in items:
        side = "BUY" if it.get("side") == "buy" else "SELL"
        parts.append(f"{side} {it.get('name', it.get('symbol'))} {it.get('shares')}주 @{it.get('limitPrice')}")
    return f"{len(items)}건 [" + ", ".join(parts) + "]"


def poll_once(
    port: int,
    root: Path,
    processed: set[str],
    logger: logging.Logger,
    dry_run: bool = False,
    demo_only: bool = False,
    watching: bool = False,
) -> dict[str, Any]:
    cfg = load_config(root)
    if cfg is None:
        return {"status": "no_config"}
    if cfg.get("enabled") is not True:
        return {"status": "disabled"}

    token = cfg["token"]
    try:
        status, data = api_request(port, "/api/auto-snapshot", token, method="GET", timeout=8.0,
                                   watching=watching and not dry_run)
    except (http.client.HTTPException, OSError, ValueError):
        return {"status": "offline"}

    if status != 200 or data.get("ok") is not True:
        code = (data.get("error") or {}).get("code", status)
        logger.warning("Snapshot refused (status=%s, code=%s)", status, code)
        return {"status": "auth_error", "http_status": status, "code": code}

    if data.get("enabled") is not True:
        return {"status": "disabled"}

    snap = data.get("snapshot") or {}
    if snap.get("lock"):
        return {"status": "locked"}
    if (snap.get("stop") or {}).get("active"):
        return {"status": "emergency_stop"}
    if (snap.get("account") or {}).get("enrolled") is not True:
        return {"status": "not_enrolled"}
    daily = snap.get("daily")
    if not isinstance(daily, dict) or daily.get("active") is not True:
        return {"status": "awaiting_authorization"}
    if daily.get("ready") is not True:
        return {"status": "idle"}
    if (snap.get("market") or {}).get("phase") != "open":
        return {"status": "market_closed"}

    batch = snap.get("batch")
    if not isinstance(batch, dict) or not batch.get("items"):
        return {"status": "idle"}

    mode = snap.get("mode")
    if mode not in ("live", "demo") or (demo_only and mode != "demo") or batch.get("mode") != mode:
        return {"status": "mode_mismatch"}
    reference = (snap.get("now") or "") if mode == "demo" else None
    if is_expired(batch.get("expiresAt"), reference=reference):
        return {"status": "expired"}

    key = batch_key(batch)
    if key in processed:
        return {"status": "already_processed", "key": key}

    summary = summarize_batch(batch)
    if dry_run:
        logger.info("[DRY-RUN] Ready batch detected: %s", summary)
        return {"status": "dry_run", "key": key, "summary": summary}

    logger.info("Submitting ready batch: %s", summary)
    processed.add(key)
    try:
        post_status, post_data = api_request(
            port,
            "/api/auto-approve",
            token,
            method="POST",
            payload={"batch": batch},
            timeout=90.0,
        )
    except (http.client.HTTPException, OSError, ValueError) as exc:
        logger.error("Auto-approve request failed (%s); keeping batch key locked to avoid duplicates", type(exc).__name__)
        return {"status": "unknown", "key": key}

    if post_status == 200 and post_data.get("ok") is True:
        result = post_data.get("result")
        if not isinstance(result, dict):
            return {"status": "unknown", "key": key}
        accepted = result.get("accepted")
        total = len(batch["items"])
        if (result.get("unknown") or not isinstance(accepted, list)
                or result.get("total") != total or len(accepted) > total):
            outcome = "unknown"
        elif 0 < len(accepted) < total:
            outcome = "partial"
        elif result.get("stopped"):
            outcome = "stopped"
        elif len(accepted) == total:
            outcome = "submitted"
        else:
            outcome = "unknown"
        if outcome == "submitted":
            logger.info("Batch auto-approved: accepted %d/%d", len(accepted), total)
        else:
            logger.warning("Batch %s; check order records before continuing", outcome)
        return {"status": outcome, "key": key, "http_status": post_status, "result": result}

    err = post_data.get("error") or {}
    code = err.get("code", "error")
    msg = err.get("message", "")
    logger.warning("Batch auto-approve rejected (http=%s, code=%s): %s", post_status, code, msg)
    # Never retry the same POST. Only a newly scheduled batch gets another attempt.
    return {"status": "rejected", "key": key, "http_status": post_status, "code": code, "message": msg}


def main(argv: list[str] | None = None) -> int:
    if sys.stdout is not None and hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Stock Desk local Python auto-approver")
    parser.add_argument("--demo", action="store_true", help="Target demo server (port 31848) and demo state root")
    parser.add_argument("--port", type=int, default=None, help="Override local Stock Desk port")
    parser.add_argument("--root", type=str, default=None, help="Override Stock Desk state directory")
    parser.add_argument("--interval", type=float, default=2.0, help="Polling interval in seconds (default: 2.0)")
    parser.add_argument("--once", action="store_true", help="Run a single poll iteration and exit")
    parser.add_argument("--dry-run", action="store_true", help="Detect ready batches without submitting orders")
    parser.add_argument("--quiet", action="store_true", help="Log only to file, not stdout")
    parser.add_argument("--enable", action="store_true", help="Enable auto-approve in auto-approve.json and exit")
    parser.add_argument("--disable", action="store_true", help="Disable auto-approve in auto-approve.json and exit")
    parser.add_argument("--status", action="store_true", help="Print current auto-approve config status and exit")
    args = parser.parse_args(argv)

    root = Path(args.root) if args.root else default_state_root(args.demo)
    port = args.port if args.port is not None else (DEFAULT_DEMO_PORT if args.demo else DEFAULT_LIVE_PORT)

    if args.enable:
        ok = set_enabled(root, True)
        print("auto-approve enabled" if ok else "auto-approve.json not found (start Stock Desk once first)")
        return 0 if ok else 1
    if args.disable:
        ok = set_enabled(root, False)
        print("auto-approve disabled" if ok else "auto-approve.json not found")
        return 0 if ok else 1
    if args.status:
        cfg = load_config(root)
        pid_path = root / PID_FILE
        running = False
        if pid_path.is_file():
            try:
                running = is_pid_alive(int(pid_path.read_text(encoding="utf-8").strip()))
            except Exception:
                running = False
        print(json.dumps({
            "root": str(root),
            "port": port,
            "configured": cfg is not None,
            "enabled": bool(cfg and cfg.get("enabled") is True),
            "daemonRunning": running,
        }, ensure_ascii=False))
        return 0

    logger = setup_logger(root, quiet=args.quiet)
    processed: set[str] = set()

    if args.once:
        res = poll_once(port, root, processed, logger, dry_run=args.dry_run, demo_only=args.demo)
        if not args.quiet:
            print(json.dumps(res, ensure_ascii=False))
        return 0

    pid_path = acquire_pid_lock(root)
    if pid_path is None:
        logger.info("Another auto_approver.py instance is already running for %s; exiting.", root)
        return 0

    stopping = False

    def _stop(_sig: int, _frame: Any) -> None:
        nonlocal stopping
        stopping = True

    for sig_name in ("SIGINT", "SIGTERM"):
        sig = getattr(signal, sig_name, None)
        if sig is not None:
            try:
                signal.signal(sig, _stop)
            except Exception:
                pass

    logger.info(
        "Stock Desk Python auto-approver started (port=%d, mode=%s, interval=%.1fs, dry_run=%s)",
        port,
        "demo" if args.demo else "live",
        args.interval,
        args.dry_run,
    )
    last_state = None
    try:
        while not stopping:
            try:
                res = poll_once(port, root, processed, logger, dry_run=args.dry_run, demo_only=args.demo, watching=True)
            except (KeyError, AttributeError, TypeError, ValueError):
                # Malformed input must neither terminate the watcher nor unlock a POST.
                res = {"status": "invalid_response"}
            st = res.get("status")
            if st != last_state:
                logger.info("Watcher state: %s", st)
            last_state = st
            time.sleep(max(0.5, args.interval))
    finally:
        logger.info("Stock Desk Python auto-approver stopped.")
        release_pid_lock(pid_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
