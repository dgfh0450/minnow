; Windows 설치 파일. scripts/package-windows.py가 부른다.
; 관리자 권한 없이 사용자 폴더에 깐다. 서명은 하지 않는다.
Unicode true
!include MUI2.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh

; 시험용 설치 파일은 다른 이름으로 등록해, 이미 깔린 minnow를 건드리지 않는다.
!ifndef APP
  !define APP "minnow"
!endif
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}"
!define WEBVIEW "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "minnow"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
SetCompressor /SOLID lzma
ManifestDPIAware true
SetFont /LANG=1042 "맑은 고딕" 9
SetFont /LANG=1033 "Segoe UI" 9
BrandingText "minnow ${VERSION}"
VIProductVersion "${VERSION}.0"
!macro About LANG TITLE
  VIAddVersionKey /LANG=${LANG} "ProductName" "minnow"
  VIAddVersionKey /LANG=${LANG} "FileDescription" "${TITLE}"
  VIAddVersionKey /LANG=${LANG} "FileVersion" "${VERSION}"
  VIAddVersionKey /LANG=${LANG} "ProductVersion" "${VERSION}"
  VIAddVersionKey /LANG=${LANG} "LegalCopyright" ""
!macroend
!insertmacro About 1033 "minnow Setup"
!insertmacro About 1042 "minnow 설치"

!define MUI_ICON "${ROOT}\app\icons\icon.ico"
!define MUI_UNICON "${ROOT}\app\icons\icon.ico"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "${ROOT}\assets\icon\setup-head.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "${ROOT}\assets\icon\setup-head.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ROOT}\assets\icon\setup.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ROOT}\assets\icon\setup.bmp"
!define MUI_FINISHPAGE_TITLE "$(FinishTitle)"
!define MUI_FINISHPAGE_TEXT "$(FinishText)"
!define MUI_DIRECTORYPAGE_TEXT_TOP "$(DirText)"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\minnow-app.exe"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(DesktopLink)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION Desktop
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
; 처음은 PC 언어로 맞춰 두고, 언어 창에서 바꿀 수 있다. 다음부터는 고른 언어를 기억한다.
!define MUI_LANGDLL_REGISTRY_ROOT HKCU
!define MUI_LANGDLL_REGISTRY_KEY "${KEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Language"
!define MUI_LANGDLL_WINDOWTITLE "minnow"
!define MUI_LANGDLL_INFO "언어를 고르세요. / Choose a language."
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Korean"
!insertmacro MUI_RESERVEFILE_LANGDLL
; locales/setup.json에서 만든 문구
!include "${TEXTS}"

Var Auto   ; PC 언어
Var Asked  ; 언어 창을 보였으면 1

Function Desktop
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\minnow-app.exe"
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP $(NeedWindows) /SD IDOK
    Abort
  ${EndIf}
  StrCpy $Auto $LANGUAGE
  ReadRegStr $0 HKCU "${KEY}" "Language"
  ${If} $0 == ""
  ${AndIfNot} ${Silent}
    StrCpy $Asked 1
  ${EndIf}
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd

Function un.onInit
  !insertmacro MUI_UNGETLANGUAGE
FunctionEnd

; 언어 창에서 고른 언어를 앱에도 알린다. PC 언어 그대로면 적지 않아 앱이 PC 언어를 따라간다.
Function SaveLanguage
  ${If} $Asked != 1
    Return
  ${EndIf}
  ReadEnvStr $0 MINNOW_HOME
  ${If} $0 == ""
    StrCpy $0 "$PROFILE\.minnow"
  ${EndIf}
  ${If} $LANGUAGE == $Auto
  ${AndIfNot} ${FileExists} "$0\lang"
    Return
  ${EndIf}
  CreateDirectory "$0"
  FileOpen $1 "$0\lang" w
  ${If} $LANGUAGE == 1042
    FileWrite $1 "ko"
  ${Else}
    FileWrite $1 "en"
  ${EndIf}
  FileClose $1
FunctionEnd

