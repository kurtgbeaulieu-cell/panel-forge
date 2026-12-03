#!/bin/bash
# Double-click on a Mac (or run in a terminal on Linux) to start Panel Forge.
cd "$(dirname "$0")"
if command -v python3 >/dev/null 2>&1; then python3 server.py
else echo "Python 3 is not installed. Get it from https://www.python.org/downloads/ and double-click this again."; fi
read -n 1 -s -r -p "Press any key to close"
