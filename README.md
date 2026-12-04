# 财报复核工作台 · Report Evidence Workbench

用中文查询英文财报，核对回答中的金额、期间、单位和出处。工作台会展示原始答复、PDF 物理页码与引文，方便检查某个数字取自哪一行。

Start with a question from the daily news, open a public filing or add your own, and check the answer against the original page. The local service also supports Ollama.

## 在手机或电脑上使用

在 Windows 上体验本次改版，双击同目录的「打开财报工作台.cmd」或「打开分账账本.cmd」。两者使用 Python 3 和同一台电脑的固定本地地址。其他系统可运行 `python3 preview.py finance` 或 `python3 preview.py split`。预览只监听本机，关闭服务器窗口即可停止。浏览器账本按地址保存，同一浏览器下次从同一入口打开可以继续使用。

第一次体验时，可以在财报首页选 Alphabet，点“查 2024 营业收入”，再对照官方 PDF 第 5 页。分账可先添加同行人，粘贴一张小票，核对每道菜由谁分摊，最后预览其中一人的清单。

**独立部署与升级**　把两个静态 ZIP 分别解压到 HTTPS 站点的目录，保留包内结构。例如用 `/reports/` 打开财报，用 `/expenses/` 打开分账。本机预览可使用 localhost。安装时从对应目录打开，浏览器会为两款产品建立各自的应用身份。用新版覆盖旧子目录后，若旧快捷方式打开的页面不对，可直接访问原目录，从该页重新安装。

如需保留现有资料，升级时请继续使用原浏览器及相同的协议、主机和端口。同一产品在同一来源的两个目录共用该浏览器里的历史资料，正式版和演示版如需各有一套数据，请使用不同子域名或不同本地端口。迁移前可从「账本备份」逐个活动下载备份，在新地址的空账本或新活动中导入。财报底稿可按公司导出 JSON，预览后在新设备上恢复摘录和复核记录。私有财报原件请另行保管，需要核对时重新选取原 PDF。

**查财报**　首页先显示每日公告。可以选腾讯控股、小米集团或 Alphabet 开始查，也可添加自己的原件，或在问题框粘贴截图。回答附原页链接；可比较的数值会提供同一原表行的上期对照。用中文搜英文表格时，可以选取文件中实际出现的英文行名。要请同事复核，只需在底稿里选好公司和“仍缺依据”，再导出。

**补记旅行账**　在草稿里展开“补记消费日期”可填写实际消费日。发生日和入账日分别保留。重新打开活动会记住所选币种，账单多时可按费用、成员或金额查找。拍照、选择图片和粘贴小票均先进入校对。

