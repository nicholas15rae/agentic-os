"""Shared pytest setup.

remote_presence: any test that drives server.ZeroTrustMiddleware or os_api._ws_authorized from a
mesh address with a valid token marks "the phone is here". Without this, that wrote the checkout's
data/command-center/remote-presence.json, and run from the live checkout it told the desktop the
phone was connected: no ComfyUI batch for 10 minutes and a running one preempted. Every test now
writes a temp file instead (tests that pass their own `path=` are unaffected).
"""
import sys
import tempfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


@pytest.fixture(autouse=True, scope="session")
def _isolated_remote_presence():
    import remote_presence

    saved = remote_presence.FILE
    with tempfile.TemporaryDirectory() as d:
        remote_presence.FILE = Path(d) / "remote-presence.json"
        try:
            yield
        finally:
            remote_presence.FILE = saved
            remote_presence._reset_for_tests()
