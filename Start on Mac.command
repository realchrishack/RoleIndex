#!/bin/bash
launchpad_failure() {
    printf '\n%s\n' "$1"
    if [[ -t 0 ]]; then
        read -r -p "Press Return to close. " answer
    fi
    exit 1
}

cd -- "$(dirname -- "$0")" || launchpad_failure "Could not open the Live Job Scan folder."
for item in launchpad.py engine.py job_scan.py company_picker.py companies.txt places.csv boards.txt; do
    [[ -f "$item" ]] || launchpad_failure "Missing $item. Extract the entire ZIP and open this launcher inside that folder."
done

# Prefer the python.org framework, then try other desktop Python installations.
probe='import sys, tkinter as tk; from tkinter import ttk, messagebox; sys.exit(sys.version_info < (3, 9) or tk.TkVersion < 8.6)'
for runner in /Library/Frameworks/Python.framework/Versions/Current/bin/python3 \
              /Library/Frameworks/Python.framework/Versions/3.{20..9}/bin/python3 \
              /opt/homebrew/bin/python3 /usr/local/bin/python3 "$(command -v python3)"; do
    [[ -x "$runner" ]] || continue
    if [[ "$runner" == /usr/bin/python3 ]] && ! xcode-select -p >/dev/null 2>&1; then
        continue
    fi
    "$runner" -IB -c "$probe" >/dev/null 2>&1 || continue
    "$runner" -IB launchpad.py || launchpad_failure "Live Job Scan stopped. See the error above. For a text search, run python3 -IB job_scan.py --ask in this folder."
    exit 0
done

launchpad_failure "Install Python 3.9 or newer with Tk from https://www.python.org/downloads/macos/ and reopen this file.
If you have Python 3.9+ without Tk, run python3 -IB job_scan.py --ask in this folder for a text search."
