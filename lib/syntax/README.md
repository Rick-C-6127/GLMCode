# GLMCode 离线语法检查器

`lib/syntax-check.mjs` 在独立进程中启动 Python 3.10 或更高版本。Windows 优先使用应用目录下的 `runtime/python/python.exe`，再查找当前用户及系统的标准 Python 安装目录。检查器不从项目目录、虚拟环境或 PATH 选择解释器。用户源码通过 UTF-8 标准输入传入。未安装解释器时，检查工具明确报告未完成，允许保留草稿。

- Python 使用 `compile` 编译字符串并丢弃代码对象，不执行脚本或导入项目依赖。
- YAML 使用 PyYAML 的 `compose_all` 检查多文档结构。只组装语法节点，不调用标签构造器或载入对象。字段含义、字段类型、重复键及配置约束不属于这项检查。
- SQL 使用 SQLGlot 静态解析常用 MySQL 与 SQLite 语句。不连接数据库，不执行 SQL，不验证表和字段、版本兼容性或数据库权限。静态解析器与目标数据库接受的语法可能不同。识别出的存储程序、客户端指令、模板占位符及无法解释的命令会报告未完成检查。
- 检查报告中的行号从 1 开始。运行时不可用、解析超时和确认的语法错误有各自的状态。

## 解析器来源

`parsers.pyz` 是普通 ZIP 源码包，供 Python 从固定路径导入。离线运行不需要联网、安装 pip 依赖或写入用户的 Python 环境。两个依赖均附有 MIT 许可证。

| 项目 | 原始发行文件 | 原始文件 SHA-256 | 许可证 |
| --- | --- | --- | --- |
| [PyYAML 6.0.5](https://pypi.org/project/PyYAML/6.0.5/) | `pyyaml-6.0.5-cp314-cp314-win_amd64.whl` | `141dbb7ddd9207ca020721adc8e4ab8ace1e05303a9c92d0d22f1a40201d30e1` | [pyyaml.LICENSE](pyyaml.LICENSE) |
| [SQLGlot 30.40.0](https://pypi.org/project/sqlglot/30.40.0/) | `sqlglot-30.40.0-py3-none-any.whl` | `508b8a662e360206b1c5559fba2576f081603a54248db888b623f4d8f89b5617` | [sqlglot.LICENSE](sqlglot.LICENSE) |

重建时先校验上表的发行文件哈希，按表内顺序从两个 wheel 依次取出 `yaml/`、`sqlglot/` 内的全部 `.py` 源码，保留相对路径，按各自的包内路径排序并使用 DEFLATE 压缩。未收录原生扩展、字节码或其他二进制模块。当前源码包 SHA-256 为 `33afbd34d6e7e86fad3002bcbf1b3f652f6a2f9b78a8ea1872ab57202d230e40`。
