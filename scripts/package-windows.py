"""Windows 배포 파일(zip과 설치 파일)을 dist에 만든다.
사용법: python scripts/build-release.py && python scripts/package-windows.py [빌드 폴더]
설치 파일에는 NSIS가 필요하다 (winget install NSIS.NSIS). 다른 곳에 있으면 MAKENSIS에 경로를 넣는다.
이미 깔린 minnow를 건드리지 않고 설치를 시험하려면 SETUP_APP에 다른 이름(예: minnow-test)을 넣는다. 그 이름의 설치 파일만 만든다."""
import json,os,re,shutil,subprocess,sys,hashlib
root=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); rel=sys.argv[1] if len(sys.argv)>1 else os.path.join(root,"target/release")
version=re.search(r'^version = "(.+)"',open(os.path.join(root,"Cargo.toml"),encoding="utf-8").read(),re.M)[1]; name=f"minnow-{version}-windows-x64"; out=os.path.join(root,"dist"); d=os.path.join(out,name)
for f in ["minnow.exe","minnow-app.exe"]:
    b=open(os.path.join(rel,f),"rb").read().lower(); h=os.path.expanduser("~").lower()
    if any(x.encode(e) in b for x in (h,h.replace("\\","/")) for e in ("utf-8","utf-16le")): sys.exit(f"{f}에 이 컴퓨터의 폴더 경로가 있음. scripts/build-release.py로 빌드할 것")
shutil.rmtree(d,ignore_errors=True); L=os.path.join(d,"licenses"); os.makedirs(L)
for f in ["minnow.exe","minnow-app.exe","conpty.dll","OpenConsole.exe"]: shutil.copy2(os.path.join(rel,f),d)
for f in ["README.md","README.ko.md","CHANGELOG.md","CHANGELOG.en.md"]: shutil.copy2(os.path.join(root,f),d)
shutil.copy2(os.path.join(root,"vendor/conpty/README.md"),os.path.join(L,"conpty.md")); shutil.copy2(os.path.join(root,"vendor/conpty/README.en.md"),os.path.join(L,"conpty.en.md"))
for f in ["LICENSE","ThirdPartyNotices.txt"]: shutil.copy2(os.path.join(root,"app/ui/vendor/monaco",f),os.path.join(L,"monaco-"+f))
for f in ["LICENSE-marked.md","LICENSE-dompurify","LICENSE-mermaid","LICENSE-highlightjs"]: shutil.copy2(os.path.join(root,"app/ui/vendor/markdown",f),L)
shutil.copy2(os.path.join(root,"licenses/LICENSE-orca"),L)
shutil.copy2(os.path.join(root,"LICENSE"),os.path.join(L,"LICENSE-minnow"))
shutil.copy2(os.path.join(root,"app/ui/vendor/material-icons/LICENSE"),os.path.join(L,"LICENSE-material-icons"))
t="x86_64-pc-windows-msvc"
tree=subprocess.run(["cargo","tree","--workspace","--locked","-e","normal","--target",t,"--prefix","none","-f","{p}"],cwd=root,capture_output=True,text=True,encoding="utf-8",check=True).stdout
used={tuple(l.split()[:2]) for l in tree.splitlines() if l.strip()}
meta=json.loads(subprocess.run(["cargo","metadata","--format-version","1","--locked","--filter-platform",t],cwd=root,capture_output=True,text=True,encoding="utf-8",check=True).stdout)
n=0; bare=[]
with open(os.path.join(L,"rust-crates.txt"),"w",encoding="utf-8") as o:
    for p in sorted(meta["packages"],key=lambda p:p["name"]):
        if p["source"] is None or (p["name"],"v"+p["version"]) not in used: continue
        n+=1; o.write(f"\n==== {p['name']} {p['version']} ({p['license'] or p['license_file']}) {p['repository'] or ''}\n")
        dd=os.path.dirname(p["manifest_path"]); fs=[f for f in sorted(os.listdir(dd)) if f.upper().startswith(("LICEN","COPYING","NOTICE","UNLICENSE")) and os.path.isfile(os.path.join(dd,f))]
        if not fs: bare.append(p["name"])
        for f in fs: o.write(f"\n-- {f}\n"+open(os.path.join(dd,f),encoding="utf-8",errors="replace").read())
print("크레이트",n,"글 없이 이름만:",len(bare))
nsis=os.environ.get("MAKENSIS") or shutil.which("makensis") or r"C:\Program Files (x86)\NSIS\makensis.exe"
app=os.environ.get("SETUP_APP") or "minnow"
made=[shutil.make_archive(d,"zip",out,name)] if app=="minnow" else []
if os.path.isfile(nsis):
    # 제거할 때 우리가 넣은 파일만 지우도록 목록을 만든다.
    lst=os.path.join(out,"licenses.nsh"); open(lst,"w",encoding="utf-8-sig").writelines(f'Delete "$INSTDIR\\licenses\\{f}"\n' for f in sorted(os.listdir(L)))
    setup=os.path.join(out,f"{app}-{version}-setup.exe")
    esc=lambda t: t.replace("$","$$").replace('"','$\\"').replace("\n","$\\r$\\n")
    texts=os.path.join(out,"texts.nsh"); say=json.load(open(os.path.join(root,"locales/setup.json"),encoding="utf-8"))
    open(texts,"w",encoding="utf-8-sig").writelines(f'LangString {k} {code} "{esc(v[lang])}"\n' for k,v in say.items() for lang,code in (("ko",1042),("en",1033)))
    subprocess.run([nsis,"/V2","/WX","/INPUTCHARSET","UTF8",f"/DVERSION={version}",f"/DROOT={root}",f"/DFILES={d}",f"/DLIST={lst}",f"/DTEXTS={texts}",f"/DAPP={app}",f"/DOUT={setup}",os.path.join(root,"scripts","setup.nsi")],check=True)
    os.remove(lst); os.remove(texts); made.append(setup)
else: print("NSIS가 없어 설치 파일은 만들지 않음")
shutil.rmtree(d)
for f in made:
    h=hashlib.sha256(open(f,"rb").read()).hexdigest(); b=os.path.basename(f)
    open(f+".sha256","w",newline="\n").write(f"{h}  {b}\n"); print(b,round(os.path.getsize(f)/1048576,1),"MB",h)
