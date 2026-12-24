@echo off
rem FlowChartCreation - start the app (Windows). Double-click. No black window stays open.
rem Extra arguments are passed on to server.py.
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
set "HERE=%~dp0"
set "PF86=%ProgramFiles(x86)%"
pushd "%HERE%"
if errorlevel 1 (
    echo Cannot open the folder of this file.
    echo Copy the whole FlowChartCreation folder to a local disk and try again.
    pause
    exit /b 1
)

set "PYEXE="
call :find
if defined PYEXE goto :run

rem ---- no Python 3.8 or newer: look for an installer next to this file
set "INST="
for %%F in ("%HERE%python-3*.exe") do if not defined INST set "INST=%%~fF"
if not defined INST goto :noinstaller

echo Python 3.8 or newer is needed and was not found on this computer.
for %%F in ("%INST%") do echo Installer found: %%~nxF
echo Checking that the installer is signed by the Python Software Foundation...
set "FCC_INST=%INST%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=Get-AuthenticodeSignature -LiteralPath $env:FCC_INST; if($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match 'O=Python Software Foundation'){exit 0}else{exit 1}" >nul 2>nul
if errorlevel 1 goto :badsignature
echo The signature is valid.
echo.
choice /c YN /n /m "Install Python for this Windows user only (no administrator needed)? Y = yes, N = no: "
if errorlevel 2 goto :declined
echo Installing Python, please wait...
start "" /wait "%INST%" /passive InstallAllUsers=0 InstallLauncherAllUsers=0 PrependPath=1 Include_test=0
if errorlevel 1 goto :installfailed
set "PYEXE="
call :find
if not defined PYEXE goto :installfailed
goto :run

:noinstaller
echo Python 3.8 or newer is needed and was not found on this computer.
echo There is no Python installer (python-3...exe) in this folder.
echo Opening the download page. Download the installer, put it in this folder,
echo and start this file again.
start "" "https://www.python.org/downloads/windows/"
pause
exit /b 1

:badsignature
echo.
echo This installer is NOT signed by the Python Software Foundation (or it is damaged).
echo It was not started. Download a new one from https://www.python.org/downloads/windows/
pause
exit /b 1

:declined
echo.
echo Nothing was installed. FlowChartCreation needs Python 3.8 or newer.
pause
exit /b 1

:installfailed
echo.
echo The Python installation did not finish.
echo Install Python by hand from https://www.python.org/downloads/windows/ and start this file again.
pause
exit /b 1

:run
rem pythonw.exe has no window; fall back to python.exe if it is missing
for %%I in ("%PYEXE%") do set "PYW=%%~dpIpythonw.exe"
if not exist "%PYW%" set "PYW=%PYEXE%"
set "FCC_ARGS=%*"
echo Starting FlowChartCreation...
start "" "%PYW%" server.py --open --tray %*
powershell -NoProfile -ExecutionPolicy Bypass -Command "if($env:FCC_ARGS -match '--data'){exit 0}; $end=(Get-Date).AddSeconds(25); while((Get-Date) -lt $end){ try{ $p=(Get-Content -Raw -LiteralPath 'charts\_app\running.json' -ErrorAction Stop | ConvertFrom-Json).port; $r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri ('http://127.0.0.1:'+$p+'/api/health'); if($r.Content -match 'FlowChartCreation'){exit 0} }catch{}; Start-Sleep -Milliseconds 400 }; exit 1" >nul 2>nul
if errorlevel 1 goto :noanswer
popd
exit /b 0

:noanswer
echo.
echo The app did not answer within 25 seconds.
if exist "server.log" (
    echo Last lines of server.log:
    echo ----------------------------------------
    powershell -NoProfile -Command "Get-Content -LiteralPath 'server.log' -Tail 15"
    echo ----------------------------------------
) else (
    echo No server.log was written. To see the error, open a command window in this folder
    echo and run:  python server.py
)
pause
exit /b 1

rem ---------------------------------------------------------------------------
rem :find - sets PYEXE to a working Python 3.8+ (really started once to check it)
:find
for /f "usebackq delims=" %%P in (`py -3 -X utf8 -c "import sys;print(sys.executable)" 2^>nul`) do if not defined PYEXE call :probe "%%P"
for /f "usebackq delims=" %%P in (`where python 2^>nul`) do if not defined PYEXE call :probe "%%P"
for /f "usebackq delims=" %%P in (`where python3 2^>nul`) do if not defined PYEXE call :probe "%%P"
for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do if not defined PYEXE call :probe "%%~D\python.exe"
for /d %%D in ("%ProgramFiles%\Python3*") do if not defined PYEXE call :probe "%%~D\python.exe"
for /d %%D in ("%PF86%\Python3*") do if not defined PYEXE call :probe "%%~D\python.exe"
for /d %%D in ("C:\Python3*") do if not defined PYEXE call :probe "%%~D\python.exe"
exit /b 0

:probe
"%~1" -c "import sys;sys.exit(0 if sys.version_info[:2]>=(3,8) else 1)" >nul 2>nul
if errorlevel 1 exit /b 1
if not errorlevel 0 exit /b 1
set "PYEXE=%~1"
exit /b 0
