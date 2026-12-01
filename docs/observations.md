# 宽基 ETF 跟踪站观测点调研

核查日期为 2026 年 12 月 1 日（北京时间）。根据原站公开页面、运行时展示和浏览器正常加载的数据响应核对指标。原站的观察池为 34 只核心宽基 ETF，行情列表另有 1 只扩展，热门宽基分时模块默认合计 10 只，异常放量监控覆盖 12 只。各模块使用各自的统计范围。 [原站首页](https://dog.etftrack.cc.cd/#market-overview)

## GitHub 项目对比

在 GitHub 按域名、`ETF 份额变化` 和 `国家队 ETF 汇金跟踪` 检索，未发现能验证为原站源码的仓库。以下项目能覆盖部分观测点。许可核对使用 GitHub 仓库元数据和默认分支文件树。

| 项目 | 覆盖与可参考之处 | 许可与差异 |
| --- | --- | --- |
| `yipeng-git/a-share-monitor` | 沪深 ETF 日频份额、指数收盘点位双轴对照。默认 12 只、6 组。Python 采集、SQLite 存储、年度 JSON 导出、静态页面。沪市按日回填，深市按报表区间分批拉取 | MIT。适合参考份额采集、回填和图表的数据契约。盘中、成本盈亏、两融、期货和黄金需要补充。 [仓库](https://github.com/yipeng-git/a-share-monitor) · [许可证](https://github.com/yipeng-git/a-share-monitor/blob/main/LICENSE) |
| `Xiaoyuan-Liu/national-team-position` | 上交所 6 组宽基 ETF，以周或月抽样份额，叠加指数价格，导出图表和 JSON | MIT。适合参考批量分析，覆盖范围限于沪市，抽样频率也无法恢复逐日净申赎。 [仓库](https://github.com/Xiaoyuan-Liu/national-team-position) · [许可证](https://github.com/Xiaoyuan-Liu/national-team-position/blob/main/LICENSE) |
| `wj624/national-team-etf-flow` | 35 只、13 类，可核对指数聚合、最新日与区间汇总、K 线联动、回填和缺数处理 | 未查见明确许可。其金额用净值换算，原站历史统计用收盘价换算。其报表所称「倍量」基准也不同，无法直接对照原站的成交额倍量。 [仓库与计算说明](https://github.com/wj624/national-team-etf-flow) · [其上游](https://github.com/wwww1998/national-team-etf-flow) |
| `BRFG/etf-tracker` | 宽基版 18 只，另有行业版。适合核对交易所份额、单位换算、上市首日、5 日／20 日和历史分位 | 未查见明确许可。核心统计统一以亿份计，范围和金额口径与原站存在差异。 [仓库与口径](https://github.com/brfg/etf-tracker) |
| `xhxie123-maker/national-team-tracker` | 每日份额、成交放量、净流入、折溢价、持有人字段和 GitHub Actions 采集 | 未查见明确许可。偏收盘后监控，持有人字段由项目手动录入，须以基金定期报告核对。 [仓库](https://github.com/xhxie123-maker/national-team-tracker) |

## ETF 份额、成交和历史持仓

ETF 份额来自一级市场申赎及份额调整。二级市场成交指标刻画挂单被主动买单或卖单成交的方向。第三类证据是基金定期报告，截至报告期末才有带名称的持有人明细。三类数据需要同时保留各自的日期和范围，成交方向及份额变化均无法定位账户。 [上交所 ETF 交易机制](https://etf.sse.com.cn/fund/learning/knowledge/c/5704300.shtml) · [原站口径](https://dog.etftrack.cc.cd/#data-method)

| 观测点 | 字段、算法与时间口径 | 数据出处 |
| --- | --- | --- |
| 首页盘中方向 | 重点池成交额、主动买入、主动卖出、净额与占比。单只 ETF 可按外盘量、内盘量各占两者之和的比例拆分成交额，再按池求和。净额占比绝对值不超过 3% 表示接近，达到 12% 表示明显偏向，中间为偏买／卖。原站标注每 20 秒重新采集，显示行情源时间 | [原站首页](https://dog.etftrack.cc.cd/#market-overview) · [腾讯行情](https://gu.qq.com/) |
| 首页核心池概况 | 核心池当日累计成交、20 日均成交额和经过盘中同刻进度校正的倍数。规模加权涨跌为 `Σ(现价涨跌幅 × ETF 规模) ÷ Σ(ETF 规模)`，覆盖池内行情。开盘钟及盘前／午间／收盘状态需遵循交易日历；休市展示有效快照与对应时点 | [原站首页](https://dog.etftrack.cc.cd/#market-overview) |
| 盘中时点回放 | 关联上证指数点位、相对昨收涨跌及买卖方向。现场页面标注历史分钟按价格涨跌推算，最新时点使用内外盘快照。两种方法各自显示，跨方法的数值跳变需要保留提示 | [原站回放](https://dog.etftrack.cc.cd/#flow-replay) |
| 每日份额变化与单日明细 | 逐只 ETF 取同一份额序列相邻有效观测差，再对核心池求和（亿份）。每只 ETF 的历史净申赎金额为 `Δ份额 × 当日收盘价`（亿元），盘中提示以页面所示当前价估算。明细还含成交量、成交额及腾讯收盘快照拆分的主动买／卖。无有效快照保留缺失。跨交易日缺口要展示起点，避免把多日变化误计为单日 | [原站份额走势](https://dog.etftrack.cc.cd/#share-trends) · [上交所 ETF 规模](https://www.sse.com.cn/market/funddata/volumn/etfvolumn/) · [深交所基金列表](https://fund.szse.cn/marketdata/fundslist/index.html) |
| 年度与月末份额 | 使用期内末次有效交易日，未结束期间显示最新有效点。记录合计份额、实际取数日、覆盖只数及标的集合，月差仅在两期口径一致时可对比。年末可叠加上证、创业板、科创 50 指数点位，同日没有指数行情则保留空值 | [原站年度与月度](https://dog.etftrack.cc.cd/#pool-period) |
| 份额基准指数 | 取观察区间首个有效持仓合计为 100，序列为 `当日合计 ÷ 首日合计 × 100`。随区间选择重设基准。新基金加入、缺报或份额折算都会影响数值解释 | [原站份额走势](https://dog.etftrack.cc.cd/#share-trends) |
| 份额、价格与指数对比 | 按跟踪指数分组，对当日有份额的核心 ETF 求和。另显示代表 ETF 日收盘价与可选官方指数日点位，三者采用各自的单位和坐标。代表基金有独立的跟踪偏离和分红，指数点位也无法直接与基金价格相除解释 | [原站分组走势](https://dog.etftrack.cc.cd/#index-shares-card) |
| 轮次成本、市值和盈亏 | 原站保留自动本轮、上一轮 `2024-01-01` 至 `2025-12-31`、自定义区间入口。目标量为起始日之后份额变化所代理的新增持仓，模块定义估算成本、剩余市值、盈亏与同期指数收益。现场模块隐藏，尚未验证自动分轮、减仓计价及分红算法。采用独立模型时应公开其假设 | [原站轮次估算](https://dog.etftrack.cc.cd/#national-team-pnl) |
| 按交易日合计份额统计 | `估算申购 = Σ(max(Δ份额, 0) × 收盘价)`，`估算赎回 = Σ(max(−Δ份额, 0) × 收盘价)`，净额为两者之差。成交倍量用当日成交额除以前 20 个交易日平均额；历史缺成交额可按收盘价 × 成交量估算并标明。可按日期展开逐只来源与明细 | [原站日统计](https://dog.etftrack.cc.cd/#share-statistics) |
| 资金动向 | 按跟踪指数、单只 ETF 汇总最新日、近一周、近一月、年初以来的估算金额。日矩阵展示最近 10 个交易日逐只变化。区间金额逐日先用各日价格换算再累加。公开数据响应包含实际起始、截止日期和交易日数，界面应随区间保留 | [原站资金动向](https://dog.etftrack.cc.cd/#capital-flow) |
| 年报历史标签 | 原站展示 2025 年报前十大持有人内的汇金份额，按 ETF 或跟踪指数汇总。以 510300 为例，2025-12-31 年报列汇金资管 37,858,474,974 份、汇金投资 35,654,598,859 份，合计约 735.13 亿份。录入需保留报告期末、机构原名、单位和报告链接，未列示宜留空 | [原站资金动向](https://dog.etftrack.cc.cd/#capital-flow) · [510300 的 2025 年报，第 75 页](https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-03-31/510300_20260331_W6CZ.pdf#page=75) |
| 重点 ETF 行情 | 现价、涨跌、规模、成交额、20 日均额倍数、主动净买入估算、最近两次有数据日成交额变化、30 日成交额、年报标签，支持检索和排序。页面标注现价、涨跌及成交额每 20 秒刷新，份额独立按披露更新。规模采用价格或净值换算时需要注明口径 | [原站行情表](https://dog.etftrack.cc.cd/#etf-watchlist) · [上交所市场数据口径](https://etf.sse.com.cn/marketdata/) |

## 市场及跨资产观测

| 观测点 | 字段、算法与时间口径 | 数据出处 |
| --- | --- | --- |
| 沪深京全天量能预估 | 股票成交额由沪市、深市及北交所股票合计，排除基金与债券。对每个盘中时点，用近 5 个完整交易日各自的 `同刻累计 ÷ 当日全天` 比例求平均，再以 `今日同刻累计 ÷ 平均进度` 推算全天。较昨日同刻直接比较两天同分钟累计；曲线的预测涨跌以昨日全天额为基准。首段基数小，缺市场、缺完整日或进度为零应标记 | [原站市场量能](https://dog.etftrack.cc.cd/#market-volume) · [新浪行情](https://finance.sina.com.cn/stock/) · [北交所股票统计](https://www.bse.cn/static/statisticdata.html) |
| 10 只热门 ETF 分时成交 | 默认显示 10 只合计，可切换单只。两日均有数据的相同基金才计入合计，比较今日各时点累计成交额与上一交易日同刻的差额和百分比。底层历史为新浪 5 分钟 K 线，今日尾点可用腾讯最新累计成交额补齐。累计成交额为交易规模 | [原站实时成交](https://dog.etftrack.cc.cd/#etf-turnover) |
| ETF 异常放量 | 实地加载为 12 只、每 15 秒刷新。同刻倍数为今日累计成交额除以前 4 个完整交易日同刻均额。最强 15 分钟取今日已完成窗口与历史对应时段比率的最大值。最长放量按滚动 15 分钟比率 ≥2 的连续分钟数统计，午休切断。显示近 4 日均额、每行源时间和状态，异常保留旧值并标记，切到后台暂停请求 | [原站实时监控](https://dog.etftrack.cc.cd/#etf-monitor) · [腾讯行情](https://gu.qq.com/) |
| 60 日乖离率 | 未复权日收盘价计算 `(收盘价 ÷ 最近 60 个交易日收盘均价 − 1) × 100%`，均线含当天。逐序列记录日期，少于 60 个有效收盘点时留空。东财微盘股概念 `BK1158` 与其他供应商的微盘股指数存在成分与口径差异 | [原站乖离率](https://dog.etftrack.cc.cd/#market-bias) · [东财微盘股板块](https://data.eastmoney.com/bkzj/BK1158.html) |
| 融资和融券 20 日变化 | 分别用每日余额相对 20 个交易日前计算变化率。图尾当日标注相对上一交易日。融券余额以金额计，受未还证券价格及数量共同影响 | [原站融资融券变化](https://dog.etftrack.cc.cd/#margin-changes) · [上交所余额定义](https://www.sse.com.cn/market/othersdata/margin/sum/) |
| 融资和融券每日余额 | 按日展示最近一年沪深两市余额、区间高低和最近一日变动。两条曲线分别缩放，坐标单位和刻度需要保留。融券余额字段以元为单位，与股票、份或手计的融券余量需分别存储 | [原站每日两融](https://dog.etftrack.cc.cd/#margin-daily) · [东方财富市场合计](https://data.eastmoney.com/rzrq/total.html) |
| 融资年度及月／日下钻 | 年末融资余额、同比、负债户数、人均负债、年内峰谷及日期。未完结期间取最新披露值。`融资余额（亿元） ÷ 有融资融券负债投资者（万户） = 人均负债估算（万元）`。月度与上月末对照，逐日与上一有数据日比较且可跨月。负债户数缺失或为零时人均值留空 | [原站年度两融](https://dog.etftrack.cc.cd/#margin-annual) · [东方财富两融账户统计](https://data.eastmoney.com/rzrq/zhtjday.html) |
| 股指及国债期货持仓力道 | 关注 IF、IH、IC、IM 与可展开的国债期货类别。各品种展示多头、空头各自前 20 名合计和较前日变化，以手计。多空排名独立，聚合前须区分品种汇总与合约记录，避免重复计入。页面披露通常 18:00 后更新、延迟则次日补采。现场模块隐藏，未核对原站最新数值及分合约方式 | [原站持仓排名](https://dog.etftrack.cc.cd/#futures-rank-card) · [中金所成交持仓排名](https://www.cffex.com.cn/ccpm/) |
| 黄金分时及 K 线 | 美元／金衡盎司与人民币／克、日／周／月／年 K 线。原站日内涨跌量以北京时间当天首个有效采样为基准，高低值取当天实际采样。`人民币/克 = 美元/金衡盎司 × 当前 USD/CNY ÷ 31.1034768`。原站按当前汇率折算，线形与逐日使用历史汇率的人民币序列会不同。XAUS 文档标明现货端点边缘缓存约 60 秒 | [原站黄金走势](https://dog.etftrack.cc.cd/#gold-trends) · [XAUS API](https://xaus.com/api/) |
| 中国黄金储备与其他宏观指标 | 原站链接外部子站，储备按月发布，数量单位为万盎司；外链还包括水贝黄金买价估算、M1–M2 剪刀差、国债收益率、LPR、CPI 和油价。此清单只记录其入口，数据范围由对应子站决定 | [行情子站](https://market.etftrack.cc.cd/#gold-reserves-section) · [国家外汇管理局](https://www.safe.gov.cn/safe/gfcbzc/) |

## 数据接入与复算校验

- **浏览器取数抽查**。原站页面正常加载时，`/api/live-flow` 返回 2026-12-01 盘中快照及 35 只行情记录，`/api/flow-overview` 的最近份额日期则为 2026-11-30，并返回 34 只、12 个跟踪指数和 10 个交易日矩阵。`/api/dashboard` 同时包含报价、当前份额、上一有效份额日期和覆盖量。另观察到 `/api/pool-stats`、`/api/index-shares`、`/api/index-quote`、`/api/market-volume`、`/api/live-turnover` 和 `/api/market-history`，用于确认数据形状。独立 HTTP 客户端请求部分路径时收到 403，因此这些路径只作为原站观察证据，持续采集应接交易所与行情源。 [原站](https://dog.etftrack.cc.cd/)
- **沪深份额**统一入库为份，显示时除以 `1e8` 转亿份。上交所 `TOT_VOL` 单位为万份，深交所日频规模报表字段单位为份。AKShare 官方文档区分沪市指定日期接口 `fund_etf_scale_sse`、深市最新列表 `fund_etf_scale_szse`、深市区间日频规模 `fund_scale_daily_szse`。深市历史按窗口回拉，保存报表的统计日期和获取时间。规模金额、份额与基金净值要用独立字段。 [上交所基金专栏](https://www.sse.com.cn/assortment/fund/home/) · [深交所 ETF 规模](https://www.szse.cn/market/fund/volume/etf/index.html) · [AKShare 公募基金数据](https://akshare.akfamily.xyz/data/fund/fund_public.html)
- **上游通路验证**。取样日期 2026-11-27。上交所返回 938 行，510300 的 `TOT_VOL = 5,763,738.77` 万份，即 `576.373877` 亿份。同日深交所日频报表返回可解析的 Excel 工作簿。新浪上证指数日线与 XAUS 人民币克价均有有效响应。中金所 HTTPS 连接在本机出现 TLS 错误，随后通过交易所公开的 HTTP CSV 取得 11 月 30 日八个品种的排名。 [上交所 ETF 规模](https://www.sse.com.cn/market/funddata/volumn/etfvolumn/) · [深交所 ETF 规模](https://www.szse.cn/market/fund/volume/etf/index.html) · [上证指数行情](https://finance.sina.com.cn/realstock/company/sh000001/nc.shtml) · [XAUS 现货接口](https://xaus.com/api/) · [中金所 IF 样本](http://www.cffex.com.cn/sj/ccpm/202611/30/IF_1.csv)
- **口径识别**需要观察池版本、交易日、来源时间、份额生效日、统计覆盖、数值单位和估算方法。复算例 `份额增加 0.80 亿份 × 收盘 4.20 元 = +3.36 亿元`。同一日成交 10 亿元且内外盘各半时，主动净买入估算为 0，两值可以同时成立。拆分、合并和份额折算应由公告或调整记录标注。 [原站日统计](https://dog.etftrack.cc.cd/#share-statistics) · [上交所 ETF 交易机制](https://etf.sse.com.cn/fund/learning/knowledge/c/5704300.shtml)
- **历史对账**使用同一基金、同一交易日、同一价格口径与覆盖集合。新上市首笔只作为份额基线，跨交易日跳变记为区间变化。缺报用空值并保留最近有效时间。若将成交价改为单位净值，应把金额另列，避免与原站收盘价公式直接比较。 [原站方法](https://dog.etftrack.cc.cd/#data-method) · [对照项目的净值法](https://github.com/wj624/national-team-etf-flow)
- **实时对账**把日内累计量、区间成交量和同刻历史基准拆开保存。行情快照、历史分钟、官方日统计及报告披露各自有时效，缓存与接口恢复时须保持各序列时间戳，避免旧快照被显示为实时行情。 [原站实时监控](https://dog.etftrack.cc.cd/#etf-monitor) · [原站重点行情](https://dog.etftrack.cc.cd/#etf-watchlist)
- **独立实现对账**。11 月 30 日较上一交易日的 34 只核心 ETF 份额合计变化为 −49.394 亿份，按两位小数与 Craft Anything 采集的页面值 −49.39 亿份一致。核验页提供逐只底表和 CSV。 [原站份额走势](https://dog.etftrack.cc.cd/#share-trends)

## 独立实现补充验证

- **北交所逐只汇总**。东方财富提供北证 A 股列表和逐只成交额。分页完成后核对条目数、去重和成交时间，按北交所 920 号段并结合上市日期筛出当天已上市股票。12 月 1 日筛出 359 只，东方财富和腾讯逐只合计约为 180.9241 亿元，收盘快照的双源差额约 12 元。北京全量分钟历史自本机开始采样起积累，未达到五个完整同刻样本时，预测单独以北证50估计北京部分的成交进度。 [北证 A 股行情](https://stock.eastmoney.com/bjs.html) · [存量代码切换公告](https://www.bse.cn/important_news/200026735.html) · [发布成交额字段的交易所说明](https://www.bse.cn/uploads/6/file/public/202509/20250916143055_4sxt0kkec4.pdf#page=6)
- **基金年报逐项核验**。34 个代码和报告期末均与 PDF 正文核对，逐份定位前十大持有人表并保存原始整数份额。23 份报告直接列示中央汇金投资有限责任公司或中央汇金资产管理有限责任公司。11 份报告在前十大持有人表未列示这两个主体。带有汇金名称的第三方资管计划按报告原主体处理。510100、159977 和 560050 是原站空项中核实有披露的三只。 [完整年报及页码索引](../disclosures.json)
- **独立收盘档案和沪深两融**。内外盘收盘快照按证券代码和来源时间保留最近有效记录，浏览器关闭时仍由本地服务器采集。沪深两融简报分别取两个交易所的汇总数据，两地同日才合计，沪市金额从元换算成亿元，深市源字段已是亿元。 [上交所两融汇总](https://www.sse.com.cn/market/othersdata/margin/sum/) · [深交所两融汇总](https://www.szse.cn/disclosure/margin/margin/index.html)
