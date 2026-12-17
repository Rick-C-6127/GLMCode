# GLMCode

免费、开源的 Windows AI 桌面工作台。选一个项目，用中文描述要改什么，检查每次文件变更。也可以随时切到聊天、语音或插画创作。

**[下载 Windows 版](https://github.com/Rick-C-6127/GLMCode/releases/latest) · [中文安装说明](安装说明.md) · [模型安装](models/README.md) · [第三方组件与设计参考](THIRD_PARTY_NOTICES.md) · [MIT 许可](LICENSE)**

![GLMCode 项目对话与变更审阅](docs/screenshots/02-edit.png)

<details>
<summary>查看更多界面截图</summary>

![项目首页](docs/screenshots/01-workspace.png)
![图像工具](docs/screenshots/03-images.png)
![深色模式](docs/screenshots/05-night.png)
![声明与许可](docs/screenshots/04-license.png)

</details>

截图使用示例项目和演示对话，图中的 Sol 模型需另行安装。

## 开始使用

1. 从 Releases 下载 `GLMCode-1.0.0-Windows-x64.zip`，将整个文件夹解压到可写目录。
2. 确认已安装 .NET 10 桌面运行时 x64 和 WebView2 运行时。打开 `GLMCode.exe`，选 Luna 即可在本地对话。
3. 需要更大的主模型或本地绘图时，关闭应用，运行 `Install-Models.cmd` 选择安装。离线机器也可以[从已有文件导入](models/README.md)。

Windows 包含本地推理引擎、Luna、语音和图像高清化组件。源码包提供编译和开发所需的项目代码。GLMCode 本体永久免费，无软件订阅或用量套餐。可选的外部 API 由服务商单独计费。

## 在一个窗口里完成工作

| 功能 | 使用方式 |
| --- | --- |
| Chat 与 Codex | 在普通聊天与项目工作之间切换。查看工具记录、文件差异和每轮任务结果。 |
| 工作区与权限 | 指定项目目录，根据任务选择权限。可检索代码、修改文件、执行命令，并在授权后操作桌面。 |
| 模型与协作 | 可选 Sol、自定义 GGUF 或 API。支持侧边聊天和子智能体分工。Luna 做主模型时不再向下委派。 |
| 本地语音 | 使用 SenseVoice 听写、Kokoro 朗读，也可以从迷你界面发出语音指令。 |
| 图像工具 | 高清化随包可用。选装 Animagine XL 4.0、LaMa 和 IS-Net 后可生成插画和修改选区。 |

## 数据、权限与许可

程序在安装目录的 `data/` 下保存个人资料、设置和对话。初次使用建议保留「请求批准」，先用测试项目熟悉文件读写和命令执行。外部 API 可能接收你在对话中提供的文件、图片和工具结果。离线搜索设置无法阻止其他应用或命令访问网络。

GLMCode 独立开发。交互参考 ChatGPT、Codex、OpenCode 及 Freefall。Luna 和 Sol 是 Qwen3.5 系列模型在本应用中的昵称。名称与参考不表示第三方的认可或背书。

自有代码采用 [MIT](LICENSE)。依赖、模型和素材适用各自条款，详见[来源和完整声明](THIRD_PARTY_NOTICES.md)。SenseVoiceSmall 由阿里巴巴集团及 FunAudioLLM 团队提供，适用 [FunASR 模型开源协议](licenses/FunASR.txt)。使用或分发 Animagine XL 4.0 须遵守 [CreativeML Open RAIL++-M 第 5 条及附件 A](licenses/Animagine-XL-LICENSE.md) 的用途限制。运行前请审阅模型输出和操作范围，备份重要文件。

Copyright (c) 2026 GLMCode contributors.
