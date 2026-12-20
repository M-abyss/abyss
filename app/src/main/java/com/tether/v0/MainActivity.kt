package com.tether.v0

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.*
import kotlin.system.exitProcess

class MainActivity : ComponentActivity() {

    private lateinit var usbManager: UsbManager
    private var permissionReceiver: BroadcastReceiver? = null
    private var pendingDevice: UsbDevice? = null
    // 授权续跑：记录用户点击「安全/完整验证」时的意图，授权到达后自动续跑
    private var pendingFlow: PendingFlow? = null
    private var awaitingPermission = false

    // UI 状态
    private val logLines = mutableStateListOf<String>()
    private var stepStates = mutableStateListOf<StepState>()
    private var conclusion = mutableStateOf<Conclusion?>(null)
    private var deviceLabel = mutableStateOf("未连接")
    private var busy = mutableStateOf(false)

    data class StepState(val title: String, var status: String = "待执行", var detail: String = "")
    data class Conclusion(val level: Level, val text: String, val advice: String)
    data class PendingFlow(val doShutter: Boolean, val doDownload: Boolean) {
        val label: String get() = if (doShutter) "完整验证" else "安全验证"
    }
    enum class Level { SUCCESS, WARN, FAIL }

    companion object {
        private const val ACTION_USB_PERMISSION = "com.tether.v0.USB_PERMISSION"
        private val STEP_TITLES = listOf(
            "① 连接设备", "② 设备信息", "③ 模式切换", "④ 遥控快门", "⑤ 传图入库"
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        installCrashHandler()
        usbManager = getSystemService(Context.USB_SERVICE) as UsbManager
        resetSteps()

        setContent {
            MaterialTheme {
                TetherScreen(
                    deviceLabel = deviceLabel.value,
                    steps = stepStates.toList(),
                    logLines = logLines.toList(),
                    conclusion = conclusion.value,
                    busy = busy.value,
                    onRefresh = { refreshDevices() },
                    onRunFull = { runFlow(doShutter = true, doDownload = true) },
                    onRunSafe = { runFlow(doShutter = false, doDownload = false) },
                    onExportLog = { exportLog() }
                )
            }
        }

        registerPermissionReceiver()
        // 从 USB_DEVICE_ATTACHED 进入时自动尝试
        refreshDevices()
    }

    override fun onDestroy() {
        permissionReceiver?.let { runCatching { unregisterReceiver(it) } }
        super.onDestroy()
    }

    private fun resetSteps() {
        stepStates.clear()
        STEP_TITLES.forEach { stepStates.add(StepState(it)) }
    }

    /** 兜底：任何未捕获异常都写到 Download 目录，避免闪退后无日志可查。 */
    private fun installCrashHandler() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                val sw = StringWriter()
                throwable.printStackTrace(PrintWriter(sw))
                val body = buildString {
                    append("TetherV0 CRASH REPORT\n")
                    append("time=").append(SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.getDefault()).format(Date())).append("\n")
                    append("thread=").append(thread.name).append("\n")
                    append("exception=").append(throwable.javaClass.name).append("\n")
                    append("message=").append(throwable.message).append("\n\n")
                    append("--- STACK TRACE ---\n").append(sw.toString()).append("\n")
                    append("--- APP LOG ---\n").append(logLines.joinToString("\n"))
                }
                val ts = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.getDefault()).format(Date())
                val fname = "tetherv0_crash_$ts.txt"
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = android.content.ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, fname)
                        put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    uri?.let { contentResolver.openOutputStream(it)?.use { os -> os.write(body.toByteArray()) } }
                } else {
                    @Suppress("DEPRECATION")
                    val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "")
                    File(dir, fname).writeText(body)
                }
            } catch (_: Exception) {}
            previous?.uncaughtException(thread, throwable) ?: exitProcess(1)
        }
    }

    private fun log(msg: String) {
        val ts = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
        val line = "[$ts] $msg"
        // Compose 状态必须在主线程更新；后台线程（PTP IO）通过 post 切回主线程
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
            logLines.add(line)
            if (logLines.size > 400) logLines.removeAt(0)
        } else {
            runOnUiThread {
                logLines.add(line)
                if (logLines.size > 400) logLines.removeAt(0)
            }
        }
    }

    private fun updateStep(index: Int, status: String, detail: String = "") {
        val apply = {
            if (index in stepStates.indices) {
                stepStates[index] = stepStates[index].copy(status = status, detail = detail)
            }
        }
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) apply() else runOnUiThread(apply)
    }

    private fun registerPermissionReceiver() {
        val filter = IntentFilter(ACTION_USB_PERMISSION)
        filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        permissionReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                when (intent.action) {
                    ACTION_USB_PERMISSION -> {
                        val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                        val device = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                        } else {
                            @Suppress("DEPRECATION")
                            intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
                        }
                        if (granted && device != null) {
                            pendingDevice = device
                            awaitingPermission = false
                            // 自动续跑：取出用户先前点选的意图，直接开跑，无需再次点击
                            pendingFlow?.let { flow ->
                                pendingFlow = null
                                launchFlow(device, flow.doShutter, flow.doDownload, autoResumed = true)
                            }
                        } else {
                            awaitingPermission = false
                            pendingFlow = null
                            log("✗ USB 权限被拒绝")
                            conclusion.value = Conclusion(
                                Level.FAIL, "USB 权限未授予",
                                "请在弹窗中允许访问相机。vivo OriginOS 的授权弹窗可能收在通知栏，下拉通知栏查看。"
                            )
                        }
                    }
                    UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                        // 等待授权期间拔线：取消续跑，避免权限回来后对一台已拔出的相机开跑
                        if (awaitingPermission) {
                            log("· 等待授权期间设备被拔出，已取消自动续跑")
                            awaitingPermission = false
                            pendingFlow = null
                        }
                    }
                }
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(permissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(permissionReceiver, filter)
        }
    }

    private fun refreshDevices() {
        val nikon = PtpClient.findNikonDevices(usbManager)
        deviceLabel.value = if (nikon.isEmpty()) {
            "未检测到尼康相机（VID 0x04B0）"
        } else {
            nikon.joinToString { "${it.manufacturerName ?: "Nikon"} ${it.productName ?: ""} (PID 0x%04X)".format(it.productId) }
        }
        log("刷新设备：发现 ${nikon.size} 台尼康设备")
    }

    private fun requestPermission(device: UsbDevice, flow: PendingFlow): Boolean {
        return if (usbManager.hasPermission(device)) {
            true
        } else {
            pendingDevice = device
            pendingFlow = flow
            awaitingPermission = true
            // Android 14 (targetSdk 34+) 禁止用「隐式 Intent + FLAG_MUTABLE」创建 PendingIntent，
            // 会抛 IllegalArgumentException 导致授权弹窗无法弹出。改用 setPackage 显式 Intent + FLAG_IMMUTABLE。
            val intent = Intent(ACTION_USB_PERMISSION).setPackage(packageName)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val pi = PendingIntent.getBroadcast(this, 0, intent, flags)
            usbManager.requestPermission(device, pi)
            log("已请求 USB 权限 → 若未弹窗，请下拉通知栏查找（OriginOS 特性）")
            log("授权后自动续跑「${flow.label}」，无需再次点击")
            false
        }
    }

    private fun runFlow(doShutter: Boolean, doDownload: Boolean) {
        // 按钮点击路径整体兜底：任何异常都显示成结论，绝不闪退
        try {
            runFlowInner(doShutter, doDownload)
        } catch (e: Throwable) {
            log("✗ 启动验证异常: ${e.javaClass.simpleName}: ${e.message}")
            // 异常可能发生在设置 awaitingPermission 之后，重置以免卡在「等待授权」
            awaitingPermission = false
            pendingFlow = null
            busy.value = false
            conclusion.value = Conclusion(
                Level.FAIL, "启动验证失败：${e.javaClass.simpleName}",
                "${e.message ?: "未知错误"}\n请把日志导出发回分析。"
            )
        }
    }

    private fun runFlowInner(doShutter: Boolean, doDownload: Boolean) {
        if (busy.value) return
        // 已在等待授权时重复点击：更新用户意图即可，不重复弹权限请求
        if (awaitingPermission) {
            pendingFlow = PendingFlow(doShutter, doDownload)
            log("更新待续跑任务为「${pendingFlow?.label}」，仍等待授权")
            return
        }
        val nikon = PtpClient.findNikonDevices(usbManager)
        if (nikon.isEmpty()) {
            conclusion.value = Conclusion(
                Level.FAIL, "未检测到相机",
                "确认：①相机开机；②OTG 转接头到位；③原装数据线；④相机 USB 模式设为 MTP/PTP；⑤数据线支持数据传输。"
            )
            return
        }
        val device: UsbDevice = nikon.first()
        val flow = PendingFlow(doShutter, doDownload)
        val granted = try {
            usbManager.hasPermission(device)
        } catch (e: Throwable) {
            log("✗ 检查权限异常: ${e.message}")
            false
        }
        if (!granted) {
            requestPermission(device, flow)
            conclusion.value = Conclusion(
                Level.WARN, "正在等待 USB 授权",
                "授权后会自动续跑「${flow.label}」，无需再次点击。若没看到弹窗，下拉通知栏查看（OriginOS 会把授权弹窗收起）。"
            )
            return
        }
        pendingDevice = device
        launchFlow(device, doShutter, doDownload)
    }

    /** 真正启动验证流程（IO 线程执行 PTP 通信）。直接点击与授权续跑共用此入口。 */
    private fun launchFlow(
        device: UsbDevice,
        doShutter: Boolean,
        doDownload: Boolean,
        autoResumed: Boolean = false
    ) {
        if (busy.value) return
        busy.value = true
        conclusion.value = null
        logLines.clear()
        resetSteps()
        // 续跑日志必须在 clear 之后打印，否则会被清掉
        if (autoResumed) {
            log("✓ USB 权限已授予")
            log("→ 自动续跑「${PendingFlow(doShutter, doDownload).label}」，无需再次点击")
        }

        lifecycleScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    executeFlow(device, doShutter, doDownload)
                }
                conclusion.value = result
            } catch (e: Throwable) {
                log("✗ 流程异常: ${e.javaClass.simpleName}: ${e.message}")
                conclusion.value = Conclusion(
                    Level.FAIL, "验证流程异常：${e.javaClass.simpleName}",
                    "${e.message ?: "未知错误"}\n请把日志导出发回分析。"
                )
            } finally {
                busy.value = false
            }
        }
    }

    /** 在 IO 线程执行完整 V0 流程，返回结论。 */
    private fun executeFlow(device: UsbDevice, doShutter: Boolean, doDownload: Boolean): Conclusion {
        val client = PtpClient(usbManager, device, ::log)
        var info: PtpClient.DeviceInfo? = null
        try {
            // ①② 连接 + 设备信息（带自愈重试）
            // 现象：同一份代码有时首笔 GetDeviceInfo 成功、有时立即 -1/超时，属间歇性 USB 状态问题。
            // 对策：失败则完全 close + 延时 + 重新 open，重建干净的 USB 会话（最多3次）。
            updateStep(0, "进行中")
            updateStep(1, "进行中")
            var txInfo: PtpClient.Transaction? = null
            var devInfo: PtpClient.DeviceInfo? = null
            var lastErr = ""
            for (attempt in 1..3) {
                try {
                    if (attempt > 1) {
                        log("⟳ 自愈重试第 $attempt 次：关闭连接、延时 1s 后重新枚举...")
                        client.close()
                        Thread.sleep(1000)
                    }
                    // ★每次都重新向系统取设备对象：相机重枚举后旧的 UsbDevice 句柄会失效，
                    // 用旧句柄 openDevice 拿到的连接必然是坏的（这是「重连后 OUT 也超时」的另一个成因）。
                    val fresh = PtpClient.findNikonDevices(usbManager)
                    if (fresh.isEmpty()) {
                        lastErr = "相机已从 USB 总线消失（重枚举/掉线）"
                        log("· 第 $attempt 次：$lastErr")
                        Thread.sleep(1500)
                        continue
                    }
                    val dev = fresh.first()
                    if (attempt > 1 && dev.deviceName != device.deviceName) {
                        log("· 设备节点已变化: ${device.deviceName} → ${dev.deviceName}")
                    }
                    client.open(dev)
                    if (attempt == 1) {
                        updateStep(0, "完成", "USB + PTP 接口已打开")
                        log("✓ 连接成功")
                    }
                    val (t, d) = client.getDeviceInfo()
                    if (t.ok) {
                        txInfo = t
                        devInfo = d
                        info = d
                        break
                    }
                    lastErr = t.error ?: t.responseName
                    log("· 第 $attempt 次 GetDeviceInfo 失败: $lastErr")
                } catch (e: Exception) {
                    lastErr = "${e.javaClass.simpleName}: ${e.message}"
                    log("· 第 $attempt 次连接异常: $lastErr")
                }
            }
            if (txInfo == null || !txInfo.ok || devInfo == null) {
                updateStep(1, "失败", lastErr)
                return Conclusion(
                    Level.FAIL, "PTP 握手失败（重试3次）",
                    "USB 能枚举但相机不响应 GetDeviceInfo（$lastErr）。这是间歇性底层问题：请换原装数据线、确保 OTG 供电充足（换带供电 Hub），并在导出日志中查看 bulk OUT 耗时（约10s=设备不就绪，约0ms=端点STALL）。"
                )
            }
            updateStep(1, "完成", "${devInfo!!.manufacturer} ${devInfo.model} · ${devInfo.operations.size} 项操作")
            log("型号: ${devInfo.model} / 版本 ${devInfo.deviceVersion} / SN ${devInfo.serialNumber}")
            log("关键命令: 0x9435=${devInfo.supports(PtpClient.OC_NIKON_CHANGE_APPLICATION_MODE)}, " +
                "0x9207=${devInfo.supports(PtpClient.OC_NIKON_INITIATE_CAPTURE_REC_IN_MEDIA)}, " +
                "0x100E=${devInfo.supports(PtpClient.OC_INITIATE_CAPTURE)}")

            // 打开会话
            val txOpen = client.openSession()
            if (!txOpen.ok && txOpen.responseName != "SessionAlreadyOpen") {
                log("⚠ OpenSession 返回 ${txOpen.responseName}，后续命令可能受影响")
            }

            // ③ 模式切换
            // ★ 真机（Z50 II）验证：0x9435(1) 返回 AccessDenied，0x90C2(1) 才是有效的遥控模式
            updateStep(2, "进行中")
            var modeOk = false
            val modeCandidates = listOf(
                PtpClient.OC_NIKON_CHANGE_CAMERA_MODE to intArrayOf(1),          // 0x90C2(1) 真机验证首选
                PtpClient.OC_NIKON_CHANGE_APPLICATION_MODE to intArrayOf(1)      // 0x9435(1) 备选
            )
            for ((op, params) in modeCandidates) {
                val tx = client.transaction(op, params)
                if (tx.ok) {
                    modeOk = true
                    updateStep(2, "完成", "${PtpClient.opName(op)} 成功")
                    log("✓ 模式切换成功：${PtpClient.opName(op)}")
                    break
                }
                log("· ${PtpClient.opName(op)} 返回 ${tx.responseName}")
            }
            if (!modeOk) updateStep(2, "跳过", "两种模式命令均未成功，部分机型直连即遥控模式")

            // DeviceReady 探测（快门前预热，提升命中率）
            val ready = client.transaction(PtpClient.OC_NIKON_DEVICE_READY)
            log("DeviceReady: ${ready.responseName}")

            // ★ 真实存储卡 ID：尼康必须用 0x9209，通配 0xFFFFFFFF 查不到新对象
            val storageId = client.getStorageId()
            log("对象查询使用存储 ID: 0x%08X".format(storageId))

            // 快门前基线（真实卡 ID）
            val (_, handlesBefore) = client.getObjectHandles(storageId)
            log("快门前对象基线: ${handlesBefore.size} 个")

            // ④ 遥控快门
            if (!doShutter) {
                updateStep(3, "跳过", "安全模式")
                updateStep(4, "跳过", "安全模式")
                log("[安全模式] 未触发快门")
                client.closeSession()
                return Conclusion(
                    Level.SUCCESS, "安全验证通过：连接与信息读取正常",
                    "设备识别正常。可以点击「完整验证」测试快门与传图。测试前请确认相机已对焦、镜头无遮挡。"
                )
            }

            updateStep(3, "进行中")
            var fired = false
            // ★ 真机（Z50 II）验证：0x9207 返回 OK 但【不拍照】（空响应）；
            //   真正写卡的是标准 0x100E。且响应 OK ≠ 真拍到，必须用对象数变化二次确认。
            val shutterCandidates = listOf(
                PtpClient.OC_INITIATE_CAPTURE to intArrayOf(),                          // 0x100E 真机验证首选
                PtpClient.OC_NIKON_INITIATE_CAPTURE_REC_IN_MEDIA to intArrayOf(1, 1)    // 0x9207(1,1) 备选
            )
            for ((op, params) in shutterCandidates) {
                var tx = client.transaction(op, params)
                // DeviceBusy / AccessDenied 做有限重试（尼康固件状态机需要）
                if (!tx.ok && tx.responseName in listOf("DeviceBusy", "AccessDenied")) {
                    for (attempt in 1..2) {
                        Thread.sleep(800)
                        client.transaction(PtpClient.OC_NIKON_DEVICE_READY, label = "重试前 DeviceReady")
                        val retry = client.transaction(op, params)
                        if (retry.ok) { tx = retry; break }
                    }
                }
                if (!tx.ok) {
                    log("· ${PtpClient.opName(op)} 返回 ${tx.responseName}")
                    continue
                }
                // 响应 OK 后，用对象数变化确认真的写卡
                Thread.sleep(1500)
                val (_, after) = client.getObjectHandles(storageId)
                if (after.size > handlesBefore.size) {
                    fired = true
                    updateStep(3, "完成", "${PtpClient.opName(op)} · 对象 ${handlesBefore.size}→${after.size}")
                    log("✓ 快门成功并确认写卡：${PtpClient.opName(op)}（对象 ${handlesBefore.size} → ${after.size}）")
                    break
                } else {
                    log("· ${PtpClient.opName(op)} 返回 OK 但对象数未增加（空响应），继续尝试下一种")
                }
            }
            if (!fired) {
                updateStep(3, "失败", "快门命令均未产生新照片")
                return Conclusion(
                    Level.WARN, "快门未触发",
                    "快门命令返回 OK 但未写卡。请确认：①曝光在 P/A/S/M 档；②关闭实时取景；③镜头合焦；④非视频模式。"
                )
            }

            // ⑤ 等待新照片 + 传图
            updateStep(4, "进行中")
            val newHandles = mutableListOf<Int>()
            val deadline = System.currentTimeMillis() + 12000
            while (System.currentTimeMillis() < deadline) {
                val (_, handles) = client.getObjectHandles(storageId)
                val added = handles.filter { !handlesBefore.contains(it) }
                if (added.isNotEmpty()) {
                    newHandles.addAll(added)
                    break
                }
                Thread.sleep(1000)
            }

            if (newHandles.isEmpty()) {
                updateStep(4, "失败", "未发现新照片")
                return Conclusion(
                    Level.WARN, "快门成功但未检测到新照片",
                    "照片可能未写入卡，或需用 0x9209 GetVendorStorageIDs 取有效卡 ID 再查。确认存储卡可写。"
                )
            }

            if (!doDownload) {
                updateStep(4, "完成", "检测到 ${newHandles.size} 张，未下载")
                return Conclusion(Level.SUCCESS, "快门与入库成功", "已跳过下载。")
            }

            var savedCount = 0
            for (h in newHandles) {
                val (_, oi) = client.getObjectInfo(h)
                val tx = client.getObject(h) { done, total ->
                    if (total > 0 && done % (total / 4 + 1) == 0) {
                        log("  下载 ${done * 100 / total}%")
                    }
                }
                if (tx.ok && tx.data != null) {
                    savePhoto(tx.data!!, oi.filename)
                    savedCount++
                    log("✓ 已保存 ${oi.filename} (${tx.data!!.size} 字节)")
                } else {
                    log("✗ 下载失败: ${tx.error ?: tx.responseName}")
                }
            }

            client.closeSession()
            if (savedCount > 0) {
                updateStep(4, "完成", "已保存 $savedCount 张到相册")
                return Conclusion(
                    Level.SUCCESS, "✓✓ 全链路打通！V0 验证通过",
                    "连上→信息→快门→传图 全部成功，联机命门已确认，可进入 M1。请把导出的日志发回，用于固化本次成功的命令。"
                )
            } else {
                updateStep(4, "失败", "下载失败")
                return Conclusion(
                    Level.WARN, "传图失败",
                    "快门与入库成功但 GetObject 下载失败。可先测 GetThumb 小数据传输，确认大文件分块读取逻辑。"
                )
            }
        } catch (e: Exception) {
            log("✗ 异常: ${e.message}")
            return Conclusion(
                Level.FAIL, "执行异常：${e.message}",
                "请导出日志发回分析。常见原因：权限被撤销、相机断连、OTG 供电不足（换带供电 Hub）。"
            )
        } finally {
            client.close()
        }
        // try/catch 所有分支均已 return，此行仅为满足编译器对 block body 的返回要求
        throw IllegalStateException("unreachable")
    }

    private fun savePhoto(data: ByteArray, filename: String) {
        val clean = filename.ifBlank { "capture_${System.currentTimeMillis()}.jpg" }
            .replace(Regex("[\\\\/:*?\"<>|]"), "_")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = android.content.ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, clean)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/TetherV0")
            }
            val uri: Uri? = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
            uri?.let { contentResolver.openOutputStream(it)?.use { os -> os.write(data) } }
        } else {
            @Suppress("DEPRECATION")
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "TetherV0")
            dir.mkdirs()
            File(dir, clean).writeBytes(data)
        }
    }

    private fun exportLog() {
        val text = logLines.joinToString("\n")
        val ts = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.getDefault()).format(Date())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = android.content.ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, "tetherv0_log_$ts.txt")
                put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            uri?.let {
                contentResolver.openOutputStream(it)?.use { os -> os.write(text.toByteArray()) }
                Toast.makeText(this, "日志已导出到下载目录", Toast.LENGTH_SHORT).show()
            }
        } else {
            @Suppress("DEPRECATION")
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "")
            File(dir, "tetherv0_log_$ts.txt").writeText(text)
            Toast.makeText(this, "日志已导出到下载目录", Toast.LENGTH_SHORT).show()
        }
    }
}

