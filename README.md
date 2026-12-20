# V0 联机验证 App（Android 版）

对应方案 **V0 / W1**：在 vivo X200 Pro / vivo Pad5 Pro 上用 USB OTG 直连尼康 Z50 II，
跑通 `连上 → 设备信息 → 快门 → 传图`。这是项目的**正式 V0 路线**（第九章指定 Kotlin + USB Host）。

> 桌面版见 `../desktop/`。建议**先跑桌面版**快速打通协议，再用本 App 验证移动端 OTG 链路。

---

## 一、技术栈（严格对齐方案第九章）

| 项 | 选型 |
|---|---|
| 语言 / UI | Kotlin + Jetpack Compose（响应式，兼容横竖屏） |
| USB | 原生 USB Host API（`android.hardware.usb`） |
| PTP 协议 | 自包含精简实现（`PtpClient.kt`），不依赖第三方库，便于真机排障 |
| 最低版本 | Android 8.0 (API 26)，target 35 |
| 尼康命令 | `0x90C2` 遥控模式、`0x100E` 写卡快门、`0x9209` 卡 ID（均已按桌面端真机验证结果同步） |

> **★ 已同步桌面端真机验证成果**：Z50 II 进遥控模式用 `0x90C2(1)`（`0x9435` 会 AccessDenied）；
> 真正写卡的是标准 `0x100E`（`0x9207` 返回 OK 但不拍照）；卡 ID 用 `0x9209` 取真实值；
> 响应 OK 后用对象数变化二次确认，杜绝"假成功"。这四点与 `../desktop/probe.py` 保持一致。

---

## 二、编译与安装

### 用 Android Studio（推荐）

1. 打开 Android Studio（Giraffe 2023.1.40 或更新）。
2. `File → Open` 选择本 `android` 目录。
3. 首次打开会提示 **"Gradle wrapper JAR missing / 是否生成 wrapper"** → 选 **Yes / 确定**，
   自动补齐 `gradle/wrapper/gradle-wrapper.jar`。（本仓库未包含该二进制文件。）
4. 等待 Gradle 同步完成（需联网下载依赖）。
5. 手机开启 **开发者选项 → USB 调试**，OTG 转接头连接相机。
6. 选择你的 vivo 设备，点 **Run**（▶）。

### 命令行（已配置 Android SDK 时）

```bat
set ANDROID_HOME=C:\Users\<你>\AppData\Local\Android\Sdk
gradlew.bat assembleDebug
gradlew.bat installDebug
```

APK 输出：`app\build\outputs\apk\debug\app-debug.apk`

> 当前交付**未在本机编译验证**（环境无 Android SDK / Kotlin 编译器）。已做静态检查：
> 括号平衡、关键符号齐全、修复了 2 处会导致编译失败的调用。首次编译如有报错，
> 把错误发回即可，通常是 Gradle/Compose 版本细节，可快速调整。

---

## 三、真机操作步骤

### 硬件准备（方案第七章）

1. **OTG 转接头**（vivo X200 Pro / Pad5 Pro 均有 OTG 功能）。
2. **尼康原装数据线**（很多第三方线只能充电，无法传数据）。
3. 相机**开机**，USB 模式设为 **MTP / PTP**（不是"充电"）。
4. 相机**关闭实时取景** —— 方案已记录：取景开启期间遥控快门可能失效。
5. 电量充足；若频繁断连，换**带供电的 USB-C Hub**（OTG 供电不足对策）。

### App 内操作

1. 插上相机后，App 会因 `USB_DEVICE_ATTACHED` 自动弹出；否则手动打开点「刷新设备」。
2. 点「**安全验证**」：只测连接 + 读设备信息，不按快门。
   - 会弹出 USB 授权请求。**vivo OriginOS 常把授权弹窗收在通知栏**——若没看到弹窗，下拉通知栏。
   - 在通知栏点「允许」后，App 会**自动续跑**你刚才点的验证（无需再次点击）。
   - 等待授权期间再次点按钮，会更新待续跑任务；若此时拔线，自动续跑会取消。
3. 安全验证通过后，点「**完整验证**」（会实际拍照）：
   - 确认相机已对焦、镜头无遮挡、拍摄方向安全。
   - 流程：模式切换 → 遥控快门 → 等待新照片 → 下载到相册 `Pictures/TetherV0`。
4. 点「**导出日志**」保存到 `Download/tetherv0_log_时间戳.txt`，**把日志发回分析**。

---

## 四、界面与结论

App 顶部显示 5 步验证状态（✓完成 / ✗失败 / …进行中 / ○待执行），底部实时打印通信日志。

| 结论 | 含义 | 下一步 |
|---|---|---|
| 全链路打通 | V0 通过 | 固化成功的命令，进入 M1 |
| 快门未触发 | 模式/取景问题 | 关实时取景重试；核对遥控模式 |
| 快门成功但未检测到新照片 | 存储 ID 问题 | 需用 `0x9209 GetVendorStorageIDs` 取有效卡 ID |
| USB 权限被拒 | 授权问题 | 下拉通知栏找 OriginOS 授权弹窗 |
| PTP 握手失败 | 驱动/模式问题 | 检查 USB 模式、数据线、供电 |

---

## 五、方案坑点 → 代码对应

| 方案记录的坑 | 代码里的对策 |
|---|---|
| OriginOS 授权弹窗藏在通知栏 | USB 权限请求 + 界面文字明确提示下拉通知栏 |
| OTG 供电不足导致断连 | 界面提示换带供电 USB-C Hub |
| 取景开启期间快门失效 | 界面提示测快门前关闭实时取景 |
| 旋转不丢状态、不重连相机 | Manifest 声明 `configChanges`，Compose 状态持有于 Activity |
| Z50 II 新一代走 `0x9435` | 模式切换优先 `0x9435(1)`，降级 `0x90C2(1)` |
| 快门命令机型差异 | 优先 `0x9207(1,1)`，降级 `0x100E`，DeviceBusy 自动重试 |

---

## 六、工程结构

```
android/
├── settings.gradle.kts / build.gradle.kts / gradle.properties
├── gradle/wrapper/gradle-wrapper.properties   # gradle-wrapper.jar 由 Android Studio 补
├── gradlew.bat
└── app/
    ├── build.gradle.kts
    └── src/main/
        ├── AndroidManifest.xml               # USB Host + 自动弹出 + device_filter
        ├── res/xml/device_filter.xml         # VID=0x04B0 尼康
        └── java/com/tether/v0/
            ├── PtpClient.kt                  # 自包含 PTP 协议栈
            └── MainActivity.kt               # 权限 / 流程 / Compose UI
```
