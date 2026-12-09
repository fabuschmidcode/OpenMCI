@rem OpenMCI – Open Microcontroller IDE
@rem Copyright (C) 2026 Fabian Schmid
@rem SPDX-License-Identifier: GPL-3.0-or-later

@echo off
setlocal
set "app=%~dp0src-tauri\target\release\core-studio.exe"
if not "%~1"=="" set "app=%~1"
if not exist "%app%" (
    echo OpenMCI wurde noch nicht gebaut oder der App-Pfad ist ungueltig.
    pause
    exit /b 1
)
if exist "%~dp0Projekte" set "CORE_STUDIO_PROJECTS=%~dp0Projekte"
set "toolchain=%~dp0.toolchain"
if exist "%toolchain%\envs" set "CORE_STUDIO_TOOLCHAIN=%toolchain%"
if exist "%toolchain%\cli\arduino-cli.exe" (
    set "CORE_STUDIO_ARDUINO_CLI=%toolchain%\cli\arduino-cli.exe"
    set "ARDUINO_DIRECTORIES_DATA=%toolchain%\data"
    set "ARDUINO_DIRECTORIES_DOWNLOADS=%toolchain%\downloads"
    set "ARDUINO_DIRECTORIES_USER=%toolchain%\user"
)
if exist "%toolchain%\data\packages\esp32\tools\esptool_py\5.3.1\esptool.exe" (
    set "CORE_STUDIO_ESPTOOL=%toolchain%\data\packages\esp32\tools\esptool_py\5.3.1\esptool.exe"
)
start "" "%app%"
