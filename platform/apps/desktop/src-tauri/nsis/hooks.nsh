; Snezhok Windows NSIS visual & UX polish hooks.
; Included by Tauri's installer.nsi right after TAURIDIR is defined and before MUI pages.

; Modern Windows 10/11 system UI font (full Latin + Cyrillic coverage)
SetFont "Segoe UI" 9

; Clean white content canvas with dark ink and right-aligned brand header
!define MUI_BGCOLOR "FFFFFF"
!define MUI_TEXTCOLOR "14121D"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP_STRETCH "AspectFitHeight"
!define MUI_HEADERIMAGE_UNBITMAP_STRETCH "AspectFitHeight"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH "FitControl"
!define MUI_ABORTWARNING

; Refined localized Welcome page copy (defined in nsis/languages/*.nsh)
!define MUI_WELCOMEPAGE_TITLE "$(snezhokWelcomeTitle)"
!define MUI_WELCOMEPAGE_TEXT "$(snezhokWelcomeText)"

; Flow smoothly from Installing directly into Finish without an extra Next click
!macro NSIS_HOOK_PREFINISHPAGE
  !undef MUI_FINISHPAGE_NOAUTOCLOSE
  !define MUI_FINISHPAGE_NOREBOOTSUPPORT
  !define MUI_FINISHPAGE_TITLE "$(snezhokFinishTitle)"
  !define MUI_FINISHPAGE_TEXT "$(snezhokFinishText)"
  !define MUI_FINISHPAGE_RUN_TEXT "$(snezhokFinishLaunch)"
!macroend

; Cleanly migrate away from earlier per-user (%LocalAppData%\Snezhok) installs
; when switching to per-machine Program Files, preserving user WebView2 profile data.
!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  ReadRegStr $0 HKCU "${MANUPRODUCTKEY}" ""
  ${If} $0 != ""
  ${AndIf} $0 != "$INSTDIR"
  ${AndIf} ${FileExists} "$0\uninstall.exe"
    ExecWait '"$0\uninstall.exe" /S _?=$0' $1
    ${If} $1 = 0
      Delete "$0\uninstall.exe"
      RMDir "$0"
      DeleteRegValue HKCU "${MANUPRODUCTKEY}" ""
    ${EndIf}
  ${EndIf}
  Pop $1
  Pop $0
!macroend
