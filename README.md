# 多语种社区志愿服务站

本地 HTTP 服务。负责服务站、志愿者资质、实训、班次、接待与跨站转介、工时和费用。实现使用 Node.js 22.16 以上的 22.x 版本、TypeScript、SQLite。示例中的站点、人员、资料和回执均为合成数据。

预装依赖后，运行 `npm run build` 和 `npm start`。首次为其他机器准备依赖时可先运行 `npm ci`。默认监听 `127.0.0.1:4173`，可设置 `HOST` 和 `PORT`。使用 `VOLUNTEER_DB` 指定 SQLite 文件，默认是当前目录的 `volunteers.sqlite`。查询 `/health` 可检查服务。运行 `npm test` 执行请求级测试，运行 `npm run acceptance` 可以用临时数据库走完跨站协助、签发工时和核准费用。

`VOLUNTEER_ACCOUNTS` 指向仓库外的 JSON 文件。其格式为 `{id, role, token}` 对象的数组。coordinator（统筹）、finance（经费）、station（服务站）、volunteer（志愿者）分别使用独立的随机令牌。站点和志愿者的账号编号与所属业务记录一致。私有接口通过 `Authorization: Bearer <token>` 校验。未配置凭据文件时可从本机访问健康和公开信息。

业务请求为 UTF-8 JSON。每个 POST 使用 `Idempotency-Key`，同一身份、入口、键及内容重试会返回原回执。业务时间由服务端记录，排班、到期及支出事实用 Unix 毫秒。开始与结束区间含起点，费用金额以人民币分为单位。工时按北京时间自然日扣除记录的停歇，再按完整分钟写入凭证。更正产生新的差额记录，已出具证明可按原编号查询。

| 用途 | 查询 | 办理 |
| --- | --- | --- |
| 公开信息 | `/duties?from&until&district`、`/notices?site` | |
| 统筹 | `/coordinator/network?district`、`/coordinator/summary?district`、`/coordinator/audit` | `/coordinator/centers`、`/coordinator/people`、`/coordinator/certify`、`/coordinator/revoke`、`/coordinator/draft`、`/coordinator/publish` |
| 排班 | `/station/plan`、`/station/partners`、`/self/duties` | `/station/offer`、`/self/accept`、`/self/availability`、`/station/withdraw`、`/station/cancel`、`/station/claim-seats`、`/station/release-seats` |
| 培训 | `/coordinator/courses`、`/self/course` | `/coordinator/course`、`/self/course`、`/station/training-result`、`/station/training-close` |
| 到岗与物品 | `/station/kits`、`/station/closeout` | `/station/arrive`、`/station/leave`、`/station/break`、`/station/checkout-kit`、`/station/return-kit`、`/station/inspect-kit`、`/station/close` |
| 来访协助 | `/station/requests`、`/station/bookings`、`/station/notices` | `/station/request`、`/station/begin`、`/station/finish`、`/station/propose`、`/station/take`、`/station/book`、`/station/arrived-booking`、`/station/suspend`、`/station/reopen`、`/station/notice` |
| 工时与费用 | `/self/hours`、`/self/sheets?id`、`/self/expense`、`/finance/budget?site&month` | `/station/confirm-hours`、`/station/correct-hours`、`/coordinator/sheets`、`/self/expense`、`/station/expense`、`/finance/pay` |

`src/registry` 保存站点、资质、实训和办理凭据，`src/roster` 核对可服务时间与合作保留席，`src/service` 处理到场、接待、实物和交接，`src/recognition` 核对关班后的时间与费用。跨站提议只有在接收方实际有可用人手且明确办理时才转交。登记器材借用的班次在关班前需要对实物清点。归还时报告损伤的用品须独立复核。

`tests/fixture.ts` 演示账号、班次及签到的请求字段，其他业务测试给出完整输入和结果判断。