; 실행 중인 파일은 덮어쓸 수 없지만 이름은 바꿀 수 있다. 일하는 에이전트를 끝내지 않고 새 파일을 넣는다.
!macro Put NAME
  Delete "$INSTDIR\${NAME}"
  ${If} ${FileExists} "$INSTDIR\${NAME}"
    System::Call "kernel32::GetTickCount()i.r0"
    Rename "$INSTDIR\${NAME}" "$INSTDIR\${NAME}.$0.old"
  ${EndIf}
  File "${FILES}\${NAME}"
!macroend

Section
  SetOutPath "$INSTDIR"
  Delete "$INSTDIR\*.old"
  !insertmacro Put "minnow.exe"
  !insertmacro Put "minnow-app.exe"
  !insertmacro Put "conpty.dll"
  !insertmacro Put "OpenConsole.exe"
  File "${FILES}\README.md"
  File "${FILES}\README.ko.md"
  ; 0.10.1까지 쓰던 이름
  Delete "$INSTDIR\README.en.md"
  File "${FILES}\CHANGELOG.md"
  File "${FILES}\CHANGELOG.en.md"
  SetOutPath "$INSTDIR\licenses"
  File "${FILES}\licenses\*"
  SetOutPath "$INSTDIR"
  Call SaveLanguage
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\minnow-app.exe"

  ${IfNot} ${Silent}
    WriteRegStr HKCU "${KEY}" "Language" $LANGUAGE
  ${EndIf}
  WriteRegStr HKCU "${KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "minnow"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\minnow-app.exe"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" $0

  ; Windows 11에는 들어 있다. 10에는 없을 수 있다.
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\${WEBVIEW}" "pv"
  ReadRegStr $1 HKCU "Software\${WEBVIEW}" "pv"
  ${If} "$0$1" == ""
    MessageBox MB_YESNO|MB_ICONINFORMATION $(NeedWebView) /SD IDNO IDNO skip
    ExecShell "open" "https://developer.microsoft.com/microsoft-edge/webview2/"
    skip:
  ${EndIf}
SectionEnd

; 이 폴더의 파일이 실행 중이면 $0에 1을 넣는다.
!macro Busy NAME
  StrCpy $0 0
  ${If} ${FileExists} "$INSTDIR\${NAME}"
    ClearErrors
    FileOpen $1 "$INSTDIR\${NAME}" a
    ${If} ${Errors}
      StrCpy $0 1
    ${Else}
      FileClose $1
    ${EndIf}
  ${EndIf}
  ; 덮어 설치한 뒤에도 돌고 있는 것은 이름이 바뀌어 있다.
  Delete "$INSTDIR\${NAME}.*.old"
  ${If} ${FileExists} "$INSTDIR\${NAME}.*.old"
    StrCpy $0 1
  ${EndIf}
!macroend

Section "Uninstall"
  window:
  !insertmacro Busy "minnow-app.exe"
  ${If} $0 = 1
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION $(WindowOpen) /SD IDCANCEL IDRETRY window
    Abort $(KeptWindow)
  ${EndIf}
  ; 다른 폴더에서 켠 데몬은 건드리지 않도록, 여기 파일이 쓰이고 있을 때만 끈다.
  !insertmacro Busy "minnow.exe"
  ${If} $0 = 1
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION $(StopDaemon) /SD IDCANCEL IDOK +2
    Abort $(KeptRunning)
    nsExec::Exec '"$INSTDIR\minnow.exe" shutdown --force'
    Pop $0
    Sleep 1000
    !insertmacro Busy "minnow.exe"
    ${If} $0 = 1
      Abort $(KeptStuck)
    ${EndIf}
  ${EndIf}
  Delete "$INSTDIR\minnow.exe"
  Delete "$INSTDIR\minnow-app.exe"
  Delete "$INSTDIR\conpty.dll"
  Delete "$INSTDIR\OpenConsole.exe"
  Delete "$INSTDIR\*.old"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\README.ko.md"
  Delete "$INSTDIR\README.en.md"
  Delete "$INSTDIR\CHANGELOG.md"
  Delete "$INSTDIR\CHANGELOG.en.md"
  !include "${LIST}"
  RMDir "$INSTDIR\licenses"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  DeleteRegKey HKCU "${KEY}"
  ; 설정과 worktree 기록(~\.minnow)은 남긴다.
SectionEnd
