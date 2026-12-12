# 分馆目录与引文核对
各分馆使用本地目录卷著录藏品、旧编号和相互关系。目录采用限定的 XML，根为 `directory`，其中的 `branch` 含指定编号的 `folder`，卷件、旧号及关联记录分别用 `piece`、`alias`、`link` 表示。卷件含一个文字标题。允许使用内置 XML 字符实体和合法数字字符引用。本应用只读取本地清单指向的目录，不读取外部标记。目录错误会显示范围，先前已经封闭的有效条目继续保留。
公开查找按分馆和卷夹所管的编号确认归属，旧号只能引用实际存在且合法公开的卷件，馆内限定的材料留在原处。找到的公开结果及必要的可追溯关系可出具独立验回的材料。真实资料不参与案例，示例中的文字与编号均为合成。

准备好的环境中执行 `npm test` 和 `npm run acceptance` 检查解析、分馆判定及历史回执。清单为 JSON 数组，其元素需要 `source` 和 `path`。时间使用虚构的观察分钟。

```sh
npm run build
node dist/src/main.js lookup manifest.json 1 NORTH MAIN FORMER 40
node dist/src/main.js search manifest.json 4096 侨信 40 20
node dist/src/main.js issue manifest.json 4096 NORTH MAIN FORMER 40 8192 archive.json
node dist/src/main.js open archive.json
node dist/src/main.js revisit manifest.json 4096 archive.json
```
