"""새 버전 정보(dist/update.json)를 만들고 서명한다. 릴리즈에 설치 파일과 함께 올린다.
사용법: python scripts/sign-update.py            dist의 설치 파일에 서명
        python scripts/sign-update.py --new-key  처음 한 번만. 서명 키를 만들고 app/update.pub을 쓴다
키는 ~/.minnow-release/update.key에 둔다 (다른 곳이면 MINNOW_KEY). 잃어버리면 이미 깔린 앱이 새 업데이트를 받지 못한다. 저장소에 올리지 않는다.
openssl 3이 필요하다 (Windows는 Git Bash에 들어 있다). 서명은 minisign 형식이다."""
import base64,hashlib,json,os,re,subprocess,sys,tempfile
root=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); out=os.environ.get("MINNOW_DIST") or os.path.join(root,"dist")
key=os.environ.get("MINNOW_KEY") or os.path.join(os.path.expanduser("~"),".minnow-release","update.key")
b64=lambda b: base64.b64encode(b).decode()
def ssl(*a): return subprocess.run(["openssl",*a],capture_output=True,check=True).stdout
if "--new-key" in sys.argv:
    if os.path.exists(key): sys.exit(f"이미 키가 있음: {key}")
    os.makedirs(os.path.dirname(key),mode=0o700,exist_ok=True); ssl("genpkey","-algorithm","ed25519","-out",key); os.chmod(key,0o600)
if not os.path.isfile(key): sys.exit(f"서명 키가 없음: {key}")
raw=ssl("pkey","-in",key,"-pubout","-outform","DER")[-32:]; kid=hashlib.blake2b(raw,digest_size=8).digest(); pub=b64(b"Ed"+kid+raw)
if "--new-key" in sys.argv or "--public" in sys.argv:
    if "--new-key" in sys.argv and not os.environ.get("MINNOW_KEY"): open(os.path.join(root,"app","update.pub"),"w",newline="\n").write(pub+"\n")
    print(pub); sys.exit()
if not os.environ.get("MINNOW_KEY") and open(os.path.join(root,"app","update.pub")).read().strip()!=pub: sys.exit("키가 app/update.pub과 다름")
def raw_sign(data):
    f=tempfile.NamedTemporaryFile(delete=False)
    try: f.write(data); f.close(); return ssl("pkeyutl","-sign","-inkey",key,"-rawin","-in",f.name)
    finally: os.remove(f.name)
def sign(data,note):
    s=raw_sign(hashlib.blake2b(data).digest())
    return f"untrusted comment: minnow\n{b64(b'ED'+kid+s)}\ntrusted comment: {note}\n{b64(raw_sign(s+note.encode()))}\n"
version=os.environ.get("MINNOW_VERSION") or re.search(r'^version = "(.+)"',open(os.path.join(root,"Cargo.toml"),encoding="utf-8").read(),re.M)[1]
def notes(f):
    m=re.search(rf"^## [^\n]*{re.escape(version)}[^\n]*\n(.*?)(?=^## |\Z)",open(os.path.join(root,f),encoding="utf-8").read(),re.S|re.M); return m[1].strip() if m else ""
import glob as _glob,platform as _platform
_arch="arm64" if _platform.machine()=="arm64" else "x64"
_found=_glob.glob(os.path.join(out,f"minnow-{version}-mac-*.dmg"))
_dmg=os.path.basename(_found[0]) if _found else f"minnow-{version}-mac-{_arch}.dmg"
_entries=[("windows-x64",os.environ.get("MINNOW_SETUP") or f"minnow-{version}-setup.exe"),
          ("macos",os.environ.get("MINNOW_DMG") or _dmg)]
files={}
for os_,name in _entries:
    p=os.path.join(out,name)
    if not os.path.isfile(p): print(f"건너뜀 (파일 없음): {p}"); continue
    d=open(p,"rb").read(); files[os_]={"name":os.path.basename(p),"size":len(d),"sig":sign(d,os.path.basename(p))}
if not files: sys.exit("서명할 설치 파일이 없음")
payload=json.dumps({"version":version,"notes":{"ko":notes("CHANGELOG.md"),"en":notes("CHANGELOG.en.md")},"files":files},ensure_ascii=False)
open(os.path.join(out,"update.json"),"w",encoding="utf-8",newline="\n").write(json.dumps({"payload":payload,"sig":sign(payload.encode(),f"minnow {version}")},ensure_ascii=False))
print("update.json",version,", ".join(files))
