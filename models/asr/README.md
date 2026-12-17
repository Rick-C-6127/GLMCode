# 中文离线语音识别

GLMCode 的输入框、实时语音与语音指挥都通过桌面程序中的 `OfflineDictation` 处理。麦克风输入采用 16 kHz 单声道 PCM。Silero VAD 负责检测语音起止，SenseVoice Small 按普通话解码。模型在本机 CPU 上运行，退出监听后识别进程释放内存。程序只向界面传递音量、识别结果和状态。听写临时文本只作预览。

## 运行文件

部署时将以下文件保留在 `models/asr` 下。权重单独分发，重新构建桌面程序不会重新下载模型。

| 文件 | 来源 | SHA-256 |
| --- | --- | --- |
| [model.int8.onnx](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/blob/main/model.int8.onnx) | SenseVoice Small INT8 | `c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51` |
| [tokens.txt](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/blob/main/tokens.txt) | 上述模型配套词表 | `f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc` |
| [silero_vad.onnx](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx) | Silero VAD | `9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6` |

[SenseVoice](https://github.com/FunAudioLLM/SenseVoice) 的模型许可见 [FunASR-LICENSE.txt](FunASR-LICENSE.txt)。[Silero VAD](https://github.com/snakers4/silero-vad) 许可见 [silero-LICENSE.txt](silero-LICENSE.txt)。桌面端引用 [sherpa-onnx](sherpa-onnx-LICENSE.txt)、[ONNX Runtime](../../licenses/ONNX-Runtime.txt) 和 [NAudio](NAudio-LICENSE.txt)。

## 离线测试

先构建桌面程序，然后在工作区运行 `./runtime/node.exe --test tests/dictation-level.test.mjs`。可用 `GLM_ASR_EXE` 指向包含配套模型目录的测试程序。测试使用合成音频和静音数据，不访问麦克风。
