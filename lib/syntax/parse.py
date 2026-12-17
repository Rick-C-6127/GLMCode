"""Offline syntax checker. Read source from stdin, never import or run a project."""

import json
import logging
import os
import re
import sys


def at(line, column, message):
    where = f"第 {line} 行" if line else ""
    if column:
        where += f"第 {column} 列"
    return {"error": (where + " " + message[:240]).strip()}


def check_python(text):
    try:
        # Compiling a string also catches misplaced return, break and await.
        # The code object is discarded without exec, imports or .pyc writes.
        compile(text, "<draft>", "exec", dont_inherit=True)
    except SyntaxError as error:
        return at(error.lineno, error.offset, error.msg)
    return {"ok": "Python 仅编译，未执行。"}


def check_yaml(text):
    import yaml

    try:
        # Compose representation nodes only. No tag constructors, even with
        # explicit Python tags, and no expansion into application objects.
        for _ in yaml.compose_all(text, Loader=yaml.SafeLoader):
            pass
    except yaml.YAMLError as error:
        mark = getattr(error, "problem_mark", None)
        issue = getattr(error, "problem", None) or "YAML 结构不完整。"
        return at(mark.line + 1 if mark else None, mark.column + 1 if mark else None, issue)
    return {"ok": "YAML 仅检查文档结构。"}


def sql_dialect(text, name):
    from sqlglot import Dialect, ErrorLevel, exp
    from sqlglot.errors import ParseError, TokenError

    dialect = Dialect.get_or_raise(name.lower())
    try:
        tokens = dialect.tokenize(text)
        # SQLGlot accepts some fragments useful in a query editor, including
        # empty SELECT lists and trailing commas. Files need complete statements.
        for i, token in enumerate(tokens):
            key = token.token_type.name
            following = tokens[i + 1].token_type.name if i + 1 < len(tokens) else "SEMICOLON"
            if key == "SELECT" and following in ("FROM", "SEMICOLON", "R_PAREN", "WHERE"):
                return at(token.line, token.col, "SELECT 缺少查询字段。")
            if key == "COMMA" and following in ("COMMA", "FROM", "R_PAREN", "SEMICOLON"):
                return at(token.line, token.col, "逗号后缺少字段或表达式。")
        trees = dialect.parser(error_level=ErrorLevel.IMMEDIATE).parse(tokens, text)
    except ParseError as error:
        detail = error.errors[0] if error.errors else {}
        message = detail.get("description") or "无法解析 SQL 语句。"
        message = re.sub(r"<(?:Token|class )[^>]+>", "", message).strip()
        return at(detail.get("line"), detail.get("col"), message)
    except TokenError:
        return {"error": "SQL 词法错误，请检查引号、注释和标识符是否闭合。"}

    starts = [t for i, t in enumerate(tokens) if t.token_type.name != "SEMICOLON"
              and (not i or tokens[i - 1].token_type.name == "SEMICOLON")]
    count = 0
    unsupported = False
    for tree in trees:
        if tree is None or isinstance(tree, exp.Semicolon):
            continue
        start = starts[count] if count < len(starts) else None
        line = start.line if start else None
        count += 1
        if isinstance(tree, exp.Command):
            # A raw command is SQLGlot's opaque fallback for vendor syntax.
            unsupported = True
        elif isinstance(tree, (exp.Column, exp.Alias, exp.Literal, exp.Anonymous)):
            return at(line, None, "缺少完整 SQL 语句，请检查语句开头的关键字。")
        elif isinstance(tree, exp.Update) and not tree.expressions:
            return at(line, None, "UPDATE 缺少 SET 赋值。")
        elif isinstance(tree, exp.Insert):
            if isinstance(tree.this, exp.Values):
                return at(line, None, "INSERT 缺少目标表。")
            if not tree.expression and not tree.args.get("default"):
                return at(line, None, "INSERT 缺少写入的数据或查询。")
        elif isinstance(tree, exp.Create) and isinstance(tree.this, exp.Schema) and not tree.this.expressions:
            return at(line, None, "表定义为空。")
    if unsupported:
        return {"skipped": "含解析器无法验证的方言命令，仅支持常用 MySQL 和 SQLite 语法。"}
    return {"ok": f"按 {name} 静态解析 {count} 条语句，未连接数据库或检查表结构。"}


def check_sql(text):
    # CLI directives and templates are not standalone SQL. Do not mistake
    # them for parser failures, or silently accept a partial tree.
    if re.search(r"(?im)^\s*(?:DELIMITER\b|\\[a-z]+|\.read\b|GO\s*$|"
                 r"CREATE\s+(?:OR\s+REPLACE\s+)?(?:TRIGGER|PROCEDURE|FUNCTION|EVENT)\b)"
                 r"|\{\{|\{%|#\{|\$\{|/\*!|%s\b|%\(\w+\)s\b", text):
        return {"skipped": "SQL 含模板、专用指令或存储程序，需要使用目标数据库对应的检查工具。"}
    mysql = sql_dialect(text, "MySQL")
    if "ok" in mysql:
        return mysql
    sqlite = sql_dialect(text, "SQLite")
    if "ok" in sqlite or "skipped" in sqlite:
        return sqlite
    return mysql


def main():
    if sys.version_info < (3, 10):
        return {"skipped": "需要本机 Python 3.10 或更高版本。"}
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), "parsers.pyz"))
    logging.disable(logging.CRITICAL)
    source = sys.stdin.buffer.read().decode("utf-8-sig")
    return {"python": check_python, "yaml": check_yaml, "sql": check_sql}[sys.argv[1]](source)


try:
    result = main()
except (RecursionError, MemoryError):
    result = {"skipped": "文件过大或嵌套层数过深。"}
except ImportError:
    result = {"skipped": "缺少离线语法解析器。"}
except Exception:
    result = {"skipped": "当前解析器无法验证该格式。"}
print(json.dumps(result, ensure_ascii=False))