**在线体验**　从财报首页选择公告或直接查询公开年报。带案例编号的财报入口也提供该题的原始记录。分账可从文字记账开始，或直接打开小票识别与助手。[打开财报工作台](https://shuboyu0520.github.io/report-evidence-workbench/evidence-review.html) · [打开 SplitAgent](https://shuboyu0520.github.io/report-evidence-workbench/splitagent.html) · [拍照读账单](https://shuboyu0520.github.io/report-evidence-workbench/splitagent.html#scan) · [问分账助手](https://shuboyu0520.github.io/report-evidence-workbench/splitagent.html#assistant)

- **分账**　在「管理成员」里添加、改名、移出或恢复同行人。用中文记一笔费用，或手动选择均分、指定金额、百分比、按份数。可以先保存草稿，下次打开继续填。已入账的费用也能编辑，保存后会重新计算余额和结算建议。移出成员会保留对方参与过的账单和欠款。取消勾选「显示示例账单」即可只看自己的记录。AUD、CNY、USD 分币种统计。
- **按小票明细分账**　拍照或从相册选图后，对照原票核对品名、各行金额和实付总额。有漏项可以手动补填。逐项勾选参与的人，再选垫付人，即可看到这笔账里谁应还多少钱。例如菜品 90 元由三人分，饮料 30 元由其中两人分，三人各承担 45、45、30 元。缩略图和分摊明细随账单保存。首次识别会按需加载约 8.5 MB 的 OCR 组件。[下载示例小票](docs/studio/itemized-receipt-example.png)
- **跨币种分账**　票面和结算可分别选择 AUD、CNY、USD。填入实际汇率或联网取带日期的参考汇率，只向服务发送币种对。系统锁定本单汇率，先将总额换算并四舍五入到分，再按原约定分配尾分。小组余额只记一次结算币种。[Frankfurter 汇率来源](https://frankfurter.dev/)
- **AI 分账助手**　在草稿中补齐垫付人和分摊人，也可以问「按份数分，每人多少」。助手提供分摊明细，确认后入账。公开版使用设备端 BGE 中文语义模型识别分摊建议和工具意图，首次使用这类问法需加载约 35 MB。价格工具还可试算折扣和小费。自托管版可连接 Ollama。
- **财报**　从首页公告选择问题后，可以打开对应的公开年报，也可添加自己的 PDF、文本或截图。在「从原表选指标」里选择报表已有的年度和指标。找到了数值就查看对应的原表，证据不足时可打开原件选取引文，在「我的核对底稿」记录人工核对的结论和依据。
- **手机**　在 SplitAgent 点击「安装 App」。iPhone 可从 Safari 分享菜单选「添加到主屏幕」，Android 可从兼容浏览器安装。账本保存在当前设备的浏览器里。应用完成缓存后支持离线记账，识别和语义问答所需的文件会在各自首次使用时缓存。

五家公司的十道查数原题从 **4/10 提升至 10/10**。修复前为 4 对、1 错、5 拒答。复测使用相同文件与问题，逐题核对原始表行、期间、正负号和金额单位。[AMD 修复前后](https://shuboyu0520.github.io/report-evidence-workbench/evidence-review.html#cohort=amd&case=AMD01) · [六道失例分析及复现方法](evaluation/tech-reader-repair.md)

冻结后首次读取思科 FY2026 Q4 公告。**首测 1/8**，其中实际数值 0/5、下一季指引 0/1、披露判断 1/2。八道均返回证据不足，正确的一题是拒绝填报未单独披露的加拿大收入。该结果衡量对新公司表格的首次适应能力。[思科逐题盲测](https://shuboyu0520.github.io/report-evidence-workbench/evidence-review.html#cohort=cisco-first&case=C01) · [盲测前封存的八道题及评分标准](evaluation/cisco-tech-blind-preregistered.json)

[![SplitAgent 分账账本，含中文记账、成员余额和结算建议](docs/studio/split-preview.png)](https://shuboyu0520.github.io/report-evidence-workbench/splitagent.html)

分账交互参考 [Spliit](https://github.com/spliit-app/spliit) 与 [SplitPro](https://github.com/oss-apps/split-pro) 的分摊方式与余额展示。指定金额需凑齐总额，百分比需合计 100%。按权重分配时优先将尾分分给小数余数较大的成员，同余数按成员 ID 排序。财报交互参考 [RAGFlow](https://github.com/infiniflow/ragflow) 的引用溯源方式。设备上的 PDF 文本提取使用 [Mozilla PDF.js](https://github.com/mozilla/pdf.js)，随附 [Apache-2.0 许可证](docs/studio/vendor/PDFJS-LICENSE.txt)。

小票识别使用 [Tesseract.js 7.0.0](https://github.com/naptha/tesseract.js/releases/tag/v7.0.0)、同版本 WebAssembly 核心，以及 [Tesseract 语言数据](https://github.com/naptha/tessdata)的英文与简体中文权重。运行文件和许可证随项目放在 `docs/studio/vendor/ocr/`。

公开助手按需运行 [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5) 的[固定版本 INT8 权重](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781/onnx)与 [ONNX Runtime Web 1.22.0](https://www.npmjs.com/package/onnxruntime-web/v/1.22.0)。问题在设备上编码，与预先编码的分账示例比较。匹配不明确时助手会追问。金额来自账本计算，写入前由用户确认。执行 `node scripts/build_split_language_index.mjs` 可用随附权重重新生成示例索引。

<a id="app-api"></a>
## 运行 Agent 后端

按下文安装 Python 依赖并配置 Ollama，运行 `uv run uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000`。从 [分账工作台](http://127.0.0.1:8000/studio/splitagent.html) 或 [财报工作台](http://127.0.0.1:8000/studio/evidence-review.html) 打开同一套界面。Web、原生客户端或脚本可以使用 [OpenAPI 文档](http://127.0.0.1:8000/docs) 中的 JSON 和上传接口。

| 操作 | API | 结果 |
| --- | --- | --- |
| 创建分账会话 | `POST /api/studio/session` | 客户端保存响应的会话 Cookie，各会话账本隔离 |
| 查看和添加成员 | `GET /api/studio/members`、`POST /api/studio/members` | 新成员可作为付款人或分摊人 |
| 改名、移出和恢复成员 | `PUT /api/studio/members/{id}` | 提交当前版本和更新字段，成员 ID 继续关联历史账单 |
| 提取费用 | `POST /api/studio/drafts/parse` | 提交 `{"text":"晚餐共 96 澳元，三个人均摊。"}`。配置 Ollama 时返回模型字段和校验步骤 |
| 助手工具选择 | `POST /api/studio/assistant` | 提交 `{"question":"我想看看室友该把垫款还给谁","has_draft":false}`，返回受限工具名或使用说明。客户端执行只读计算或填入待确认草稿 |
| 预览分摊 | `POST /api/studio/drafts/quote` | 输入核对后的字段，返回每位组员的整数分值 |
| 保存和继续草稿 | `GET /api/studio/draft`、`PUT /api/studio/draft`、`DELETE /api/studio/draft` | 每个会话保存一份待处理草稿，确认入账前不计入余额 |
| 确认入账 | `POST /api/studio/entries` | 提交 `{id, data}`，一次草稿使用同一个 UUID。相同内容重试复用原记录，冲突返回 409 |
| 编辑已有账单 | `PUT /api/studio/entries/{id}` | 提交 `{version, data}`，成功后返回更新记录，版本过期返回 409 |
| 读取本会话的记录 | `GET /api/studio/entries` | 返回 SQLite 中持久化的账单。界面上的两笔固定示例不写入数据库 |
| 上传财报、提问 | `POST /reports` → `POST /reports/{id}/questions` | 表单上传后提交 `mode=reader` 的问题，返回答复、核验状态、引用页和实际工具调用 |

公开 Pages 将成员、草稿和账单保存在当前浏览器，使用设备规则提取自定义账单。自托管服务将同一会话的成员、草稿和账单保存在 SQLite。原有独立分账项目提供账号、邀请和多人协作。财报面板在显式提交时才向当前实例上传文件。

## 先看一道题 / Quick start

打开[温德姆案例](https://shuboyu0520.github.io/report-evidence-workbench/evidence-review.html#cohort=wyndham-replay&case=W14)，可以对照同一道题的两次答复，再到公告原页检查金额、期间和指引版本。下载仓库后，可用 `python -m http.server --directory docs 8080` 启动本地网页，或用 Python 3.10 以上版本在仓库目录运行以下命令。

```shell
python scripts/inspect_eval.py --cohort wyndham-replay --case W14
```

温德姆把 2026 年全年调整后 EBITDA 的指引下限提高了多少？公告第 5 页并排印着两组区间，旧版未能选出单元格。按更新栏读取，全年指引为 **740–745 百万美元**，此前为 **735–745 百万美元**。这两组数值共用上限，只检查上限无法识别取错栏。[温德姆原始公告](https://investor.wyndhamhotels.com/news-events/press-releases/detail/432/wyndham-hotels-resorts-reports-strong-third-quarter)

[![财报工作台内并排显示温德姆全年调整后 EBITDA 的复测答复、指引原行与页码](docs/evidence-review-preview.png)](https://shuboyu0520.github.io/report-evidence-workbench/evidence-review.html#cohort=wyndham-replay&case=W14)

```shell
python scripts/inspect_eval.py
python scripts/inspect_eval.py --cohort hyatt --failed
```

第一条显示评测概况，第二条列出新公司首测的失败样例。[逐题存档 JSON](evaluation/showcase.json) · [已上线的台积电联读案例](https://shuboyu0520.github.io/report-evidence-workbench/reader.html) · [三分钟实录](https://shuboyu0520.github.io/report-evidence-workbench/library.html#demo)

## 冻结评测 / Evaluation results

| 场景 | 查数与指引 | 披露状态 |
| --- | ---: | ---: |
| Booking，原题修复后复测 | 14/14 | 4/4 |
| Expedia，新公司首次作答 | 2/14 | 4/4 |
| Expedia，同一 PDF 与题目修复后复测 | 14/14 | 4/4 |
| Hilton，上一轮冻结后首次作答 | 3/14 | 4/4 |
| Hilton，同一 PDF 与题目修复后复测 | 14/14 | 4/4 |
| Wyndham，上一轮冻结后首次作答 | 3/14 | 4/4 |
| Wyndham，同一 PDF 与题目修复后复测 | 14/14 | 4/4 |
| Hyatt，本轮冻结后首次作答 | 3/14 | 4/4 |

Booking 同一组 14 道查数与指引题依次通过 2、10、14 道。最后一次修复涉及单季自由现金流、调整后 EBITDA、报告口径间夜增幅和固定汇率总预订额增幅。

Expedia 首测的 12 道漏答中，11 道未选出合格原表单元格，1 道在最终校验时把会计括号负数读成正数。修复后复测通过 12/12 道实际值和 2/2 道指引。另以原 PDF 回放 Booking、Airbnb、Uber、高通、台积电的 76 道既有题，答复、引文和状态逐题一致。[12 道漏答的原因与原表](evaluation/expedia-failure-review.md) · [76 道回放记录](evaluation/expedia-repair-regression.json)

希尔顿首测有 3 道错答、8 道拒答。修复后，特许经营与授权费收入、自有酒店业务收入分别定位到 815 和 304 百万美元，利息费用定位到利润表的 −184 百万美元。另 8 道均通过原页核验。用前 6 家公司的 94 道题回放，答复、引文、页码与验证状态逐题一致。[希尔顿 11 道题的原因与结果](evaluation/hilton-failure-review.md) · [94 道历史回放](evaluation/hilton-repair-regression.json)

温德姆首测通过 **3/12 道实际值**，分别为 GAAP 摊薄每股收益 1.33 美元、集团净利润 99 百万美元、单季自由现金流 100 百万美元。**两道全年指引均未通过**。其余 11 道有原表答案的问题都停在原表取数阶段，系统没有选出符合条件的单元格，最终拒答。披露判断通过 4/4。[温德姆原始公告](https://investor.wyndhamhotels.com/news-events/press-releases/detail/432/wyndham-hotels-resorts-reports-strong-third-quarter) · [11 道拒答与原表](https://shuboyu0520.github.io/report-evidence-workbench/evidence-review.html#cohort=wyndham&filter=failed)

温德姆的 11 道漏答经原题复测全部通过，覆盖合并利润表、分部表、地区运营表及全年更新指引。另回放 7 家公司的 112 道历史题，答案、引文、页码及验证状态逐题一致。[逐题根因与结果](evaluation/wyndham-failure-review.md) · [112 道历史回归](evaluation/wyndham-repair-regression.json)

新公司首测只上传凯悦新闻室的 8 页官方公告。实际值答对 2/12，分别是新开客房 3,808 间和 A 类普通股回购 147 百万美元。全年指引答对 1/2，正确读出调整后 EBITDA 为 1,170–1,200 百万美元。披露判断通过 4/4。其余 11 道均拒答，其中 7 道未选出合格单元格，1 道未识别正文的同比期间，2 道将截至日期的月日当作待校验的数字，1 道因附加引文不连续而丢弃了正确的 RevPAR 区间。[凯悦原公告](https://newsroom.hyatt.com/Q3-2026-Earnings-Results) · [11 道拒答及原文](https://shuboyu0520.github.io/report-evidence-workbench/evidence-review.html#cohort=hyatt&filter=failed)

*Wyndham is a replay of the same questions. Hyatt was evaluated once on preregistered questions with the frozen reader and the eight-page newsroom release. Disclosure questions are scored separately.*

<a id="run-reader"></a>
## 上传自己的报告 / Run the reader

安装 Python 3.12–3.14、uv 和 Ollama。启动 Ollama 服务后，在仓库根目录打开 PowerShell。

```powershell
ollama pull qwen3:4b-instruct
ollama pull qwen3-embedding:0.6b
$env:OLLAMA_MODEL='qwen3:4b-instruct'
$env:OLLAMA_EMBED_MODEL='qwen3-embedding:0.6b'
uv sync --frozen
uv run uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
```

打开[本机阅读器](http://127.0.0.1:8000/reader)，在「用自己的资料提问」中上传带文本层的 PDF 或 UTF-8 TXT，填写发布日期。选择主资料与研究截止日，提问后可查看原页引文、回答状态，并下载该次分析的输入与调用记录。

## 复现模型评测 / Reproduce a run

运行 `git rev-parse HEAD:app` 可查看应用目录的 Git 对象。模型摘要、推理参数、运行时间与历史回放数量见[本轮冻结记录](evaluation/wyndham-repair-release.json)。[上一轮冻结记录](evaluation/hilton-wyndham-release.json)保留了温德姆首测时的环境。

将[温德姆季度公告所附 PDF](https://investor.wyndhamhotels.com/news-events/press-releases/detail/432/wyndham-hotels-resorts-reports-strong-third-quarter)和[凯悦新闻室公告 PDF](https://newsroom.hyatt.com/Q3-2026-Earnings-Results?asPDF=1)分别保存为 `wyndham.pdf` 和 `hyatt.pdf`。保持 Ollama 运行，选择尚未存在的输出目录。

```shell
uv run python -m scripts.evaluate_reader --fixture evaluation/wyndham-reader-blind.json --file wyndham.pdf --out replay-wyndham
uv run python -m scripts.grade_wyndham_replay --fixture evaluation/wyndham-reader-blind.json --pdf wyndham.pdf --raw replay-wyndham/results.json --output replay-wyndham/graded.json
uv run python -m scripts.evaluate_reader --fixture evaluation/hyatt-reader-blind.json --file hyatt.pdf --out replay-hyatt
```

脚本核验 PDF 哈希，逐题调用上传与问答接口，并保存首次响应。复核时检查原表行列、符号、期间、单位和指引版本。[温德姆题集](evaluation/wyndham-reader-blind.json) · [凯悦题集](evaluation/hyatt-reader-blind.json) · [凯悦首测登记](evaluation/hyatt-preregistration.json)

## 贡献失败样例 / Contribute a case

欢迎提交可以复查的错答或漏答。请带上原始问题、研究截止日、发行人公开 PDF、物理页码和原答，说明判分依据。代码调整可附最小复现以及同题修复前后的结果。[贡献指南](CONTRIBUTING.md)
