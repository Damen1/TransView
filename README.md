# TransView — 传输设备连接拓扑管理平台

> 面向机房传输与数通运维的 Web 端连接拓扑可视化平台，支持 **交换机 / 基站 BBU / 2U 服务器** 精细二维硬件建模、端口级手动拉线、光口/电口快速配置、多协议实机采集与 LLDP 自动发现建图。

---

## 核心特性

### 1. 高辨识度二维硬件设备模型
- **传输/数通交换机**（光口交换机 / 电口交换机 / 自定义交换机）：深石墨阳极氧化 1U 机身 + 机架挂耳 + 2×6 金属屏蔽框端口组，自动区分 **RJ45 电口**（暖银护罩、倒 T 孔口、金黄铜针、插线琥珀卡扣）与 **SFP+ 光口**（冷冰蓝光笼、Tx/Rx 双工分腔、插模块银壳与蓝/白 LC 双工插头）。
- **基站 BBU（1U 双槽位水平插框）**：顶部标志性通信红条 + 左右银色拉手条与松不脱螺钉，支持华为主控 **`Slot 6` / `Slot 7`** 单选或双选（至少保留一槽，未选一端保留金属防尘空槽假面板），端口默认 `UP`。
- **企业级服务器（2U 银白机架式）**：银白拉丝 2U 机身 + 双冗余热插拔电源风扇模块 + 冲压散热网孔 + 板载 `LAN` 网口区 + 右侧 `PCIe` 扩展网卡槽，端口默认 `UP`。

### 2. 端口级连线与高效配置
- **全端口直接拖拽拉线**：鼠标按住任意空闲端口即可拉出平滑直角预览线，26px 磁吸吸附至目标端口；自动识别光纤 / 双绞线，点击连线弹出底部 `A 端 ⇄ B 端` 对照详情卡。
- **高便捷光/电口配置面板**：支持 `1–64` 自由调整端口数（预设 `4 / 6 / 8 / 12 / 16 / 24 / 36 / 48` 口），提供**可视化端口矩阵单击/按住拖动刷选**、**一键预设（全光 / 全电 / 前电后4光 / 左电右光）**、**按区间批量设置**及整组一键切换。
- **状态联动与检索筛选**：端口 `UP / DOWN / 管理关闭 / 未采集` 状态实时驱动连线变色与光脉冲动画；支持全局设备/IP/端口搜索定位（`Ctrl+K`）及按状态筛选高亮。

### 3. 后端持久化、实机采集与一键自动建图
- **多拓扑管理与自动保存**：基于 Node 24 原生 `node:sqlite`，支持多张拓扑图的新建、切换、重命名、复制、删除与防抖自动保存；支持高清 PNG / SVG 导出、端口台账 CSV（UTF-8 BOM）与 JSON 导入导出。
- **加密凭据与多协议实机采集**：维护账号、密码与 SNMP 团体字使用 **AES-256-GCM** 加密存储；支持 **SNMP v2c / SSH2 / Telnet** 自动降级轮询与 WebSocket (`/ws`) 实时推送刷新。
- **一键导入建图与自动布局**：支持上传 CSV 或直接从 Excel 粘贴设备登录清单，自动开启交换机 LLDP（`lldp enable` / `lldp global enable` / `lldp run`）、采集接口状态/真实速率/光模块（`display transceiver`）/LLDP 邻居并严格按清单设备构建拓扑，配合端口朝向感知分层与平行总线防重叠走线。
- **内置 Web 后台终端**：支持点击交换机/服务器打开交互式 SSH2 / Telnet / 本地仿真终端下发查询命令。

---

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| **前端框架** | React 19 + TypeScript + Vite 8 + Tailwind CSS v4 |
| **拓扑画布** | `@xyflow/react`（自定义 2D 硬件节点 + 平行总线直角边路由） |
| **后端服务** | Node.js 24 原生 `http` + `node:sqlite` + `ws`（WebSocket） |
| **设备协议** | `net-snmp`（SNMP v2c IF-MIB / LLDP-MIB）+ `ssh2`（SSH2）+ 原生 `net`（Telnet） |
| **安全加密** | Node 原生 `crypto`（AES-256-GCM 本地密钥加密设备凭据） |

---

## 快速开始

### 环境要求
- **Node.js `>= 22.13`**（推荐 Node.js `24+`，内置 `node:sqlite`，无需额外安装数据库或原生编译工具）

### 安装依赖
```bash
npm install
```

### 启动服务
建议开启两个终端分别启动后端与前端开发服务：

```bash
# 终端 1：启动后端 API + SQLite + WebSocket 服务（默认端口 3001）
npm run server

# 终端 2：启动前端 Vite 开发服务（默认端口 5173，已自动代理 /api 与 /ws）
npm run dev
```

启动后在浏览器访问 `http://localhost:5173/` 即可使用。

### 生产构建
```bash
npm run build
```

---

## 目录结构

```text
transmodel/
├── src/
│   ├── components/
│   │   ├── DeviceNode.tsx          # 交换机 / 基站 BBU / 2U 服务器画布节点
│   │   ├── SwitchModels.tsx        # 四层二维端口 SVG、挂耳、拉手条、PSU 硬件部件
│   │   ├── DevicePalette.tsx       # 左侧可收起设备库
│   │   ├── InspectorPanel.tsx      # 设备/端口配置弹窗与连线 A⇄B 详情卡
│   │   ├── BatchDiscoveryModal.tsx # 一键导入设备清单自动建图弹窗
│   │   ├── DeviceTerminalModal.tsx # Web SSH / Telnet / 仿真终端弹窗
│   │   ├── TopBar.tsx              # 顶部紧凑工具栏与轮询策略控制
│   │   └── TransmissionEdge.tsx    # 平行总线防重叠连线与光脉冲动效
│   ├── utils/
│   │   ├── autoLayout.ts           # 端口朝向感知分层自动布局与总线车道分配
│   │   └── exportUtils.ts          # 高清 PNG / SVG / CSV 台账导出
│   └── data/templates.ts           # 设备模板与示例拓扑
└── server/
    ├── index.mjs                   # REST API + SQLite 持久化 + WebSocket 服务
    ├── crypto.mjs                  # AES-256-GCM 凭据加密模块
    ├── terminalBridge.mjs          # SSH2 / Telnet / 仿真交互终端桥接
    ├── collectors/                 # SNMP / SSH / Telnet 采集器与多厂商解析器
    └── discovery/index.mjs         # LLDP 自动开启与批量自动发现建图引擎
```

---

## License

MIT
