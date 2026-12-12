"""보험 분석 안드로이드 APK 빌드 (Gradle 없이 Android SDK 도구로 직접 빌드).

필요 도구 (휴대용, 설치 불필요): ANDROID_BUILD 폴더(기본 C:\\Users\\<사용자>\\android-build)에
  jdk-17*/            JDK 17
  android-15/         build-tools 35 (aapt2, d8, zipalign, apksigner)
  android-35/android.jar
사용: python tools/build_apk.py   → dist/보험분석.apk
서명 키: android/release.jks + android/keystore.properties (처음 빌드 시 자동 생성).
  같은 키로 서명해야 휴대폰에서 '업데이트'로 설치되므로 두 파일을 지우지 말고 백업하세요.
"""
import datetime, glob, os, secrets, shutil, subprocess, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AND = os.path.join(ROOT, "android")
DIST = os.path.join(ROOT, "dist")
TOOLS = os.environ.get("ANDROID_BUILD", os.path.join(os.path.expanduser("~"), "android-build"))
# SDK 도구(aapt2 등)가 한글 경로를 열지 못하므로 영문 경로의 작업 폴더에서 빌드합니다
BUILD = os.path.join(TOOLS, "work", "boheom")
WORK_AND = os.path.join(BUILD, "android")

JDK = sorted(glob.glob(os.path.join(TOOLS, "jdk-17*")))[-1]
BT = os.path.join(TOOLS, "android-15")
ANDROID_JAR = os.path.join(TOOLS, "android-35", "android.jar")
ENV = dict(os.environ, JAVA_HOME=JDK, PATH=os.path.join(JDK, "bin") + os.pathsep + os.environ["PATH"])
WEB_FILES = ["index.html", "manifest.webmanifest", "css", "js", "data", "icons"]


def run(*cmd):
    print(">", " ".join(os.path.basename(c) if i == 0 else ("pass:***" if c.startswith("pass:") else c) for i, c in enumerate(cmd))[:160])
    subprocess.run(list(cmd), check=True, env=ENV, shell=cmd[0].endswith(".bat"))


def icons():
    from PIL import Image
    src = Image.open(os.path.join(ROOT, "icons", "icon-512.png")).convert("RGBA")
    for d, px in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        out = os.path.join(AND, "res", f"mipmap-{d}")
        os.makedirs(out, exist_ok=True)
        src.resize((px, px), Image.LANCZOS).save(os.path.join(out, "ic_launcher.png"))


def keystore():
    """프로젝트의 android/release.jks 를 작업 폴더로 복사해 사용 (없으면 만들어 프로젝트에 보관)."""
    ks, props = os.path.join(BUILD, "release.jks"), os.path.join(AND, "keystore.properties")
    if os.path.exists(os.path.join(AND, "release.jks")):
        shutil.copy2(os.path.join(AND, "release.jks"), ks)
    else:
        pw = secrets.token_urlsafe(18)
        run(os.path.join(JDK, "bin", "keytool.exe"), "-genkeypair", "-keystore", ks, "-alias", "boheom", "-keyalg", "RSA",
            "-keysize", "2048", "-validity", "10000", "-storepass", pw, "-keypass", pw, "-dname", "CN=Boheom Analysis, O=Personal, C=KR")
        with open(props, "w", encoding="utf-8") as f:
            f.write(f"storePassword={pw}\nkeyAlias=boheom\n")
        shutil.copy2(ks, os.path.join(AND, "release.jks"))
    pw = dict(l.strip().split("=", 1) for l in open(props, encoding="utf-8") if "=" in l)["storePassword"]
    return ks, pw


def main():
    shutil.rmtree(BUILD, ignore_errors=True)
    os.makedirs(BUILD); os.makedirs(DIST, exist_ok=True)
    now = datetime.datetime.now()
    vcode, vname = now.strftime("%y%m%d%H"), f"1.0.{now:%Y%m%d}"

    # 1) 웹 화면을 앱 자산으로 복사 (백업 폴더 제외)
    www = os.path.join(BUILD, "assets", "www")
    for f in WEB_FILES:
        s, d = os.path.join(ROOT, f), os.path.join(www, f)
        if os.path.isdir(s): shutil.copytree(s, d, ignore=shutil.ignore_patterns("backup", "*.tmp"))
        else: os.makedirs(os.path.dirname(d), exist_ok=True); shutil.copy2(s, d)

    # 2) 리소스 컴파일·링크 (안드로이드 소스를 작업 폴더로 복사)
    icons()
    shutil.copytree(AND, WORK_AND, ignore=shutil.ignore_patterns("release.jks", "keystore.properties"))
    aapt2 = os.path.join(BT, "aapt2.exe")
    run(aapt2, "compile", "--dir", os.path.join(WORK_AND, "res"), "-o", os.path.join(BUILD, "res.zip"))
    unsigned = os.path.join(BUILD, "unsigned.apk")
    run(aapt2, "link", "-o", unsigned, "-I", ANDROID_JAR, "--manifest", os.path.join(WORK_AND, "AndroidManifest.xml"),
        "-A", os.path.join(BUILD, "assets"), "--min-sdk-version", "24", "--target-sdk-version", "35",
        "--version-code", vcode, "--version-name", vname, os.path.join(BUILD, "res.zip"))

    # 3) 자바 컴파일 → dex
    classes = os.path.join(BUILD, "classes")
    srcs = glob.glob(os.path.join(WORK_AND, "src", "**", "*.java"), recursive=True)
    run(os.path.join(JDK, "bin", "javac.exe"), "-encoding", "UTF-8", "-source", "8", "-target", "8", "-nowarn",
        "-Xlint:-options", "-bootclasspath", ANDROID_JAR, "-d", classes, *srcs)
    dexdir = os.path.join(BUILD, "dex"); os.makedirs(dexdir)
    run(os.path.join(BT, "d8.bat"), "--release", "--min-api", "24", "--lib", ANDROID_JAR, "--output", dexdir,
        *glob.glob(os.path.join(classes, "**", "*.class"), recursive=True))
    with zipfile.ZipFile(unsigned, "a", zipfile.ZIP_DEFLATED) as z:
        z.write(os.path.join(dexdir, "classes.dex"), "classes.dex")

    # 4) 정렬·서명·검증
    aligned = os.path.join(BUILD, "aligned.apk")
    run(os.path.join(BT, "zipalign.exe"), "-p", "-f", "4", unsigned, aligned)
    ks, pw = keystore()
    signed = os.path.join(BUILD, "signed.apk")
    run(os.path.join(BT, "apksigner.bat"), "sign", "--ks", ks, "--ks-key-alias", "boheom", "--ks-pass", f"pass:{pw}",
        "--key-pass", f"pass:{pw}", "--out", signed, aligned)
    os.remove(ks)
    run(os.path.join(BT, "apksigner.bat"), "verify", "--verbose", signed)
    out = os.path.join(DIST, "보험분석.apk")
    shutil.copy2(signed, out)
    print(f"\n완료: {out} ({os.path.getsize(out) / 1024:.0f} KB, 버전 {vname} / 코드 {vcode})")


if __name__ == "__main__":
    sys.exit(main())
