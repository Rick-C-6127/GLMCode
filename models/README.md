# 模型清单

Windows 版已附带 Luna、SenseVoiceSmall、Kokoro 和高清化组件。安装器只管理下表五个权重。双击安装目录下的 `Install-Models.cmd` 选择需要的模型，完成后重启 GLMCode。

| 参数 | 模型 | 大小 | 用途 |
| --- | --- | ---: | --- |
| `luna` | Luna · Qwen3.5-2B | 1.19 GiB | 随 Windows 版提供，可作主模型或子智能体 |
| `sol` | Sol · Qwen3.5-9B 社区版 | 5.29 GiB | 适合较复杂任务，可向 Luna 委派 |
| `image` | Animagine XL 4.0 | 6.46 GiB | 本地生成插画 |
| `edit` | LaMa、IS-Net | 0.36 GiB | 选区修复、主体分割 |
| `all` | 以上所有权重 | 13.31 GiB | 已安装并校验通过的会跳过 |

## 离线导入

在联网设备上从下列链接下载，按左侧名称保存到同一个目录。以 `E:\Models` 为例，在已解压的 GLMCode 根目录打开 PowerShell，执行 `.\Install-Models.cmd all "E:\Models"`。若只导入单组，请把 `all` 改成表格中的参数。无需复制其他用户的数据库或 API 配置。`.\Install-Models.cmd verify` 在本地校验以上权重，未安装的会单独列出。

- [Qwen3.5-9B-Heretic-Q4_K_M.gguf](https://huggingface.co/ridloabelian/Qwen3.5-9B-Heretic-GGUF/resolve/427409ee05019e8649d97eb32318045ca8f6206a/Qwen3.5-9B-Heretic-Q4_K_M.gguf)
- [Qwen3.5-2B-Q4_K_M.gguf](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf)
- [animagine-xl-4.0.safetensors](https://huggingface.co/cagliostrolab/animagine-xl-4.0/resolve/2b7c1b397761bf5bd3cc42e5b39ec99314a75a96/animagine-xl-4.0.safetensors)
- [lama_fp32.onnx](https://huggingface.co/Carve/LaMa-ONNX/resolve/c3c0c9e468934d62e79c329e35d82dd09ff8c444/lama_fp32.onnx)
- [isnet-general-use.onnx](https://huggingface.co/jellybox/isnet-general-use/resolve/bc3706ce4ee38a3db2c3c58082a92582fcdfcfdc/isnet-general-use_1024.onnx)

IS-Net 上游文件带 `_1024` 后缀，手动保存时请改为 `isnet-general-use.onnx`。完整版本、下载地址和 SHA-256 见 [catalog.json](catalog.json)。

使用或分发 Animagine XL 4.0 必须遵守 [CreativeML Open RAIL++-M 的第 5 条及附件 A](Animagine-XL-LICENSE.md)。其他模型的来源及条款见 [第三方声明](../THIRD_PARTY_NOTICES.md)。另见[绘图](生图模型.md)、[语音识别](asr/README.md)和[中文朗读](kokoro/README.md)说明。
