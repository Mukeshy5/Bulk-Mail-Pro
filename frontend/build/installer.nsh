!macro customInstall
  nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR" /grant "*S-1-15-2-1:(OI)(CI)(RX)" /T'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_OK|MB_ICONSTOP "Windows could not grant the permissions Bulk Mail Pro needs to start. Setup will stop."
    Abort
  ${EndIf}
!macroend
