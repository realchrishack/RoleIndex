@echo off
setlocal DisableDelayedExpansion
set "NoDefaultCurrentDirectoryInExePath=1"
pushd "%~dp0" || goto folder_error
for %%F in (launchpad.py engine.py job_scan.py company_picker.py companies.txt places.csv boards.txt) do if not exist "%%F" goto missing

rem Prefer the Python launcher and standard installations, then try PATH.
set "probe=import sys, tkinter as tk; from tkinter import ttk, messagebox; sys.exit(sys.version_info < (3, 9) or tk.TkVersion < 8.6)"
py -3 -IB -c "%probe%" >nul 2>&1
if not errorlevel 1 goto start_py
for /d %%D in ("%LocalAppData%\Programs\Python\Python3*" "%ProgramFiles%\Python3*") do (
    if exist "%%~fD\python.exe" (
        "%%~fD\python.exe" -IB -c "%probe%" >nul 2>&1
        if not errorlevel 1 (
            set "runner=%%~fD\python.exe"
            goto start_path
        )
    )
)
for %%P in (python.exe python3.exe) do (
    "%%P" -IB -c "%probe%" >nul 2>&1
    if not errorlevel 1 (
        set "runner=%%P"
        goto start_path
    )
)
echo Install Python 3.9 or newer with Tk from https://www.python.org/downloads/windows/ and reopen this file.
goto text_tip

:start_py
py -3 -IB launchpad.py
goto done

:start_path
"%runner%" -IB launchpad.py
:done
if not "%errorlevel%"=="0" goto stopped
popd
exit /b 0

:stopped
echo Live Job Scan stopped. See the error above.
:text_tip
echo With Python 3.9+ you can run py -3 -IB job_scan.py --ask in this folder for a text search.
goto failure

:missing
echo A file is missing. Extract the entire ZIP and open this launcher inside that folder.
:failure
popd
goto wait_error

:folder_error
echo Could not open the Live Job Scan folder.
:wait_error
pause
exit /b 1
