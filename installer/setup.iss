; Prometheus installer — compiled by scripts/build-windows.js (Inno Setup 6).
#define AppName "Prometheus"
#ifndef AppVer
  #define AppVer "1.0.0"
#endif

[Setup]
AppName={#AppName}
AppVersion={#AppVer}
DefaultDirName={localappdata}\Prometheus
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
DisableDirPage=no
PrivilegesRequired=lowest
OutputDir=dist
OutputBaseFilename=install
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\prometheus.exe

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "startmenuicon"; Description: "Create a &Start Menu shortcut"; GroupDescription: "Shortcuts:"; Flags: checkedonce
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "stage\prometheus.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "stage\app\*"; DestDir: "{app}\prometheus"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{srcexe}"; DestDir: "{app}"; DestName: "install.exe"; Flags: external ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\prometheus.exe"; WorkingDir: "{app}"; Tasks: startmenuicon
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\prometheus.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\prometheus.exe"; Description: "Launch {#AppName} now"; Flags: nowait postinstall skipifsilent

[Code]
function PF64(): String;
begin
  Result := GetEnv('ProgramW6432');
  if Result = '' then Result := GetEnv('ProgramFiles');
end;

function PF32(): String;
begin
  Result := GetEnv('ProgramFiles(x86)');
  if Result = '' then Result := GetEnv('ProgramFiles');
end;

function HaveChrome(): Boolean;
begin
  Result :=
    FileExists(PF64() + '\Google\Chrome\Application\chrome.exe') or
    FileExists(PF32() + '\Google\Chrome\Application\chrome.exe') or
    FileExists(GetEnv('LOCALAPPDATA') + '\Google\Chrome\Application\chrome.exe');
end;

function HaveBash(): Boolean;
begin
  Result :=
    FileExists(PF64() + '\Git\bin\bash.exe') or
    FileExists(PF32() + '\Git\bin\bash.exe') or
    FileExists(GetEnv('LOCALAPPDATA') + '\Programs\Git\bin\bash.exe');
end;

function HaveNode(): Boolean;
var
  Code: Integer;
begin
  Result := Exec('cmd.exe', '/c node --version', '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Missing: String;
begin
  Result := '';
  Missing := '';
  if not HaveNode() then
    Missing := Missing + '  Node.js (LTS)     ->  winget install OpenJS.NodeJS.LTS' + #13#10;
  if not HaveBash() then
    Missing := Missing + '  Git for Windows   ->  winget install Git.Git' + #13#10;
  if not HaveChrome() then
    Missing := Missing + '  Google Chrome     ->  winget install Google.Chrome' + #13#10;
  if Missing <> '' then
    Result := 'Prometheus needs these installed first:' + #13#10#13#10 + Missing + #13#10 +
              'Run those commands in PowerShell, then run this installer again.';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
  AppDir: String;
begin
  if CurStep = ssPostInstall then
  begin
    AppDir := ExpandConstant('{app}\prometheus');
    WizardForm.StatusLabel.Caption := 'Installing dependencies (can take a few minutes)...';
    if not Exec('cmd.exe', '/c node scripts\install-deps.js', AppDir, SW_SHOW, ewWaitUntilTerminated, Code) then
      MsgBox('Could not start the dependency installer.' + #13#10 +
             'Open PowerShell in ' + AppDir + ' and run:  node scripts\install-deps.js', mbError, MB_OK)
    else if Code <> 0 then
      MsgBox('Some dependencies failed (exit ' + IntToStr(Code) + ').' + #13#10 +
             'Open PowerShell in ' + AppDir + ' and run:  node scripts\install-deps.js', mbError, MB_OK);

    MsgBox('One manual step remains — Chrome requires it:' + #13#10#13#10 +
           '1. In the Chrome window that opens, go to  chrome://extensions' + #13#10 +
           '2. Turn ON Developer mode' + #13#10 +
           '3. Click "Load unpacked" and select this folder:' + #13#10 +
           '   ' + AppDir + '\extension' + #13#10#13#10 +
           'Also turn OFF Memory Saver at  chrome://settings/performance' + #13#10 +
           'Then paste the token from token.txt into Settings -> Connection.', mbInformation, MB_OK);
  end;
end;

// Dependencies and the extension bundle are generated AFTER Setup copies the
// files (install-deps.js and the launcher), so Setup does not know about them.
// Remove them on uninstall. Never touch anything outside {app}: the bridge token
// and the Chrome profile are shared with a repo checkout.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Base, PluginsDir, P: String;
  FindRec: TFindRec;
begin
  if CurUninstallStep <> usPostUninstall then Exit;
  Base := ExpandConstant('{app}\prometheus');

  if DirExists(Base + '\node_modules') then
    DelTree(Base + '\node_modules', True, True, True);
  if DirExists(Base + '\server\node_modules') then
    DelTree(Base + '\server\node_modules', True, True, True);

  // Every plugin folder, not just mcp-filesystem: any plugin may have deps.
  PluginsDir := Base + '\plugins';
  if FindFirst(PluginsDir + '\*', FindRec) then
  begin
    try
      repeat
        if (FindRec.Name <> '.') and (FindRec.Name <> '..') and
           DirExists(PluginsDir + '\' + FindRec.Name) then
        begin
          P := PluginsDir + '\' + FindRec.Name + '\node_modules';
          if DirExists(P) then DelTree(P, True, True, True);
          RemoveDir(PluginsDir + '\' + FindRec.Name);
        end;
      until not FindNext(FindRec);
    finally
      FindClose(FindRec);
    end;
  end;

  // Runtime artifacts.
  DeleteFile(Base + '\extension\ai-bundle.js');
  DeleteFile(ExpandConstant('{app}\token.txt'));
  DeleteFile(ExpandConstant('{app}\prometheus.log'));

  // Tidy up folders that are now empty. RemoveDir fails harmlessly if not.
  RemoveDir(Base + '\extension');
  RemoveDir(Base + '\plugins');
  RemoveDir(Base + '\server');
  RemoveDir(Base);
end;