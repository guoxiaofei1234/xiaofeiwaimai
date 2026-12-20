# 小肥美食 xiaofeiwaimai

前后端分离的美食分享社区：用户可以浏览菜谱、点赞收藏评论，商家可以管理菜品与订单，管理员侧提供统计。

## 技术栈

- 后端：Node.js（>=18），仅用原生 `http` 模块，无第三方依赖
- 数据：JSON 文件持久化，默认存放在系统临时目录 `xiaofeiwaimai/data.json`
- 前端：原生 HTML + CSS + JavaScript 静态页面，由后端同端口托管

## 目录结构

```
client/            静态前端（index.html、assets/js、assets/css）
server/server.js   入口：路由分发、静态资源托管、会话与业务处理
server/lib.js      通用工具（请求解析、响应封装、存储读写）
server/seed.js     菜谱与用户种子数据
server/takeout-seed.js  外卖/商家种子数据
build.sh           打包脚本，产出 dist/
run.sh             生产启动脚本
```

## 运行

```bash
node server/server.js
# 浏览器访问 http://127.0.0.1:8000
```

端口可用环境变量覆盖：

```bash
PORT=9000 node server/server.js
```

打包成可分发目录：

```bash
sh build.sh      # 产出 dist/，含 server、client、run.sh
```

## 接口一览

认证：`POST /api/auth/register`、`POST /api/auth/login`、`GET /api/me`

社区：`GET /api/recipes`、`GET /api/recipes/:id`、`POST /api/recipes/:id/like`、`POST /api/recipes/:id/favorite`、`GET/POST /api/recipes/:id/comments`、`POST /api/comments/:id/like`

商家：`GET /api/merchant/dashboard`、`GET/POST /api/merchant/dishes`、`GET /api/merchant/profile`、`POST /api/merchant/test-order`

订单：`GET /api/orders`、`POST /api/orders/:id/pay`、`POST /api/orders/:id/cancel`、`POST /api/orders/:id/urge`

地址与位置：`GET/POST /api/addresses`、`PUT/DELETE /api/addresses/:id`、`GET /api/locations`

其他：`GET /api/categories`、`GET /api/rankings`、`GET /api/stats`、`GET /api/health`
