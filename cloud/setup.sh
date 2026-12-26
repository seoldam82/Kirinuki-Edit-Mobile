#!/usr/bin/env bash
set -e
if [ -d shortsmith/node_modules/remotion ] && cmp -s shortsmith/package-lock.json shortsmith/node_modules/.ke-lock; then :; else
  (cd shortsmith && npm ci --no-audit --no-fund && cp package-lock.json node_modules/.ke-lock)
fi
PT=https://download.pytorch.org/whl/cpu
python3 -c "import torch, torchaudio" 2>/dev/null || pip install -q "torch>=2.6" torchaudio torchvision --index-url $PT
python3 -c "import torchvision" 2>/dev/null || { pip uninstall -q -y torchvision; pip install -q torchvision --index-url $PT; }
python3 -c "import faster_whisper, transformers, safetensors" 2>/dev/null || pip install -q faster-whisper transformers safetensors
pip install -q -U yt-dlp
python3 -c "import cv2" 2>/dev/null || pip install -q opencv-python-headless  # cloud/ref_motion.py (preset motion analysis)
python3 -c "import easyocr" 2>/dev/null || pip install -q easyocr
[ -s ~/.EasyOCR/model/korean_g2.pth ] || python3 -c "import easyocr; easyocr.Reader([\"ko\", \"en\"], gpu=False, verbose=False)" >/dev/null 2>&1 || echo "easyocr models download failed"
if [ "${KIRINUKI_MODEL_MODE:-auto}" = auto ]; then
  python cloud/get_models.py ${KIRINUKI_MODELS:-large-v3 ko-align} || echo "models: auto download failed - upload them from the phone (manual)"
fi
D=~/.local/share/fonts; mkdir -p "$D"
G=https://raw.githubusercontent.com/google/fonts/main/ofl
[ -f "$D/BlackHanSans-Regular.ttf" ] || curl -sSfL -o "$D/BlackHanSans-Regular.ttf" $G/blackhansans/BlackHanSans-Regular.ttf
[ -f "$D/NanumBrush.ttf" ] || curl -sSfL -o "$D/NanumBrush.ttf" $G/nanumbrushscript/NanumBrushScript-Regular.ttf
if [ ! -f "$D/Pretendard-ExtraBold.otf" ]; then
  T=$(mktemp -d); (cd "$T" && npm pack pretendard@1.3.9 --silent >/dev/null && tar xzf pretendard-*.tgz)
  cp "$(find "$T" -name Pretendard-ExtraBold.otf | head -1)" "$D/"; rm -rf "$T"
fi
N=https://raw.githubusercontent.com/projectnoonnu
[ -f "$D/CookieRunOTF-Bold00.woff" ] || curl -sSfL -o "$D/CookieRunOTF-Bold00.woff" $N/noonfonts_twelve/master/CookieRunOTF-Bold00.woff
[ -f "$D/CookieRunOTF-Black00.woff" ] || curl -sSfL -o "$D/CookieRunOTF-Black00.woff" $N/noonfonts_twelve/master/CookieRunOTF-Black00.woff
[ -f "$D/CookieRun-Regular.woff" ] || curl -sSfL -o "$D/CookieRun-Regular.woff" $N/noonfonts_2001/master/CookieRun-Regular.woff
[ -f "$D/BMJUA.woff" ] || curl -sSfL -o "$D/BMJUA.woff" https://raw.githubusercontent.com/fonts-archive/BMJUA/main/BMJUA.woff
J=https://cdn.jsdelivr.net/gh/projectnoonnu
[ -f "$D/SBAggroB.woff" ] || curl -sSfL -o "$D/SBAggroB.woff" $J/noonfonts_2108@1.1/SBAggroB.woff || true
[ -f "$D/SBAggroM.woff" ] || curl -sSfL -o "$D/SBAggroM.woff" $J/noonfonts_2108@1.1/SBAggroM.woff || true
FA=https://raw.githubusercontent.com/fonts-archive
[ -f "$D/JalnanGothic.woff" ] || curl -sSfL -o "$D/JalnanGothic.woff" $FA/JalnanGothic/main/JalnanGothic.woff
[ -f "$D/Cafe24Ssurround.woff" ] || curl -sSfL -o "$D/Cafe24Ssurround.woff" $FA/Cafe24Ssurround/main/Cafe24Ssurround.woff
[ -f "$D/GowunBatang-Bold.ttf" ] || curl -sSfL -o "$D/GowunBatang-Bold.ttf" $G/gowunbatang/GowunBatang-Bold.ttf
[ -f "$D/DoHyeon-Regular.ttf" ] || curl -sSfL -o "$D/DoHyeon-Regular.ttf" $G/dohyeon/DoHyeon-Regular.ttf
[ -f "$D/IBMPlexSansKR-Bold.ttf" ] || curl -sSfL -o "$D/IBMPlexSansKR-Bold.ttf" $G/ibmplexsanskr/IBMPlexSansKR-Bold.ttf
fc-cache -f >/dev/null
node shortsmith/bin/shortsmith.mjs doctor --preset gibon-shorts-all
[ -s ~/.u2net/isnet-anime.onnx ] || { mkdir -p ~/.u2net && curl -sSL -o ~/.u2net/isnet-anime.onnx https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-anime.onnx || echo "isnet-anime download failed"; }
