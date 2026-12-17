# 内置中文语音

GLMCode 使用 Kokoro-82M v1.1 中文版，采用 CPU 离线推理，输出 24 kHz 单声道音频。设置里的混合权重用于在推理前线性混合两个音色向量。原始权重不变，不会将用户录音作为训练样本。

## 模型与运行时

- [原始模型](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh) 与 [ONNX 权重](https://huggingface.co/onnx-community/Kokoro-82M-v1.1-zh-ONNX/tree/6cc0f0d2ebe369a68b0df87c2b65c1af8c0ac3e3) 使用 Apache-2.0 许可，随附 LICENSE。保留该版本原始的 tokenizer.json、onnx/model_quantized.onnx 与下列 voices 文件，均存放于本目录。
- model_quantized.onnx 的 SHA-256 为 a39469be791eeaa3089c1ed5e58b8731d1f2462ea0e7dae2bc44388e58f973d8。
- 使用 [pinyin-pro 3.29.5](https://www.npmjs.com/package/pinyin-pro/v/3.29.5) 处理拼音与多音字。dist/index.js 原样存放在 runtime/pinyin-pro.cjs，MIT 许可位于 runtime/pinyin-pro.LICENSE。中文声韵母映射遵循 [Kokoro 中文前端](https://github.com/hexgrad/misaki/blob/main/misaki/zh_frontend.py) 的词表格式。
- 复用 runtime/ort/node_modules/onnxruntime-node，无需另装 Python 或下载额外字典。

| 显示名 | 音色文件 | 显示名 | 音色文件 |
| --- | --- | --- | --- |
| 云栖 | zf_001.bin | 临川 | zm_009.bin |
| 知夏 | zf_002.bin | 远山 | zm_010.bin |
| 星遥 | zf_003.bin | 南风 | zm_011.bin |
| 若宁 | zf_004.bin | 书白 | zm_012.bin |

以上为应用内显示名称。内置中文朗读会分段处理长消息，数字按位读，混排的英文按字母读。实时语音和回复朗读使用相同的音色和权重。若希望系统统一朗读，可在设置的语音页选择系统离线音色。
