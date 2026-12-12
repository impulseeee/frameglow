# 本地语音转字幕

识别在运行应用服务的电脑上完成。Whisper small 多语种量化模型用于转写，Silero VAD 用于判断是否有人声，OpenCC 词典把中文转为简体。无需 API 密钥或付费识别服务。使用远程预览时，参与识别的音频需要从浏览器传到应用服务器。

## 安装

在项目根目录执行以下命令。建议使用 Linux x86-64 或 macOS，安装 Python 3.12、curl、Make、C++ 编译器和 CMake。若缺少 CMake，安装脚本会用当前 Python 的 pip 临时安装它。首次构建需要联网，下载约 191 MB 的模型和约 8 MB 的源码，并校验 SHA-256。构建完成后，即可离线识别。

```sh
python3 asr/install.py
```

模型和程序放在 `asr/runtime` 内，构建目录会自动清理。程序针对本机处理器编译，换机器或需要重新编译时运行 `python3 asr/install.py --rebuild`。识别脚本在运行时只依赖 Python 标准库和已经安装的本地引擎。

## 命令行验证

使用 `python3 -B asr/test_transcribe.py` 运行分句、简繁转换、时间轴、静音和采样率测试。要验证真实人声，可从视频提取音轨后识别。

```sh
ffmpeg -i video.mp4 -vn -ar 16000 -ac 1 -c:a pcm_s16le speech.wav
python3 asr/transcribe.py speech.wav zh
```

输入为单声道、16 kHz、16 位 PCM WAV。最后一个参数可用 `zh`（中文）、`en`（英文）或 `auto`（根据首段可辨识人声检测语言，再用于后续片段）。已知语言时直接选择会更快。成功时标准输出为 JSON 数组，时间单位为秒。无可识别人声时返回空数组。错误写入标准错误流并返回非零退出码。转写引擎使用独立临时目录，正常退出或收到 SIGTERM 时清理临时文件。

长句的分行时间由模型片段时间、人声停顿和文字长度估算。人名、方言、多人同时说话、混合语种或背景音乐较响时可能识别错误，需要校对。处理速度取决于时长和 CPU 负载，建议服务端排队处理多次请求。

## 依赖与许可

- [whisper.cpp v1.8.2](https://github.com/ggml-org/whisper.cpp/tree/v1.8.2)，MIT 许可，详见 `licenses/whisper.cpp.txt`。
- [OpenAI Whisper](https://github.com/openai/whisper) 的 [small 多语种 Q5_1 权重](https://huggingface.co/ggerganov/whisper.cpp)，MIT 许可，详见 `licenses/Whisper.txt`。
- [Silero VAD](https://github.com/snakers4/silero-vad) 的 [v6.2.0 GGML 权重](https://huggingface.co/ggml-org/whisper-vad)，MIT 许可，详见 `licenses/Silero-VAD.txt`。
- [OpenCC ver.1.1.9](https://github.com/BYVoid/OpenCC/tree/ver.1.1.9/data/dictionary) 的原始词典 TSCharacters.txt 和 TSPhrases.txt，Apache 2.0 许可，详见 `licenses/OpenCC.txt`。
