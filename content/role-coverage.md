# 两个岗位的面试考点与出处

首版内容草案 · 岗位与评价规则版本 `0.2.0` · 公开来源核对日期 2026-11-20。后端开发有 9 道练习题，AI 应用开发有 8 道。每道题附两项可从回答中观察的评价要点。

表里的题面由 PrepLoop 按技术面试场景改写。公司公开作业可核对招聘团队实际发布的要求，候选人自述只代表该作者的单场经历，社区题集提供常见讨论方向，岗位说明反映工作职责。所列样本用于选择练习主题，出现频率尚无统计。

## 从一道公开题看改写过程

PicPay 的后端作业要求转账保持事务一致性，还给出了第三方通知服务可能不可用的情形。我们据此设计了“积分转移”和“退货通知”两道口头题，分别听候选人解释提交边界和补发策略。Jaseci Labs 的理赔作业考察工具设计、缺失材料处理和下一步动作。我们把同样的能力放到预约改期、工单与邮件抽取场景里。公司名标的是选题出处，题面和评价要点由本项目另写。 [PicPay 作业原文](https://github.com/PicPay/picpay-desafio-backend/blob/eb9728ab143402d1918d2db4917b0514539c0018/readme.md) · [Jaseci Labs 作业原文](https://github.com/jaseci-labs/take-home-ai-engineer/blob/c88bc2befc15a4891d5706b03cc0bbb85753a8f1/README.md)

## 面试时如何使用

面试官可以依据岗位职责、JD、候选人刚才的回答或通用工作场景独立提出主问题和追问。模板帮助选择考点和准备追问，让不同场次的复盘有据可查。简历没写某项技术时，可以先给出假设场景，涉及个人经历时，请候选人自己说明。生成的新问题可以没有模板 ID。能对应评价要点时按回答证据复盘，暂时缺少依据的内容可记录为待澄清。 [面试官出题约定](../docs/decisions/0006-interview-question-generation.md)

## 后端开发

运行时文件包含该岗位的全部题面、追问规则和逐条评价依据。[问题模板](roles/backend/questions.yaml) · [评价要点](roles/backend/rubric.yaml) · [岗位配置与来源目录](roles/backend/role.yaml)

| 考点与选题理由 | 练习时可以这样问 | 回答里要听到什么 | 选题出处 | 技术依据 |
| --- | --- | --- | --- | --- |
| **慢查询与联合索引**。把查询条件、排序和实际读行数联系起来。 | 故障记录按门店和时间范围查询，最近的排在前面。表变大后第一页也很慢。你会如何选索引，又怎样判断这个改动真的有效？ | 能把索引列顺序和查询条件对上。能用实测计划中的行数或耗时验证。 | [美团候选人自述](https://www.nowcoder.com/discuss/603340156334080000) | [多列索引](https://www.postgresql.org/docs/17/indexes-multicolumn.html) · [执行计划](https://www.postgresql.org/docs/17/using-explain.html) |
| **多步写入与回滚**。一次业务操作跨多条记录，失败时仍要保持一致。 | 两个积分账户在同一数据库中。用户转出积分，扣减已执行，增加积分时连接断开。你会怎样组织写入？恢复后，账户里允许出现哪些结果？ | 说清一次事务何时提交。能说明成功或回滚时两边余额各会怎样。 | [PicPay 公开作业](https://github.com/PicPay/picpay-desafio-backend/blob/eb9728ab143402d1918d2db4917b0514539c0018/readme.md) | [事务](https://www.postgresql.org/docs/17/tutorial-transactions.html) |
| **缓存失效**。更新商品资料后，读写交错可能让用户看到旧值。 | 商品资料存放在数据库中，查询时会使用缓存。更新商品资料时，你会怎样安排数据库写入和缓存失效？为什么？ | 解释所选更新顺序。举出一次会读到旧值的交错时序。 | [字节候选人自述](https://ac.nowcoder.com/discuss/1509544?type=0) · [JavaGuide 整理](https://www.javaguide.cn/database/redis/redis-questions-02.html) | [Cache-Aside](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside) |
| **热点缓存重建**。同一个热门键过期后，同时回源会放大负载。 | 活动页允许价格短暂滞后。某个热门商品的缓存一过期，数据库读量就激增。你会怎么保护数据库？重建变慢时，页面返回什么？ | 说明如何限制同键回源。给出可接受的等待或旧值期限。 | [JavaGuide 整理](https://www.javaguide.cn/database/redis/redis-questions-02.html) | [Cloudflare 缓存](https://blog.cloudflare.com/sometimes-i-cache/) · [Cache-Aside](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside) |
| **写接口重试**。超时后客户端无法仅凭响应判断服务端是否已经执行。 | 商家创建运单时没有收到响应，再次提交后却打印了两张面单。怎样让客户端既能重试，又能确认同一笔请求的结果？ | 能区分重试和新运单。能解释如何找回同一笔请求的处理结果。 | [PicPay 公开作业](https://github.com/PicPay/picpay-desafio-backend/blob/eb9728ab143402d1918d2db4917b0514539c0018/readme.md) · [系统设计面试手册](https://prajjwaljogdand.github.io/FullstackPreparation/backend-system-design/index) | [幂等请求](https://docs.stripe.com/api/idempotent_requests) |
| **连续翻页**。列表在两次读取之间可能新增记录，相同时间戳也需要确定次序。 | 流水列表按发生时间倒序，翻页时还会追加新记录，同一秒可能有多条。客户端拿什么翻下一页？怎样减少跨页重项和漏项？ | 相同时间的记录有确定顺序。能跟踪新记录插入后的翻页边界。 | [系统设计面试手册](https://prajjwaljogdand.github.io/FullstackPreparation/backend-system-design/index) | [稳定排序](https://www.postgresql.org/docs/17/queries-limit.html) · [游标分页](https://docs.stripe.com/api/pagination) |
| **并发占用最后一个名额**。两个请求都看到可用资源时，需要在写入处裁决。 | 两个窗口同时申请最后一个维修时段，都读到还有一个名额。你会怎样决定谁预约成功？另一个请求如何知道结果？ | 判断和占位之间没有竞争空隙。落败请求能得到可解释的结果。 | [美团候选人自述](https://www.nowcoder.com/discuss/603340156334080000) | [事务隔离](https://www.postgresql.org/docs/17/transaction-iso.html) |
| **下游超时与重试预算**。一次下游请求执行多久、是否再试，会直接消耗上游等待时间。 | 运费查询同时依赖另一个只读服务。用户最多愿意等一秒，而下游偶尔不返回。你如何分配等待时间，什么时候再试，什么时候返回降级结果？ | 每次等待受剩余时间约束。能说清退避和停止重试的条件。 | [PicPay 公开作业](https://github.com/PicPay/picpay-desafio-backend/blob/eb9728ab143402d1918d2db4917b0514539c0018/readme.md) · [系统设计面试手册](https://prajjwaljogdand.github.io/FullstackPreparation/backend-system-design/index) | [超时与重试](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) |
| **业务提交与异步通知**。业务已成功时，跨系统投递可能失败，也可能重复。 | 退货登记成功后要发收件通知，通知服务却可能停机。登记接口何时可以告诉用户成功？通知服务恢复后，怎样补发并处理重复消息？ | 登记成功后通知仍可补发。重复投递能被接收方识别。 | [PicPay 公开作业](https://github.com/PicPay/picpay-desafio-backend/blob/eb9728ab143402d1918d2db4917b0514539c0018/readme.md) | [事务发件箱](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) · [幂等请求](https://docs.stripe.com/api/idempotent_requests) |

## AI 应用开发

运行时文件包含该岗位的全部题面、追问规则和逐条评价依据。[问题模板](roles/ai_app/questions.yaml) · [评价要点](roles/ai_app/rubric.yaml) · [岗位配置与来源目录](roles/ai_app/role.yaml)

| 考点与选题理由 | 练习时可以这样问 | 回答里要听到什么 | 选题出处 | 技术依据 |
| --- | --- | --- | --- | --- |
| **检索结果诊断**。回答错误时，先弄清证据在检索和生成的哪一步丢失。 | 一个检索增强问答系统给出了错误答案。你会怎样用这次请求的检索结果判断下一步该排查哪里？ | 检查片段有没有所需证据。区分缺少证据和生成阶段未采用证据。 | [TextYess 岗位说明](https://engineering.textyess.com/careers/ai-engineer) · [AI 工程面试题集](https://github.com/ananttripathi/AI-Engineering-Interview-Guide) | [RAG 评价](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/rag-evaluators) |
| **文档切分与检索验证**。手册里的限定条件可能与适用条款被切到两段。 | 设备手册中，操作条件在表头，例外条款在下一段。客服搜索经常只找到其中一半。你会怎样改切分方式，如何验证它改善了检索？ | 能保留表头和例外条款的关联。能用同一批带证据的问题验证。 | [TextYess 岗位说明](https://engineering.textyess.com/careers/ai-engineer) · [AI 工程面试题集](https://github.com/ananttripathi/AI-Engineering-Interview-Guide) | [文档切分](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-chunk-documents) · [RAG 评价](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/rag-evaluators) |
| **工具参数与澄清**。业务动作依赖有效输入，用户有时只给了模糊指代。 | 用户说“把我的预约改到周二”，但有两个有效预约。模型已经给出一组改期参数。你的应用在真正调用接口前应做什么？下一轮怎么接？ | 能检查并确定唯一预约。能问出足以解除歧义的问题。 | [Jaseci Labs 公开作业](https://github.com/jaseci-labs/take-home-ai-engineer/blob/c88bc2befc15a4891d5706b03cc0bbb85753a8f1/README.md) | [工具参数定义](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) · [工具结果处理](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) · [参数澄清](https://developers.openai.com/cookbook/examples/how_to_call_functions_with_chat_models) |
| **工具调用结果不确定**。写工具可能已经生效，返回途中的超时会留下不确定结果。 | 助手调用创建工单的工具后超时，用户又催了一次。你如何查清是否已经创建？助手接下来可以向用户承诺什么？ | 能确认工单是否已经创建。告知用户的状态与确认结果一致。 | [Jaseci Labs 公开作业](https://github.com/jaseci-labs/take-home-ai-engineer/blob/c88bc2befc15a4891d5706b03cc0bbb85753a8f1/README.md) · [腾讯／百度面经整理](https://www.nowcoder.com/discuss/878600528970735616) | [幂等请求](https://docs.stripe.com/api/idempotent_requests) · [工具结果处理](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) |
| **版本变更与效果评估**。少量成功演示难以揭示某类用户问题上的退步。 | 客服助手换了提示词，演示时回答更流畅。上线前，你会让新旧版本回答什么，凭什么决定可以发布？ | 新旧版本用同一组代表性输入。发布判断有明确的通过或退回条件。 | [TextYess 岗位说明](https://engineering.textyess.com/careers/ai-engineer) · [AI 工程面试题集](https://github.com/ananttripathi/AI-Engineering-Interview-Guide) | [评估与回归](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) · [RAG 评价](https://learn.microsoft.com/en-us/azure/foundry/concepts/evaluation-evaluators/rag-evaluators) |
| **结构化抽取与缺失值**。合法 JSON 也可能包含材料里从未出现过的信息。 | 系统要从报修邮件提取设备型号、故障和联系方式。有些邮件没有电话。你怎样约定提示词和输出格式？收到 JSON 后如何决定能否入库？ | 能表达资料里的缺失值。校验能捕捉至少一种具体错误。 | [Jaseci Labs 公开作业](https://github.com/jaseci-labs/take-home-ai-engineer/blob/c88bc2befc15a4891d5706b03cc0bbb85753a8f1/README.md) · [AI 工程面试题集](https://github.com/ananttripathi/AI-Engineering-Interview-Guide) | [结构校验](https://json-schema.org/understanding-json-schema/reference/object) · [JSON 输出](https://api-docs.deepseek.com/guides/json_mode/) · [评估与回归](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) |
| **模型调用失败恢复**。限流、服务繁忙和输入错误需要不同的恢复动作。 | 摘要服务偶尔返回 503，同一批请求里还有一些因输入格式错误返回 400。你会如何分别处理？怎样防止一个故障耗尽整批任务的等待时间？ | 能区分该重试与该改输入的错误。重试达到边界后有明确去向。 | [腾讯／百度面经整理](https://www.nowcoder.com/discuss/878600528970735616) | [模型错误码](https://api-docs.deepseek.com/quick_start/error_codes/) · [退避与重试](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) |
| **响应延迟与成本取舍**。首字等待、读完整段的时间和单次成本是不同的指标。 | 产品把摘要变长后，用户说等待变久，账单也涨了。你先量哪些数据？如果改用流式返回或缩短答案，怎样比较收益和代价？ | 首个 token 和完整响应分开测量。成本变化能与摘要质量一起比较。 | [AI 工程面试题集](https://github.com/ananttripathi/AI-Engineering-Interview-Guide) | [模型延迟](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/latency) · [模型计费](https://api-docs.deepseek.com/quick_start/pricing/) · [评估与回归](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) |

这版优先覆盖技术口述与项目讨论。确认内容时，可以逐题检查给出的场景是否足以回答、两项要点是否能独立判断，以及采用其他合理方案的回答能否得到相同对待。
