@echo off
setlocal
set "runtime=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
if exist "%runtime%" (
  "%runtime%" "%~dp0preview.py" finance
) else (
  where py >nul 2>nul
  if errorlevel 1 (
    python "%~dp0preview.py" finance
  ) else (
    py -3 "%~dp0preview.py" finance
  )
)
set "preview_exit=%errorlevel%"
if not "%preview_exit%"=="0" pause
exit /b %preview_exit%
