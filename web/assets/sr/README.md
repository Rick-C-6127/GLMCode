# 本地图像超分辨率模型

这两个 FP32 模型采用 [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) 的 ONNX 版本。相关文件遵循 [BSD 3-Clause 许可](Real-ESRGAN-LICENSE.txt)。文件来自 [universonic/RealESRGAN](https://huggingface.co/universonic/RealESRGAN/tree/main) 的镜像，已核对原仓库公布的 SHA-256。下列链接仅供核验来源，运行时读取安装目录中的文件。

| 文件 | 用途 | 字节数 | SHA-256 |
| --- | --- | ---: | --- |
| [RealESRGAN_x4plus_anime_6B_fp32.onnx](https://huggingface.co/universonic/RealESRGAN/blob/main/RealESRGAN_x4plus_anime_6B_fp32.onnx) | 动漫插画四倍放大 | 17,940,340 | `02dd2b6bf200f50ac95dfd4c2e03210a66c912001fb9639d8081d23519a10f13` |
| [realesr-animevideov3_fp32.onnx](https://huggingface.co/universonic/RealESRGAN/blob/main/realesr-animevideov3_fp32.onnx) | 轻量动漫画面四倍放大 | 2,493,261 | `0a25cdd3cdfded5566850fe9d9dcb5e08335fbf2e7bb0da73adbb12b020c7ba2` |

在项目根目录运行 `Get-FileHash -Algorithm SHA256 -Path .\web\assets\sr\*.onnx` 可离线复核。若文件缺失或校验值不符，从可信的离线安装包恢复对应文件。