// ---------------------------------------------------------------------------
// Compose UI
// ---------------------------------------------------------------------------
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TetherScreen(
    deviceLabel: String,
    steps: List<MainActivity.StepState>,
    logLines: List<String>,
    conclusion: MainActivity.Conclusion?,
    busy: Boolean,
    onRefresh: () -> Unit,
    onRunFull: () -> Unit,
    onRunSafe: () -> Unit,
    onExportLog: () -> Unit
) {
    val scroll = rememberScrollState()
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("联机验证 V0 · Z50 II") },
                actions = {
                    TextButton(onClick = onRefresh) { Text("刷新设备") }
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .padding(padding)
                .padding(16.dp)
                .fillMaxSize()
                .verticalScroll(scroll),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // 设备卡片
            Card(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) {
                Column(Modifier.padding(16.dp)) {
                    Text("相机", fontSize = 13.sp, color = Color.Gray)
                    Text(deviceLabel, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                }
            }

            // 权限引导提示（方案记录的 OriginOS / 供电坑）
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF4E5))
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("真机提示", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Text("· vivo OriginOS 授权弹窗可能收在通知栏，点运行后下拉查看；授权后自动续跑", fontSize = 12.sp)
                    Text("· 用 OTG 转接头 + 尼康原装数据线；相机设为 MTP/PTP 模式", fontSize = 12.sp)
                    Text("· 若频繁断连，换带供电的 USB-C Hub", fontSize = 12.sp)
                    Text("· 测快门前关闭实时取景（固件限制：取景时遥控快门可能失效）", fontSize = 12.sp)
                }
            }

            // 步骤列表
            Text("验证流程", fontWeight = FontWeight.Bold, fontSize = 15.sp)
            steps.forEach { step ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(
                            when (step.status) {
                                "完成" -> Color(0xFFE8F5E9)
                                "失败" -> Color(0xFFFFEBEE)
                                "进行中" -> Color(0xFFE3F2FD)
                                else -> Color(0xFFF5F5F5)
                            },
                            RoundedCornerShape(8.dp)
                        )
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        when (step.status) {
                            "完成" -> "✓"; "失败" -> "✗"; "进行中" -> "…"; else -> "○"
                        },
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                        color = when (step.status) {
                            "完成" -> Color(0xFF2E7D32); "失败" -> Color(0xFFC62828)
                            "进行中" -> Color(0xFF1565C0); else -> Color.Gray
                        },
                        modifier = Modifier.width(28.dp)
                    )
                    Column {
                        Text(step.title, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        if (step.detail.isNotBlank()) {
                            Text(step.detail, fontSize = 12.sp, color = Color.Gray)
                        }
                    }
                }
            }

            // 按钮
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(onClick = onRunSafe, enabled = !busy, modifier = Modifier.weight(1f)) {
                    Text("安全验证")
                }
                Button(onClick = onRunFull, enabled = !busy, modifier = Modifier.weight(1f)) {
                    Text(if (busy) "运行中…" else "完整验证")
                }
            }
            Text(
                "安全验证=只测连接与信息；完整验证=含快门与传图（会实际拍照）",
                fontSize = 11.sp, color = Color.Gray
            )

            // 结论卡片
            conclusion?.let { c ->
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = when (c.level) {
                            MainActivity.Level.SUCCESS -> Color(0xFFE8F5E9)
                            MainActivity.Level.WARN -> Color(0xFFFFF8E1)
                            MainActivity.Level.FAIL -> Color(0xFFFFEBEE)
                        }
                    )
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(c.text, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        Text(c.advice, fontSize = 13.sp)
                    }
                }
            }

            // 日志区
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("通信日志", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                Spacer(Modifier.weight(1f))
                TextButton(onClick = onExportLog) { Text("导出日志") }
            }
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 160.dp, max = 320.dp)
                    .background(Color(0xFF212121), RoundedCornerShape(8.dp))
                    .padding(12.dp)
                    .verticalScroll(rememberScrollState())
            ) {
                if (logLines.isEmpty()) {
                    Text("点击「完整验证」开始，日志将实时显示在这里", color = Color(0xFF9E9E9E), fontSize = 12.sp)
                } else {
                    logLines.forEach { line ->
                        Text(
                            line,
                            color = when {
                                line.contains("✓") -> Color(0xFF69F0AE)
                                line.contains("✗") -> Color(0xFFFF5252)
                                line.contains("⚠") -> Color(0xFFFFD740)
                                line.contains("→") -> Color(0xFF64B5F6)
                                line.contains("←") -> Color(0xFFB0BEC5)
                                else -> Color(0xFFE0E0E0)
                            },
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp
                        )
                    }
                }
            }
        }
    }
}
