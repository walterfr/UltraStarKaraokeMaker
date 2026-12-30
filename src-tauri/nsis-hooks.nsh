; Language of the Windows installer.
;
; ALLLANGUAGES: without it NSIS hides the languages of another code page
; (Portuguese on a Polish Windows, Polish on a Brazilian one). The system
; language comes preselected. The window opens only when Windows has no language
; saved from an earlier installation, so updates do not stop at it.
!define MUI_LANGDLL_ALLLANGUAGES
!define MUI_LANGDLL_WINDOWTITLE "USKMaker"
!define MUI_LANGDLL_INFO "Idioma / Language / Język"

; The program starts in the language picked here (installer_language in
; environment.rs), unless the user has already chosen one in the program.
!macro NSIS_HOOK_POSTINSTALL
  Push $0
  FileOpen $0 "$INSTDIR\installer-language.txt" w
  FileWrite $0 "$LANGUAGE"
  FileClose $0
  Pop $0
  ; the installer saves it only when it has windows: also after /S (winget)
  WriteRegStr HKCU "${MANUPRODUCTKEY}" "Installer Language" $LANGUAGE
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\installer-language.txt"
!macroend
