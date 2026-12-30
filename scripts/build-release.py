"""배포용으로 빌드한다. 실행 파일에 이 컴퓨터의 폴더 경로가 남지 않게 한다.
사용법: python scripts/build-release.py [cargo build에 넘길 인자]"""
import json,os,subprocess,sys
root=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); home=os.path.expanduser("~")
cargo=os.environ.get("CARGO_HOME") or os.path.join(home,".cargo")
host=next(l[6:] for l in subprocess.run(["rustc","-vV"],capture_output=True,text=True,check=True).stdout.splitlines() if l.startswith("host: "))
# 뒤에 적은 것이 먼저 쓰인다. RUSTFLAGS 환경 변수는 .cargo/config.toml의 설정을 덮으므로 쓰지 않는다.
flags=[f"--remap-path-prefix={a}={b}" for a,b in ((home,"~"),(cargo,"cargo"),(root,"minnow"))]
sys.exit(subprocess.run(["cargo","build","--release","--workspace","--features","minnow-app/custom-protocol","--config",f"target.{host}.rustflags={json.dumps(flags)}",*sys.argv[1:]],cwd=root).returncode)
