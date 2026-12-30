; Windows 설치 파일. scripts/package-windows.py가 부른다.
; 관리자 권한 없이 사용자 폴더에 깐다. 서명은 하지 않는다.
Unicode true
!include MUI2.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh

!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\minnow"
!define WEBVIEW "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "minnow"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\minnow"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
SetCompressor /SOLID lzma
ManifestDPIAware true
SetFont /LANG=1042 "맑은 고딕" 9
BrandingText "minnow ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1042 "ProductName" "minnow"
VIAddVersionKey /LANG=1042 "FileDescription" "minnow 설치"
VIAddVersionKey /LANG=1042 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1042 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1042 "LegalCopyright" ""

!define MUI_ICON "${ROOT}\app\icons\icon.ico"
!define MUI_UNICON "${ROOT}\app\icons\icon.ico"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "${ROOT}\assets\icon\setup-head.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "${ROOT}\assets\icon\setup-head.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ROOT}\assets\icon\setup.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ROOT}\assets\icon\setup.bmp"
!define MUI_FINISHPAGE_TITLE "설치를 마쳤습니다"
!define MUI_FINISHPAGE_TEXT "시작 메뉴에서 minnow를 열 수 있습니다.$\r$\n$\r$\n이미 쓰고 있었다면 창을 닫았다가 다시 열고, 아래쪽의 $\"다시 켜기$\"를 눌러 주세요."
!define MUI_DIRECTORYPAGE_TEXT_TOP "minnow를 다음 폴더에 설치합니다. minnow가 켜져 있어도 그대로 설치할 수 있고, 실행 중인 Claude는 끝나지 않습니다."
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\minnow-app.exe"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "바탕 화면에 바로 가기 만들기"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION Desktop
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Korean"

Function Desktop
  CreateShortcut "$DESKTOP\minnow.lnk" "$INSTDIR\minnow-app.exe"
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "64비트 Windows 10 이상이 필요합니다." /SD IDOK
    Abort
  ${EndIf}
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
  File "${FILES}\CHANGELOG.md"
  SetOutPath "$INSTDIR\licenses"
  File "${FILES}\licenses\*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$SMPROGRAMS\minnow.lnk" "$INSTDIR\minnow-app.exe"

  WriteRegStr HKCU "${KEY}" "DisplayName" "minnow"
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
    MessageBox MB_YESNO|MB_ICONINFORMATION "minnow를 켜려면 Microsoft WebView2가 필요합니다. 내려받는 페이지를 열까요?" /SD IDNO IDNO skip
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
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "minnow 창이 열려 있습니다. 창을 닫고 다시 시도하세요." /SD IDCANCEL IDRETRY window
    Abort "minnow 창이 열려 있어 제거하지 않았습니다."
  ${EndIf}
  ; 다른 폴더에서 켠 데몬은 건드리지 않도록, 여기 파일이 쓰이고 있을 때만 끈다.
  !insertmacro Busy "minnow.exe"
  ${If} $0 = 1
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "뒤에서 돌고 있는 minnow를 끝냅니다. 실행 중인 Claude와 터미널도 함께 끝납니다. 대화는 Claude Code에 남습니다." /SD IDCANCEL IDOK +2
    Abort "minnow가 실행 중이라 제거하지 않았습니다."
    nsExec::Exec '"$INSTDIR\minnow.exe" shutdown --force'
    Pop $0
    Sleep 1000
    !insertmacro Busy "minnow.exe"
    ${If} $0 = 1
      Abort "minnow를 끝내지 못해 제거하지 않았습니다."
    ${EndIf}
  ${EndIf}
  Delete "$INSTDIR\minnow.exe"
  Delete "$INSTDIR\minnow-app.exe"
  Delete "$INSTDIR\conpty.dll"
  Delete "$INSTDIR\OpenConsole.exe"
  Delete "$INSTDIR\*.old"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\CHANGELOG.md"
  !include "${LIST}"
  RMDir "$INSTDIR\licenses"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\minnow.lnk"
  Delete "$DESKTOP\minnow.lnk"
  DeleteRegKey HKCU "${KEY}"
  ; 설정과 worktree 기록(~\.minnow)은 남긴다.
SectionEnd
