; OpenMCI – Open Microcontroller IDE
; Copyright (C) 2026 Fabian Schmid
; SPDX-License-Identifier: GPL-3.0-or-later

; Up to 0.7.0 the program file was called core-studio.exe. An update leaves it behind,
; so it is removed here. Projects and settings live elsewhere and stay.
!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\core-studio.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\core-studio.exe"
!macroend
