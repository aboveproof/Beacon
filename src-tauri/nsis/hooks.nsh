; Nighty 1:1 dark theme hooks for Beacon NSIS installer
; Enables Windows 10/11 immersive dark titlebar and Nighty navy background on the installer frame.

!macro NSIS_HOOK_PREINSTALL
  ; Enable DWM immersive dark mode (attribute 20) on installer window
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  ; Nighty deep navy background (#05070C) and crisp light text (#E5E5E5)
  SetCtlColors $HWNDPARENT 0xE5E5E5 0x05070C
!macroend

!macro NSIS_HOOK_POSTINSTALL
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
!macroend
