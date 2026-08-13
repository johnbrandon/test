#!/usr/bin/env python3
"""Open a list of Instagram profiles in your default browser.

Reads Instagram usernames from a text file (one per line) and opens each
profile in a new browser tab, so you can quickly scan whether anyone has
posted since the last time you checked.

Usage:
    python open_instagram.py                 # uses usernames.txt in this folder
    python open_instagram.py my_list.txt     # use a different file
    python open_instagram.py --delay 1.5     # wait 1.5s between tabs

The username file supports blank lines and comments (lines starting with #),
and it ignores a leading "@" if you include one.
"""

import argparse
import sys
import time
import webbrowser
from pathlib import Path

PROFILE_URL = "https://www.instagram.com/{username}/"


def read_usernames(path: Path) -> list[str]:
    """Return a de-duplicated, ordered list of usernames from the file."""
    if not path.exists():
        sys.exit(
            f"Could not find '{path}'.\n"
            "Create it with one Instagram username per line, or pass a path:\n"
            "    python open_instagram.py my_list.txt"
        )

    usernames: list[str] = []
    seen: set[str] = set()
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        username = line.lstrip("@").strip("/").strip()
        if not username:
            continue
        key = username.lower()
        if key not in seen:
            seen.add(key)
            usernames.append(username)
    return usernames


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Open Instagram profiles from a text file in your browser."
    )
    parser.add_argument(
        "file",
        nargs="?",
        default="usernames.txt",
        help="Path to the username list (default: usernames.txt)",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=1.0,
        help="Seconds to wait between opening tabs (default: 1.0)",
    )
    args = parser.parse_args()

    path = Path(args.file)
    usernames = read_usernames(path)

    if not usernames:
        sys.exit(f"No usernames found in '{path}'. Add one username per line.")

    print(f"Opening {len(usernames)} profile(s) from '{path}'...")
    for i, username in enumerate(usernames, start=1):
        url = PROFILE_URL.format(username=username)
        print(f"  [{i}/{len(usernames)}] {username} -> {url}")
        webbrowser.open_new_tab(url)
        # Give the browser a moment so tabs open reliably and in order.
        if i < len(usernames):
            time.sleep(args.delay)

    print("Done.")


if __name__ == "__main__":
    main()
