"""Install the local CPU recognizer for this checkout. No cloud inference."""
from hashlib import sha256
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

RUNTIME = Path(__file__).resolve().parent / "runtime"
BINARIES = ("whisper-cli", "vad-speech-segments")
SOURCE = "https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.8.2.tar.gz"
SOURCE_SHA = "bcee25589bb8052d9e155369f6759a05729a2022d2a8085c1aa4345108523077"
MODELS = (
    (
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin",
        "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    ),
    (
        "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin",
        "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987",
    ),
)


def digest(path):
    value = sha256()
    with path.open("rb") as inp:
        for chunk in iter(lambda: inp.read(1 << 20), b""):
            value.update(chunk)
    return value.hexdigest()


def download(url, expected, dest):
    if dest.exists() and digest(dest) == expected:
        return
    print("Downloading", dest.name, flush=True)
    temp = dest.with_suffix(".part")
    try:
        subprocess.run(
            ["curl", "--fail", "--location", "--retry", "3", "--output", temp, url], check=True
        )
        if digest(temp) != expected:
            raise ValueError(f"Checksum mismatch for {dest.name}")
        temp.replace(dest)
    finally:
        temp.unlink(missing_ok=True)


def build_cli(work):
    cmake = shutil.which("cmake")
    if not cmake:
        # Keep the build tool isolated and delete it with the build tree.
        target = work / "tools"
        subprocess.run(
            [sys.executable, "-m", "pip", "install", "--target", target, "cmake==3.31.6"],
            check=True,
        )
        cmake = target / "cmake" / "data" / "bin" / "cmake"
    src = work / "whisper.cpp-1.8.2"
    archive = work / "whisper.tar.gz"
    download(SOURCE, SOURCE_SHA, archive)
    with tarfile.open(archive, "r:gz") as package:
        package.extractall(work, filter="data")
    build = work / "build"
    subprocess.run(
        [cmake, "-S", src, "-B", build, "-DWHISPER_BUILD_TESTS=OFF",
         "-DWHISPER_BUILD_SERVER=OFF", "-DBUILD_SHARED_LIBS=OFF", "-DGGML_NATIVE=ON",
         "-DGGML_OPENMP=OFF", "-DCMAKE_BUILD_TYPE=Release"],
        check=True,
    )
    subprocess.run(
        [cmake, "--build", build, "--config", "Release", "--target", *BINARIES,
         "--parallel", str(min(3, os.cpu_count() or 1))],
        check=True,
    )
    for exe in BINARIES:
        (build / "bin" / exe).replace(RUNTIME / exe)


if __name__ == "__main__":
    RUNTIME.mkdir(exist_ok=True)
    for url, checksum in MODELS:
        download(url, checksum, RUNTIME / url.split("/")[-1])
    if not all((RUNTIME / exe).is_file() for exe in BINARIES) or "--rebuild" in sys.argv:
        with tempfile.TemporaryDirectory(dir=RUNTIME) as tmp:
            build_cli(Path(tmp))
    print("Local subtitle models installed.")
