# FluxGuard

桌面代理流量监控工具，支持 Windows 和 macOS。看直播时，可以查看播放器实际走的是直连还是代理，在代理用量突增时收到提醒。

## 快速开始

1. 从 [Releases](../../releases) 下载对应平台的版本，启动支持 Clash / Mihomo 控制接口的客户端和 FluxGuard。
2. 等面板显示「监控在线」，在「实时连接」中搜索播放器进程名或直播域名。每条连接都会显示路由，只有确认走代理的流量才计入代理用量。
3. 在「提醒设置」中添加需要关注的进程名，保存后发送测试通知。默认全机代理上传与下载合计均速在最近 10 秒达到 **1 MB/s** 时提醒。

| 平台 | 文件 | 运行要求 |
| --- | --- | --- |
| Windows x64 | `FluxGuard.exe` | Microsoft Edge WebView2 运行时 |
| Mac · Apple Silicon | `FluxGuard-macOS-Apple-Silicon.zip` | macOS 13 及以上 |
| Mac · Intel | `FluxGuard-macOS-Intel.zip` | macOS 13 及以上 |

Mac 版请在 Mac 上解压，将 FluxGuard.app 拖入「应用程序」。当前版本未经 Apple Developer ID 签名或公证，监控服务经过模拟测试，原生界面和系统集成尚未在 Mac 实机验证。

## 监控范围

- 优先连接 Clash Verge 和 Clash Party 的本机通信接口，也可自动查找常见客户端配置中的控制端口，或手动指定本机端口。
- 有系统代理端口并不代表客户端提供连接统计接口。监控未接入、连接存续时间过短或流量未经过客户端时，用量可能缺失。实际计费请以服务商记录为准。
- 可查看代理速率、直播守护状态、近 30 天用量和提醒来源。关闭窗口后仍在托盘或菜单栏运行。程序不会修改路由、限速或断开连接。

## 本地数据与隐私

面板仅监听本机回环地址，默认使用 `127.0.0.1:17891`。同一台电脑上的其他程序可能读取此接口。自动连接时可能读取本地客户端配置中的接口密钥，手动输入的密钥仅保留到程序退出。

设置、用量和提醒记录保存在本机。提醒记录可能包含应用名和目标域名。提交问题时请先遮挡敏感内容，避免上传运行数据、订阅信息或代理配置。

参见 [使用说明](dist/使用说明.md) 了解登录自启、手动连接和数据目录。

## 从源码运行

使用 Node.js 24，核心服务与测试只依赖 Node.js 内置模块。开发模式下运行以下命令，在浏览器中打开 [本机面板](http://127.0.0.1:17891)。请先退出已运行的桌面版以免端口冲突。

```sh
npm test
npm start
```

桌面版包含平台对应的托盘、菜单栏和通知集成。Windows 构建需要 Windows x64、PowerShell 7、x64 Node.js 和 .NET Framework 的 C# 编译器。首次构建会下载 WebView2 SDK 或 Electron 运行时。

```sh
npm run build:windows
npm run build:mac
```

Windows 构建输出到项目根目录，Mac 两种架构的压缩包输出到 `dist/`。可用 `node mac/smoke.mjs` 对 Mac 包内的监控服务运行模拟测试。
