# GLMCode 第三方组件、模型与界面参考

GLMCode 免费提供。由本项目作者编写并拥有相应权利的代码按 [MIT 许可证](LICENSE) 发布。再分发源码或程序时，请保留相应的版权、许可和免责文本。第三方软件、模型和素材各自适用原许可，表中的链接可用于查阅来源和完整条款。调用外部 API 可能产生由服务商收取的费用。

## 模型来源

Luna、Sol 是应用内的显示名。以下列出实际使用的模型及制作者。源码包不含模型权重。Windows 程序包内置 Luna、语音识别、语音合成和超分辨率组件。其他模型可用 `Install-Models.cmd` 按需下载或从本地导入。安装器按 [模型清单](models/catalog.json) 核对文件大小和 SHA-256。

| 模型和用途 | 原作者及来源 | 适用条款 |
| --- | --- | --- |
| GLM-3.5 Luna · 对话、编程、子智能体 | Qwen 团队的 [Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B)，采用 [Unsloth 的 GGUF Q4_K_M 量化版](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/tree/f6d5376be1edb4d416d56da11e5397a961aca8ae) | [Apache 2.0](licenses/Apache-2.0.txt) |
| GLM-3.5 Sol · 可选对话和编程模型 | 基于 [Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) 的社区衍生模型，选用 [ridloabelian 提供的 Qwen3.5-9B-Heretic GGUF Q4_K_M](https://huggingface.co/ridloabelian/Qwen3.5-9B-Heretic-GGUF/tree/427409ee05019e8649d97eb32318045ca8f6206a) | [Apache 2.0](licenses/Apache-2.0.txt) |
| SenseVoiceSmall · 语音识别 | 阿里巴巴集团、[FunAudioLLM 团队](https://github.com/FunAudioLLM/SenseVoice) 及 [csukuangfj 提供的 INT8 ONNX 版本和词表](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17) | [FunASR 模型开源协议 1.1](licenses/FunASR.txt) |
| Silero VAD · 语音活动检测 | [Silero Team](https://github.com/snakers4/silero-vad) | [MIT](licenses/Silero-VAD.txt) |
| Kokoro-82M v1.1 zh · 语音合成 | [hexgrad](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh) 和 [ONNX Community 量化版、词表及选用的音色文件](https://huggingface.co/onnx-community/Kokoro-82M-v1.1-zh-ONNX/tree/6cc0f0d2ebe369a68b0df87c2b65c1af8c0ac3e3) | [Apache 2.0](licenses/Apache-2.0.txt) |
| Real-ESRGAN · 图像超分辨率 | [Xintao Wang 等](https://github.com/xinntao/Real-ESRGAN)，采用 [universonic 的 ONNX 格式](https://huggingface.co/universonic/RealESRGAN) 中的 realesr-animevideov3 及 RealESRGAN_x4plus_anime_6B | [BSD 3-Clause](licenses/Real-ESRGAN.txt) |
| Animagine XL 4.0 · 可选图像生成 | [Cagliostro Lab](https://huggingface.co/cagliostrolab/animagine-xl-4.0)，基于 [Stability AI 的 SDXL](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0) | [CreativeML Open RAIL++-M](licenses/Animagine-XL-LICENSE.md) |
| LaMa · 可选局部修复 | [Samsung Research 等](https://github.com/advimman/lama) 和 [Carve 提供的 ONNX 文件](https://huggingface.co/Carve/LaMa-ONNX/tree/c3c0c9e468934d62e79c329e35d82dd09ff8c444) | [LaMa 项目许可](licenses/LaMa.txt) |
| IS-Net · 可选主体分割 | [Xuebin Qin 等的 DIS](https://github.com/xuebinqin/DIS)，采用 [Jellybox 提供的 ONNX 文件](https://huggingface.co/jellybox/isnet-general-use/tree/bc3706ce4ee38a3db2c3c58082a92582fcdfcfdc)，安装时将文件名简化为 `isnet-general-use.onnx` | [DIS 项目许可](licenses/IS-Net.txt) |

**SenseVoiceSmall** 的版权归阿里巴巴集团所有，版权声明见随附协议。使用、复制、修改或分享该模型及其衍生权重时须注明来源、作者并保留相关模型名称。该协议另有行为、终止及修订条款，请同时查看 [FunASR 上游协议](https://github.com/modelscope/FunASR/blob/main/MODEL_LICENSE)。

**Animagine XL 4.0** 的使用和分发条款通过引用纳入 [CreativeML Open RAIL++-M 第 5 条和附件 A](licenses/Animagine-XL-LICENSE.md) 的全部用途限制。使用该模型或衍生模型即须遵守相应条款。再分发或提供远程访问时，须向下游提供完整许可，明确告知并以具有约束力的条款传递用途限制，保留相应署名及版权、专利和商标声明，并显著标明修改过的文件。上述限制适用于相应模型及其衍生模型。

## 桌面程序、推理与语音

| 组件 | 集成方式和随附声明 |
| --- | --- |
| [Node.js v24.22.3](https://github.com/nodejs/node/tree/v24.22.3) | 本地服务运行时，[MIT 及内含依赖声明](licenses/Node.js.txt) |
| [.NET](https://github.com/dotnet/runtime) 和 [System.Numerics.Tensors 9.0.0](https://www.nuget.org/packages/System.Numerics.Tensors/9.0.0) | 桌面启动器和张量处理，[.NET MIT](licenses/dotnet-runtime.txt)、[Tensors MIT](licenses/System.Numerics.Tensors.txt) 和 [第三方声明](licenses/System.Numerics.Tensors-Notices.txt) |
| [Microsoft.Web.WebView2 1.0.3856.49](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3856.49) | 桌面网页容器的 SDK 和加载器，[许可](licenses/WebView2.txt) 和 [依赖声明](licenses/WebView2-Notices.txt) |
| [NAudio 3.3.0](https://github.com/naudio/NAudio) | Mark Heath 等的音频采集与处理库，[MIT](licenses/NAudio.txt) |
| [llama.cpp b13335](https://github.com/ggml-org/llama.cpp/releases/tag/b13335) | 本地 GGUF 推理服务，[MIT](licenses/llama.cpp.txt)、[ggml](licenses/ggml.txt) 和 [LLVM OpenMP 许可及例外](licenses/LLVM-OpenMP.txt) |
| [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-1248-c48ce01) | Vulkan 图像推理后端，[MIT](licenses/stable-diffusion.cpp.txt)。相关声明包括 [ggml](licenses/ggml.txt)、[WebM](licenses/libwebm.txt)、[WebP 及其子库](licenses/libwebp.txt) 和 [BoringSSL](licenses/boringssl.txt) |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | Microsoft [MIT](licenses/ONNX-Runtime.txt) 许可。分别附 [Node 1.22.0](licenses/ONNX-Runtime-1.22.0-ThirdPartyNotices.txt)、[Web 1.27.0](licenses/ONNX-Runtime-1.27.0-ThirdPartyNotices.txt)、[语音识别 1.27.1](licenses/ONNX-Runtime-1.27.1-ThirdPartyNotices.txt) 的第三方声明及 [语音包附带的许可](licenses/onnxruntime-sherpa.txt) |
| [sherpa-onnx 1.13.5](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v1.13.5) | Next-gen Kaldi 团队、小米及贡献者的语音识别运行库，[Apache 2.0](licenses/Apache-2.0.txt)。使用托管封装及上游 Windows x64 的 `no-tts` 原生构建，语音合成另由 Kokoro 完成 |
| 语音识别相关依赖 | [kaldi-native-fbank](licenses/kaldi-native-fbank.txt)、[kaldi-decoder](licenses/kaldi-decoder.txt)、[kaldifst](licenses/kaldifst.txt)、[simple-sentencepiece](licenses/simple-sentencepiece.txt)、[hclust-cpp](licenses/hclust-cpp.txt)、[nlohmann/json](licenses/nlohmann-json.txt)、[KissFFT 版权信息](licenses/KissFFT.txt) 与 [BSD 许可](licenses/KissFFT-BSD.txt) |
| 中文读音处理 | [pinyin-pro 3.29.5](https://github.com/zh-lx/pinyin-pro) 的发布文件在程序包内更名为 `pinyin-pro.cjs`，见 [MIT](licenses/pinyin-pro.txt)。中文音素转换参考 [Misaki](https://github.com/hexgrad/misaki/blob/main/misaki/zh_frontend.py) 的 [Apache 2.0](licenses/Apache-2.0.txt) 实现 |

本机安装的 .NET Desktop Runtime、Microsoft Edge WebView2 Runtime、Windows 组件、显卡驱动及可选 Python 解释器由各自发布方提供，适用其各自条款。

### 语音识别原生库校验

为便于复现，以下给出 [sherpa-onnx 官方发布文件](https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.5/sherpa-onnx-v1.13.5-win-x64-shared-MT-Release-no-tts-lib.tar.bz2) 及所用文件的 SHA-256。采用其他构建时，应按该构建实际包含的依赖重新检查许可。

| 文件 | SHA-256 |
| --- | --- |
| `sherpa-onnx-v1.13.5-win-x64-shared-MT-Release-no-tts-lib.tar.bz2` | `b279d43ddb09f845fc67a993678d4fed27d0ab325d3ef75e045c41d4fd05fb27` |
| `lib/sherpa-onnx-c-api.dll` | `27336564da6c3952fea5108e6d0ff1e5691537754cb33ac8576b7ee2e1290878` |
| `lib/onnxruntime.dll` | `b9f6713c3602a4742680a7e6a77e3f9ac4a676ad9447bce609e53efcda795d7e` |

## 界面、图像处理和语法检查

- 界面图标选自 [Lucide Static 0.468.0](https://github.com/lucide-icons/lucide)，按应用需求整理为图标模块。保留 [Lucide 的 ISC 许可](licenses/Lucide.txt) 及 [Feather 的 MIT 许可](licenses/Feather.txt)。
- Markdown 渲染使用 [Marked 17.0.5](https://github.com/markedjs/marked/tree/v17.0.5)，详见 [Marked 和相关贡献者声明](licenses/Marked.txt)。
- 动画图像放大采用 bloc97 的 [Anime4K CNN x2 S](https://github.com/bloc97/Anime4K/blob/master/glsl/Upscale/Anime4K_Upscale_CNN_x2_S.glsl)，将卷积参数布局和着色器适配到网页模块，保留 [MIT 许可](licenses/Anime4K.txt)。
- `lib/syntax/parsers.pyz` 包含 [PyYAML](https://github.com/yaml/pyyaml) 6.0.5 和 [SQLGlot](https://github.com/tobymao/sqlglot) 30.40.0 的 Python 模块，分别保留 [PyYAML 许可](licenses/PyYAML.txt) 和 [SQLGlot 许可](licenses/SQLGlot.txt)。

## 功能与页面参考

对话、项目导航、模型选择、工具记录、变更审阅、审批、图像页和迷你语音界面的交互设计参考 [ChatGPT](https://chatgpt.com/) 与 [OpenAI Codex](https://openai.com/codex/)。电脑操作中的界面观察和指令执行流程参考 [Freefall](https://github.com/walidboulanouar/freefall)，附 [上游许可](licenses/Freefall.txt)。工作区文件工具的命名和参数设计参考 [OpenCode 工具文档](https://opencode.ai/docs/tools/)。这些交互在 GLMCode 中独立实现。

可选的对话风格预设由本项目编写，参考 [OpenAI Model Spec](https://model-spec.openai.com/)、[DeepSeek 使用条款](https://cdn.deepseek.com/policies/zh-CN/deepseek-terms-of-use.html) 和 [Claude’s Constitution](https://www.anthropic.com/constitution) 等公开资料。预设不代表服务商的内部提示词或官方政策。

GLMCode 是独立社区项目。产品名和商标归各自权利人所有，提及第三方仅用于说明来源、兼容性和设计参考，不表示存在隶属关系、合作或背书。使用外部服务前，请核对服务条款、数据传输范围和可能的费用。运行命令、改写文件或授权电脑操作前，请审阅操作范围并备份重要数据。
