#!/usr/bin/env python3
"""Manage an hourly, per-user macOS LaunchAgent for Production Plaid sync."""

import argparse
import os
from pathlib import Path
import plistlib
import subprocess
import sys

from analyze import DataError, inside, write_private
from plaid_sync import DEFAULT_ROOT


LABEL = "com.atlas.finance.plaid-production"


def configuration(root: Path, python: str, interval: int) -> dict:
    if not 900 <= interval <= 86400:
        raise DataError("Sync interval must be between 900 and 86400 seconds")
    script = Path(__file__).resolve().with_name("plaid_sync.py")
    log = inside(root, "plaid/service.log")
    return {
        "Label": LABEL,
        "ProgramArguments": [python, str(script), "--private-root", str(root),
                             "--environment", "production", "sync"],
        "WorkingDirectory": str(script.parent.parent),
        "RunAtLoad": True, "StartInterval": interval, "ProcessType": "Background",
        "StandardOutPath": str(log), "StandardErrorPath": str(log),
        "EnvironmentVariables": {"PYTHONUNBUFFERED": "1"},
        "Umask": 0o077,
    }


def launchctl(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["/bin/launchctl", *args], capture_output=True, text=True, check=False)


def checked(result: subprocess.CompletedProcess) -> None:
    if result.returncode:
        raise DataError(f"launchctl failed ({result.returncode}): {result.stderr.strip()}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--python", type=Path, default=Path(sys.executable),
                        help="Interpreter to run sync (use the Keychain-enabled virtual environment)")
    parser.add_argument("--interval", type=int, default=3600)
    parser.add_argument("command", choices=("install", "status", "uninstall"))
    args = parser.parse_args()
    try:
        if sys.platform != "darwin":
            raise DataError("LaunchAgent setup requires macOS")
        root = args.private_root.absolute()
        target = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"
        domain = f"gui/{os.getuid()}"
        service = domain + "/" + LABEL
        if args.command == "status":
            result = launchctl("print", service)
            if result.returncode:
                raise DataError("Production sync agent is not loaded in this login session")
            print(result.stdout)
            return 0
        if target.is_symlink():
            raise DataError("Refusing to replace a symlinked LaunchAgent")
        python = args.python.absolute()
        if args.command == "install" and not os.access(python, os.X_OK):
            raise DataError("Sync interpreter is missing or not executable")
        expected = configuration(root, str(python), args.interval)
        if target.exists():
            existing = plistlib.loads(target.read_bytes())
            if existing.get("Label") != LABEL or existing.get("ProgramArguments", [])[1:] != expected["ProgramArguments"][1:]:
                raise DataError("Existing LaunchAgent belongs to a different installation; not modified")
        loaded = launchctl("print", service).returncode == 0
        if loaded:
            checked(launchctl("bootout", service))
        if args.command == "uninstall":
            if target.exists():
                target.unlink()
            print("Automatic sync removed; Production accounts and data are unchanged.")
            return 0
        # Create logs privately before launchd opens them, without truncating existing logs.
        log = inside(root, "plaid/service.log")
        if not log.exists():
            write_private(log, "", root)
        os.chmod(log, 0o600)
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        content = plistlib.dumps(expected)
        with os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as handle:
            os.fchmod(handle.fileno(), 0o600)
            handle.write(content)
        checked(launchctl("bootstrap", domain, str(target)))
        print(f"Installed {LABEL}: sync at login/load and every {args.interval} seconds.")
        print(f"Private log: {log}")
        print("Mac must be awake/online and Keychain accessible. No terminal/watch process is needed.")
        return 0
    except (DataError, OSError, ValueError, plistlib.InvalidFileException) as error:
        print(f"Plaid service failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
