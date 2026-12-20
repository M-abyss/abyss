package com.tether.v0

import android.hardware.usb.UsbConfiguration
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.CharBuffer

/**
 * PtpClient —— Android USB Host 下自包含的精简 PTP 协议栈（V0 真机验证用）。
 *
 * 不依赖第三方库，便于真机问题时直接定位。协议常量与桌面版 ptp_core.py 一致。
 * 所有方法都是阻塞的，调用方必须在后台线程执行（MainActivity 用协程 IOException 调度）。
 */
class PtpClient(
    private val manager: UsbManager,
    val device: UsbDevice,
    private val log: (String) -> Unit,
    private val timeoutMs: Int = 10000
) {
    private var connection: UsbDeviceConnection? = null
    private var usbInterface: UsbInterface? = null
    private var epIn: UsbEndpoint? = null
    private var epOut: UsbEndpoint? = null
    private var epInterrupt: UsbEndpoint? = null
    private var tid = 0
    val events = mutableListOf<Pair<Int, ByteArray>>()

    // ★接收缓冲区：一次 bulk IN 读 16KB 存起来，readExact 从缓冲里取。
    // 原实现每次只向端点要 12 字节（容器头），若相机把「头 + 数据」合成一个包返回，
    // 多余字节的去向不可控且无法观测。缓冲化后可准确知道每笔事务从设备读到了多少字节，
    // 这正是 11:57 日志缺失的关键诊断信息（当时只看到「IN 超时」，不知道读到了几字节）。
    private val inBuf = ByteArray(16384)
    private var inBufPos = 0
    private var inBufLen = 0

    // ---- 常量 ----
    companion object {
        const val TYPE_COMMAND = 0x0001
        const val TYPE_DATA = 0x0002
        const val TYPE_RESPONSE = 0x0003
        const val TYPE_EVENT = 0x0004

        const val OC_GET_DEVICE_INFO = 0x1001
        const val OC_OPEN_SESSION = 0x1002
        const val OC_CLOSE_SESSION = 0x1003
        const val OC_GET_STORAGE_IDS = 0x1004
        const val OC_GET_OBJECT_HANDLES = 0x1007
        const val OC_GET_OBJECT_INFO = 0x1008
        const val OC_GET_OBJECT = 0x1009
        const val OC_GET_THUMB = 0x100A
        const val OC_INITIATE_CAPTURE = 0x100E

        const val OC_GET_PROP_VALUE = 0x1015
        const val OC_SET_PROP_VALUE = 0x1016

        const val OC_NIKON_CHANGE_CAMERA_MODE = 0x90C2
        const val OC_NIKON_DEVICE_READY = 0x90C8
        const val OC_NIKON_GET_VENDOR_STORAGE_IDS = 0x9209
        const val OC_NIKON_INITIATE_CAPTURE_REC_IN_MEDIA = 0x9207
        const val OC_NIKON_CHANGE_APPLICATION_MODE = 0x9435

        // 实时取景（已在桌面端 Z50 II 真机验证通过的同一套命令）
        const val OC_NIKON_START_LIVEVIEW = 0x9201
        const val OC_NIKON_END_LIVEVIEW = 0x9202
        const val OC_NIKON_GET_LIVEVIEW_IMG = 0x9203
        const val OC_NIKON_GET_LIVEVIEW_IMG_EX = 0x9428
        const val OC_NIKON_CHANGE_AF_AREA = 0x9205
        const val OC_NIKON_AF_DRIVE = 0x90C1

        const val DPC_LIVEVIEW_PROHIBIT = 0xD1A4
        const val DPC_LIVEVIEW_SIZE = 0xD1AC
        const val DPC_LIVEVIEW_COMPRESSION = 0xD1BC

        const val RESP_OK = 0x2001
        const val RESP_DEVICE_BUSY = 0x2019
        const val EVENT_OBJECT_ADDED = 0x4002

        fun opName(op: Int) = when (op) {
            OC_GET_DEVICE_INFO -> "GetDeviceInfo"
            OC_OPEN_SESSION -> "OpenSession"
            OC_CLOSE_SESSION -> "CloseSession"
            OC_GET_OBJECT_HANDLES -> "GetObjectHandles"
            OC_GET_OBJECT_INFO -> "GetObjectInfo"
            OC_GET_OBJECT -> "GetObject"
            OC_GET_THUMB -> "GetThumb"
            OC_INITIATE_CAPTURE -> "InitiateCapture"
            OC_NIKON_CHANGE_APPLICATION_MODE -> "Nikon.ChangeApplicationMode"
            OC_NIKON_CHANGE_CAMERA_MODE -> "Nikon.ChangeCameraMode"
            OC_NIKON_DEVICE_READY -> "Nikon.DeviceReady"
            OC_NIKON_GET_VENDOR_STORAGE_IDS -> "Nikon.GetVendorStorageIDs"
            OC_NIKON_INITIATE_CAPTURE_REC_IN_MEDIA -> "Nikon.InitiateCaptureRecInMedia"
            OC_GET_PROP_VALUE -> "GetPropValue"
            OC_SET_PROP_VALUE -> "SetPropValue"
            OC_NIKON_START_LIVEVIEW -> "Nikon.StartLiveView"
            OC_NIKON_END_LIVEVIEW -> "Nikon.EndLiveView"
            OC_NIKON_GET_LIVEVIEW_IMG -> "Nikon.GetLiveViewImg"
            OC_NIKON_GET_LIVEVIEW_IMG_EX -> "Nikon.GetLiveViewImgEx"
            OC_NIKON_CHANGE_AF_AREA -> "Nikon.ChangeAfArea"
            OC_NIKON_AF_DRIVE -> "Nikon.AfDrive"
            else -> "0x%04X".format(op)
        }

        fun respName(code: Int) = when (code) {
            0x2001 -> "OK"
            0x2002 -> "GeneralError"
            0x2003 -> "SessionNotOpen"
            0x2005 -> "OperationNotSupported"
            0x2006 -> "ParameterNotSupported"
            0x200F -> "AccessDenied"   // 尼康 Z50 II 用 0x200F（非标准 0x2013）
            0x2013 -> "AccessDenied"
            0x2019 -> "DeviceBusy"
            0x201D -> "InvalidParameter"
            0x201E -> "SessionAlreadyOpen"
            else -> "0x%04X".format(code)
        }

        fun findNikonDevices(manager: UsbManager): List<UsbDevice> {
            val list = mutableListOf<UsbDevice>()
            for (device in manager.deviceList.values) {
                if (device.vendorId == 0x04B0) list.add(device) // Nikon
            }
            return list
        }

        /** 设备是否暴露 Still Image Capture(class 6) 接口 —— 即是否处于 MTP/PTP 模式。 */
        fun hasPtpInterface(dev: UsbDevice): Boolean {
            for (ci in 0 until dev.configurationCount) {
                val cfg = dev.getConfiguration(ci)
                for (ii in 0 until cfg.interfaceCount) {
                    if (cfg.getInterface(ii).interfaceClass == UsbConstants.USB_CLASS_STILL_IMAGE) return true
                }
            }
            return false
        }

        /** 设备声明的最大取电（mA）；读不到返回 -1。供电不足是有线联机最常见的物理根因。 */
        fun declaredMaxPower(dev: UsbDevice): Int {
            var best = -1
            for (ci in 0 until dev.configurationCount) {
                val cfg = dev.getConfiguration(ci)
                val v = try { cfg.maxPower * 2 } catch (_: Exception) { -1 }
                if (v > best) best = v
            }
            return best
        }
    }

    class PtpException(message: String) : Exception(message)

    data class DeviceInfo(
        var manufacturer: String = "",
        var model: String = "",
        var deviceVersion: String = "",
        var serialNumber: String = "",
        var vendorExtensionId: Long = 0,
        var operations: List<Int> = emptyList(),
        var events: List<Int> = emptyList()
    ) {
        fun supports(op: Int) = operations.contains(op)
    }

    data class ObjectInfo(
        var format: Int = 0,
        var compressedSize: Long = 0,
        var width: Long = 0,
        var height: Long = 0,
        var filename: String = "",
        var captureDate: String = ""
    )

    data class Transaction(
        val opcode: Int,
        val label: String,
        val response: Int?,
        val responseName: String,
        val ok: Boolean,
        val data: ByteArray?,
        val error: String?
    )

    // ---- 生命周期 ----
    fun open(dev: UsbDevice = device) {
        // 关键修复：遍历【所有配置】找含 Still Image Capture (class 6) 接口的配置。
        // 旧实现用 device.getInterface()（扁平化所有配置的接口），可能选到未激活配置里的接口，
        // 导致 bulkTransfer OUT 超时返回 -1。桌面版 ptp_core.py 显式 set_configuration，这里对齐。
        var targetConfig: UsbConfiguration? = null
        var iface: UsbInterface? = null
        for (ci in 0 until dev.configurationCount) {
            val cfg = dev.getConfiguration(ci)
            for (ii in 0 until cfg.interfaceCount) {
                val candidate = cfg.getInterface(ii)
                if (candidate.interfaceClass == UsbConstants.USB_CLASS_STILL_IMAGE) {
                    targetConfig = cfg
                    iface = candidate
                    break
                }
            }
            if (iface != null) break
        }
        if (iface == null) {
            // 回退：找有 bulk IN+OUT 的接口的配置
            for (ci in 0 until dev.configurationCount) {
                val cfg = dev.getConfiguration(ci)
                for (ii in 0 until cfg.interfaceCount) {
                    val candidate = cfg.getInterface(ii)
                    var hasIn = false; var hasOut = false
                    for (j in 0 until candidate.endpointCount) {
                        val ep = candidate.getEndpoint(j)
                        if (ep.type != UsbConstants.USB_ENDPOINT_XFER_BULK) continue
                        if (ep.direction == UsbConstants.USB_DIR_IN) hasIn = true
                        if (ep.direction == UsbConstants.USB_DIR_OUT) hasOut = true
                    }
                    if (hasIn && hasOut) {
                        targetConfig = cfg
                        iface = candidate
                        break
                    }
                }
                if (iface != null) break
            }
        }
        if (iface == null) throw PtpException("未找到 PTP 接口（Still Image / bulk IN+OUT）")

        val conn = manager.openDevice(dev)
            ?: throw PtpException("openDevice 失败：请检查 USB 权限是否已授予")
        connection = conn

        // 诊断：读当前生效配置 + 配置描述符里的 bMaxPower / 供电属性。
        // bMaxPower 直接回答「是不是供电不足」——这是有线联机最常见的物理层根因。
        dumpDescriptors(conn)

        // 对齐桌面端 set_configuration：确保激活的是含 PTP 接口的配置。
        // ★关键修正：Android 的 setConfiguration 即使目标配置已生效也会下发 SET_CONFIGURATION，
        // 这会复位设备端点并可能直接打断相机端 PTP 会话——正是「首次 OUT 成功、自愈重连后 OUT 也超时」
        // 的成因。所以先读当前生效配置，只有确实不一致才切换。
        if (targetConfig != null) {
            val active = readActiveConfiguration(conn)
            if (active == targetConfig!!.id) {
                log("当前配置已生效(id=$active)，跳过 setConfiguration（避免复位设备打断会话）")
            } else {
                val ok = conn.setConfiguration(targetConfig)
                log("setConfiguration(id=${targetConfig!!.id})=$ok（原生效配置=$active）")
                // 切换配置会复位端点，稍等设备重新就绪
                Thread.sleep(300)
            }
        }

        for (j in 0 until iface.endpointCount) {
            val ep = iface.getEndpoint(j)
            when {
                ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.direction == UsbConstants.USB_DIR_IN ->
                    if (epIn == null) epIn = ep
                ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.direction == UsbConstants.USB_DIR_OUT ->
                    if (epOut == null) epOut = ep
                ep.type == UsbConstants.USB_ENDPOINT_XFER_INT && ep.direction == UsbConstants.USB_DIR_IN ->
                    if (epInterrupt == null) epInterrupt = ep
            }
        }
        if (epIn == null || epOut == null) throw PtpException("缺少 bulk IN/OUT 端点")
        if (!conn.claimInterface(iface, true)) throw PtpException("claimInterface 失败")
        usbInterface = iface
        log("接口 ${iface.id} class=0x%02X, bulk IN=0x%02X OUT=0x%02X, INT IN=%s".format(
            iface.interfaceClass, epIn!!.address, epOut!!.address,
            if (epInterrupt != null) "0x%02X".format(epInterrupt!!.address) else "无"))

        // 排空陈旧数据：此时尚未发送任何命令，IN 上若有数据必然是上一轮残留，
        // 不排空会被第一笔事务当成响应头解析，造成「读到了字节但解析失败」或错位。
        inBufPos = 0
        inBufLen = 0
        try {
            val junk = ByteArray(16384)
            var drained = 0
            for (i in 0 until 4) {
                val n = conn.bulkTransfer(epIn, junk, 0, junk.size, 120)
                if (n <= 0) break
                drained += n
            }
            log("  排空残留数据: ${drained}B")
        } catch (_: Exception) {}
        // 给设备一点就绪时间（相机端 USB 状态机在枚举后需要短暂稳定）
        Thread.sleep(300)
    }

    /** GET_CONFIGURATION(0x08) 读当前生效的配置值；失败返回 -1。 */
    private fun readActiveConfiguration(conn: UsbDeviceConnection): Int {
        return try {
            val buf = ByteArray(1)
            val n = conn.controlTransfer(0x80, 0x08, 0, 0, buf, buf.size, 1000)
            if (n == 1) buf[0].toInt() and 0xFF else -1
        } catch (_: Exception) { -1 }
    }

    /**
     * 读设备/配置描述符，打印供电相关字段。
     * 配置描述符 offset 8 = bMaxPower（单位 2mA），offset 7 = bmAttributes（bit6=自供电）。
     * 这是判断「手机 OTG 供电是否够」的硬证据——桌面端能通说明相机需求在 PC 供电范围内，
     * 手机若只能给 500mA 而相机要 896mA，就会表现为设备沉默 / 零数据。
     */
    private fun dumpDescriptors(conn: UsbDeviceConnection) {
        try {
            val raw = ByteArray(255)
            // GET_DESCRIPTOR(0x06) type=CONFIGURATION(0x02) index=0
            val n = conn.controlTransfer(0x80, 0x06, (0x02 shl 8) or 0, 0, raw, raw.size, 1000)
            if (n < 9) {
                log("  描述符读取失败(n=$n)，无法确认供电参数")
                return
            }
            val attrs = raw[7].toInt() and 0xFF
            val maxPower = (raw[8].toInt() and 0xFF) * 2
            val selfPowered = (attrs and 0x40) != 0
            val remoteWake = (attrs and 0x20) != 0
            log("  配置描述符: bMaxPower=${maxPower}mA, 自供电=$selfPowered, 远程唤醒=$remoteWake")
            if (maxPower >= 500) {
                log("  ⚠ 相机声明需要 ${maxPower}mA，手机 OTG 若供电不足会沉默/掉线 → 建议带供电 Hub")
            }
        } catch (e: Exception) {
            log("  描述符读取异常: ${e.message}")
        }
    }

    fun close() {
        try {
            val iface = usbInterface
            if (iface != null) connection?.releaseInterface(iface)
        } catch (_: Exception) {}
        try {
            connection?.close()
        } catch (_: Exception) {}
        connection = null
        // ★自愈重试关键：清空端点/接口引用，确保 open() 重新枚举时拿到全新对象，
        // 避免复用上一次 stall 状态下拿到的端点。
        usbInterface = null
        epIn = null
        epOut = null
        epInterrupt = null
        inBufPos = 0
        inBufLen = 0
        tid = 0
    }

    // ---- 容器收发 ----
    private fun nextTid(): Int {
        tid = (tid + 1) and 0x7FFFFFFF
        if (tid == 0) tid = 1
        return tid
    }

    private fun writeRaw(data: ByteArray, what: String) {
        val conn = connection ?: throw PtpException("连接已关闭")
        val out = epOut ?: throw PtpException("缺少 bulk OUT 端点")
        var off = 0
        while (off < data.size) {
            val want = minOf(data.size - off, 16384)
            val t0 = System.currentTimeMillis()
            val n = conn.bulkTransfer(out, data, off, want, timeoutMs)
            val dt = System.currentTimeMillis() - t0
            // 诊断：区分「立即 -1」(端点 STALL) 与「10秒 -1」(设备不响应/供电或不就绪)
            log("    bulk OUT @$what 请求${want}B 实写${n}B 耗时${dt}ms")
            if (n <= 0) throw PtpException("bulkTransfer OUT 失败($n) @ $what（${dt}ms）")
            off += n
        }
    }

    /** 向 bulk IN 要一批数据进缓冲区；返回实际读到的字节数（<=0 视为失败）。 */
    private fun fillInBuf(what: String): Int {
        val conn = connection ?: throw PtpException("连接已关闭")
        val inEp = epIn ?: throw PtpException("缺少 bulk IN 端点")
        val t0 = System.currentTimeMillis()
        val n = conn.bulkTransfer(inEp, inBuf, 0, inBuf.size, timeoutMs)
        val dt = System.currentTimeMillis() - t0
        inBufPos = 0
        inBufLen = if (n > 0) n else 0
        // 诊断关键：区分「立即 -1」(端点 STALL/主机侧状态) 与「10s 超时」(设备完全沉默)
        log("    bulk IN @$what 请求${inBuf.size}B 实读${n}B 耗时${dt}ms")
        return n
    }

    private fun readExact(size: Int, what: String): ByteArray {
        val out = ByteArray(size)
        var off = 0
        while (off < size) {
            if (inBufPos >= inBufLen) {
                val n = fillInBuf(what)
                if (n <= 0) throw PtpException("bulkTransfer IN 超时/失败($n) @ $what")
            }
            val take = minOf(size - off, inBufLen - inBufPos)
            System.arraycopy(inBuf, inBufPos, out, off, take)
            inBufPos += take
            off += take
        }
        return out
    }

    private data class Container(val type: Int, val code: Int, val tid: Int, val payload: ByteArray)

    private fun readContainer(what: String): Container {
        val header = readExact(12, "$what 头")
        val bb = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
        val length = bb.int
        val type = bb.short.toInt() and 0xFFFF
        val code = bb.short.toInt() and 0xFFFF
        val transactionId = bb.int
        if (length < 12 || length > 512 * 1024 * 1024) throw PtpException("非法容器长度 $length @ $what")
        val payload = if (length > 12) readExact(length - 12, "$what 体") else ByteArray(0)
        return Container(type, code, transactionId, payload)
    }

    /**
     * 非阻塞读走中断端点的相机事件（对齐桌面版 _poll_interrupt_events）。
     * 尼康相机把 ObjectAdded/CaptureComplete 等事件放这里，长期不读会让 bulk 端点 STALL，
     * 表现就是 bulk IN 读不到响应（本次日志的核心症状）。
     * ★关键：必须用 5 参数 bulkTransfer(endpoint, buf, offset, length, timeout)；
     *   4 参数版会把 length 误当 timeout，导致读失败——这是上一版用错的地方。
     */
    private fun pollInterruptEvents() {
        val conn = connection ?: return
        val ep = epInterrupt ?: return
        try {
            for (i in 0 until 16) {
                val buf = ByteArray(64)
                val n = conn.bulkTransfer(ep, buf, 0, buf.size, 50)
                if (n < 12) break
                val bb = ByteBuffer.wrap(buf, 0, n).order(ByteOrder.LITTLE_ENDIAN)
                val len = bb.int
                val ctype = bb.short.toInt() and 0xFFFF
                val code = bb.short.toInt() and 0xFFFF
                if (len < 12 || len > 4096 || ctype != TYPE_EVENT) break
                events.add(code to ByteArray(0))
                log("  ← 中断事件 0x%04X".format(code))
            }
        } catch (_: Exception) {}
    }

    fun transaction(
        opcode: Int,
        params: IntArray = intArrayOf(),
        label: String = opName(opcode),
        dataOut: ByteArray? = null
    ): Transaction {
        val txId = nextTid()
        val p = params.take(5)
        val cmd = ByteBuffer.allocate(12 + p.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        cmd.putInt(12 + p.size * 4); cmd.putShort(TYPE_COMMAND.toShort())
        cmd.putShort(opcode.toShort()); cmd.putInt(txId)
        p.forEach { cmd.putInt(it) }

        val result = Transaction(opcode, label, null, "", false, null, null)
        var lastError: String? = null
        // ★本次改动：事务内部做 2 次尝试。第 2 次前先读走中断端点事件再重发命令。
        // 依据 11:47 日志：失败路径从没读过中断端点，而桌面端每笔事务都读 → 稳定。
        for (attempt in 1..2) {
            try {
                if (attempt > 1) {
                    log("  ⟳ $label 第 2 次尝试：先读走中断事件(0x83)后重发命令...")
                    pollInterruptEvents()
                    // 清空接收缓冲：上一笔失败可能留下残留字节，不清会被当成新响应头解析
                    inBufPos = 0
                    inBufLen = 0
                    Thread.sleep(200)
                }
                log("→ $label(${p.joinToString { "0x%X".format(it) }}) tid=$txId")
                writeRaw(cmd.array(), label)
                if (dataOut != null) {
                    val dc = ByteBuffer.allocate(12 + dataOut.size).order(ByteOrder.LITTLE_ENDIAN)
                    dc.putInt(12 + dataOut.size); dc.putShort(TYPE_DATA.toShort())
                    dc.putShort(opcode.toShort()); dc.putInt(txId); dc.put(dataOut)
                    writeRaw(dc.array(), "$label 数据")
                }

                var data: ByteArray? = null
                var response: Int? = null
                for (i in 0 until 8) {
                    val c = readContainer(label)
                    when (c.type) {
                        TYPE_EVENT -> {
                            events.add(c.code to c.payload)
                            log("  ← 事件 0x%04X".format(c.code))
                        }
                        TYPE_DATA -> data = c.payload
                        TYPE_RESPONSE -> { response = c.code; break }
                    }
                }
                if (response == null) throw PtpException("未收到响应容器")

                val ok = response == RESP_OK
                // 事务成功后也读走中断端点事件，防止堆积影响下一笔。
                pollInterruptEvents()
                return Transaction(opcode, label, response, respName(response!!), ok, data, null).also {
                    log("← $label: ${respName(response)}")
                }
            } catch (e: Exception) {
                lastError = e.message
                log("✗ $label 第 $attempt 次失败: ${e.message}")
                // 失败后立刻尝试读走中断端点（这是上一版完全缺失的路径）
                if (attempt == 1) {
                    log("  · 失败后立即 drain 中断端点 0x83...")
                    pollInterruptEvents()
                }
            }
        }
        return result.copy(responseName = "ERROR", error = lastError ?: "未知错误")
    }

    // ---- 高层操作 ----
    fun getDeviceInfo(): Pair<Transaction, DeviceInfo> {
        val tx = transaction(OC_GET_DEVICE_INFO)
        val info = if (tx.ok && tx.data != null) parseDeviceInfo(tx.data!!) else DeviceInfo()
        return tx to info
    }

    fun openSession() = transaction(OC_OPEN_SESSION, intArrayOf(1))
    fun closeSession() = transaction(OC_CLOSE_SESSION)

    /**
     * 获取真实存储卡 ID（尼康必须用 0x9209；通配 0xFFFFFFFF 查不到新对象）。
     * 真机 Z50 II 返回 0x00010001。失败时回退 -1（即 0xFFFFFFFF）。
     */
    fun getStorageId(): Int {
        val tx = transaction(OC_NIKON_GET_VENDOR_STORAGE_IDS, label = "GetVendorStorageIDs(0x9209)")
        val d = tx.data
        if (tx.ok && d != null && d.size >= 8) {
            val n = (d[0].toInt() and 0xFF) or ((d[1].toInt() and 0xFF) shl 8)
            if (n >= 1) {
                val off = 4
                val sid = (d[off].toInt() and 0xFF) or
                    ((d[off + 1].toInt() and 0xFF) shl 8) or
                    ((d[off + 2].toInt() and 0xFF) shl 16) or
                    ((d[off + 3].toInt() and 0xFF) shl 24)
                log("使用真实存储卡 ID: 0x%08X".format(sid))
                return sid
            }
        }
        log("0x9209 未返回有效卡 ID，回退通配 0xFFFFFFFF")
        return -1
    }

    fun getObjectHandles(
        storage: Int = -1,
        format: Int = 0,
        association: Int = 0
    ): Pair<Transaction, List<Int>> {
        val tx = transaction(OC_GET_OBJECT_HANDLES, intArrayOf(storage, format, association))
        val handles = mutableListOf<Int>()
        if (tx.ok && tx.data != null) {
            val bb = ByteBuffer.wrap(tx.data).order(ByteOrder.LITTLE_ENDIAN)
            if (bb.capacity() >= 4) {
                val count = bb.int
                repeat(minOf(count, 100000)) { if (bb.remaining() >= 4) handles.add(bb.int) }
            }
        }
        return tx to handles
    }

    fun getObjectInfo(handle: Int): Pair<Transaction, ObjectInfo> {
        val tx = transaction(OC_GET_OBJECT_INFO, intArrayOf(handle))
        val oi = if (tx.ok && tx.data != null) parseObjectInfo(tx.data!!) else ObjectInfo()
        return tx to oi
    }

    /** 取缩略图（0x100A）。失败返回 null，UI 侧回退为直接拉原图。 */
    fun getThumb(handle: Int): ByteArray? {
        val tx = transaction(OC_GET_THUMB, intArrayOf(handle), label = "GetThumb")
        return if (tx.ok && tx.data != null && tx.data!!.size > 4) tx.data else null
    }

    /** 下载对象；大文件按容器长度分块读取。onProgress(done, total) 供 UI 显示进度。 */
    fun getObject(handle: Int, onProgress: (Int, Int) -> Unit): Transaction {
        val txId = nextTid()
        val cmd = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN)
        cmd.putInt(16); cmd.putShort(TYPE_COMMAND.toShort())
        cmd.putShort(OC_GET_OBJECT.toShort()); cmd.putInt(txId); cmd.putInt(handle)
        try {
            log("→ GetObject(handle=0x%08X)".format(handle))
            writeRaw(cmd.array(), "GetObject")
            val header = readExact(12, "GetObject 数据头")
            val hb = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
            val length = hb.int; val type = hb.short.toInt() and 0xFFFF
            if (type != TYPE_DATA || length < 12) throw PtpException("期望数据包, type=$type len=$length")
            val total = length - 12
            val conn = connection ?: throw PtpException("连接已关闭")
            val buf = ByteArray(total)
            var off = 0
            while (off < total) {
                // 先消费缓冲区里已有的字节（readExact 读头时可能多读了后续数据）
                if (inBufPos < inBufLen) {
                    val take = minOf(total - off, inBufLen - inBufPos)
                    System.arraycopy(inBuf, inBufPos, buf, off, take)
                    inBufPos += take
                    off += take
                    onProgress(off, total)
                    continue
                }
                val want = minOf(total - off, 16384)
                val n = conn.bulkTransfer(epIn, buf, off, want, timeoutMs)
                if (n <= 0) throw PtpException("GetObject 下载中断($n) @ ${off}/${total}")
                off += n
                onProgress(off, total)
            }
            log("  ← 下载 $total 字节")
            val c = readContainer("GetObject 响应")
            if (c.type != TYPE_RESPONSE) throw PtpException("期望响应包")
            val ok = c.code == RESP_OK
            log("← GetObject: ${respName(c.code)}")
            return Transaction(OC_GET_OBJECT, "GetObject", c.code, respName(c.code), ok, buf, null)
        } catch (e: Exception) {
            log("✗ GetObject 失败: ${e.message}")
            return Transaction(OC_GET_OBJECT, "GetObject", null, "ERROR", false, null, e.message)
        }
    }

    // ---- 属性 ----
    fun getProp(code: Int): Transaction =
        transaction(OC_GET_PROP_VALUE, intArrayOf(code), label = "GetProp(0x%04X)".format(code))

    fun setProp(code: Int, payload: ByteArray): Transaction =
        transaction(OC_SET_PROP_VALUE, intArrayOf(code), label = "SetProp(0x%04X)".format(code), dataOut = payload)

    /** 读 u32 属性值；失败返回 null。 */
    fun getPropU32(code: Int): Long? {
        val tx = getProp(code)
        val d = tx.data ?: return null
        if (!tx.ok || d.size < 4) return null
        val bb = ByteBuffer.wrap(d).order(ByteOrder.LITTLE_ENDIAN)
        return bb.int.toLong() and 0xFFFFFFFFL
    }

    // ---- 实时取景 ----
    /**
     * 0x9201 StartLiveView + DeviceReady 轮询。
     * 与桌面端 start_liveview 完全同构：先查禁止条件，再设取景尺寸/压缩（被拒绝不阻塞）。
     * @return null 表示成功；否则为中文失败原因。
     */
    fun startLiveView(size: Int = 2, quality: Int = 2): String? {
        val cond = getPropU32(DPC_LIVEVIEW_PROHIBIT)
        if (cond != null && cond != 0L) {
            log("LiveViewProhibitionCondition=0x%08X".format(cond))
            if (cond and 0x8000L == 0L) {
                return "相机当前不允许开启实时取景（0x%08X）：请退出录像、装好镜头、确认电池电量与机身温度".format(cond)
            }
            // bit15 = 正在处理上一张拍摄，可稍等
            for (i in 0 until 20) {
                Thread.sleep(100)
                val again = getPropU32(DPC_LIVEVIEW_PROHIBIT)
                if (again == null || again == 0L) break
            }
        }
        for ((code, v) in listOf(DPC_LIVEVIEW_SIZE to size, DPC_LIVEVIEW_COMPRESSION to quality)) {
            try {
                val r = setProp(code, byteArrayOf((v and 0xFF).toByte()))
                if (!r.ok) log("设置属性 0x%04X=%d 被拒绝（忽略）".format(code, v))
            } catch (e: Exception) {
                log("设置属性 0x%04X 异常（忽略）: %s".format(code, e.message))
            }
        }
        val st = transaction(OC_NIKON_START_LIVEVIEW, label = "StartLiveView")
        if (!st.ok) return "StartLiveView 失败: ${st.responseName}"
        for (i in 0 until 60) {
            val r = transaction(OC_NIKON_DEVICE_READY, label = "DeviceReady")
            if (r.ok) return null
            if (r.response == RESP_DEVICE_BUSY) { Thread.sleep(50); continue }
            return "相机未进入实时取景: ${r.responseName}"
        }
        return "等待实时取景就绪超时"
    }

    fun endLiveView(): Boolean {
        return try {
            transaction(OC_NIKON_END_LIVEVIEW, label = "EndLiveView").ok
        } catch (e: Exception) {
            log("EndLiveView 异常: ${e.message}")
            false
        }
    }

    /**
     * 拉一帧。优先 0x9428，退回 0x9203。
     * @return (jpeg, info)；info 与桌面端 parse_liveview 字段一致。
     */
    fun getLiveViewFrame(): Pair<ByteArray, LiveViewInfo>? {
        for (op in intArrayOf(OC_NIKON_GET_LIVEVIEW_IMG_EX, OC_NIKON_GET_LIVEVIEW_IMG)) {
            val tx = try {
                transaction(op, label = opName(op))
            } catch (e: Exception) {
                log("${opName(op)} 异常: ${e.message}")
                continue
            }
            if (tx.ok && tx.data != null && tx.data!!.size > 64) {
                return parseLiveView(tx.data!!)
            }
            log("${opName(op)}: ${tx.responseName}")
        }
        return null
    }

    /** 点击对焦：ChangeAfArea(像素坐标) + AfDrive。 */
    fun focusAt(x: Int, y: Int): Boolean {
        val a = transaction(OC_NIKON_CHANGE_AF_AREA, intArrayOf(x, y), label = "ChangeAfArea")
        val b = transaction(OC_NIKON_AF_DRIVE, label = "AfDrive")
        return a.ok && b.ok
    }

    data class LiveViewInfo(
        var jpegLen: Int = 0,
        var wholeW: Int = 0,
        var wholeH: Int = 0,
        var focus: Int = 0,
        var boxes: Int = 0,
        var afW: Int = 0,
        var afH: Int = 0,
        var afCx: Int = 0,
        var afCy: Int = 0
    ) {
        fun hasAf() = afW > 0 && afH > 0
    }

    /**
     * 实时取景帧 = 大端显示信息头 + JPEG。
     * 头偏移：12=JPEG 长度(u32)、16/18=whole 宽高(u16)、42=对焦结果(1 未合焦/2 已合焦)、
     * 48 起为 AF 框 [w,h,cx,cy] u16。JPEG 从 FF D8 FF 开始。
     */
    fun parseLiveView(data: ByteArray): Pair<ByteArray, LiveViewInfo> {
        val info = LiveViewInfo()
        var idx = -1
        val limit = minOf(data.size - 3, 4096)
        for (i in 0..limit) {
            if ((data[i].toInt() and 0xFF) == 0xFF &&
                (data[i + 1].toInt() and 0xFF) == 0xD8 &&
                (data[i + 2].toInt() and 0xFF) == 0xFF) { idx = i; break }
        }
        if (idx < 0) return data to info
        val hdr = data.copyOfRange(0, idx)
        var jpeg = data.copyOfRange(idx, data.size)
        try {
            val hb = ByteBuffer.wrap(hdr).order(ByteOrder.BIG_ENDIAN)
            if (hdr.size >= 20) {
                hb.position(12)
                info.jpegLen = hb.int
                info.wholeW = hb.short.toInt() and 0xFFFF
                info.wholeH = hb.short.toInt() and 0xFFFF
            }
            if (hdr.size >= 46) {
                info.focus = hdr[42].toInt() and 0xFF
                info.boxes = hdr[44].toInt() and 0xFF
            }
            if (hdr.size >= 56) {
                hb.position(48)
                info.afW = hb.short.toInt() and 0xFFFF
                info.afH = hb.short.toInt() and 0xFFFF
                info.afCx = hb.short.toInt() and 0xFFFF
                info.afCy = hb.short.toInt() and 0xFFFF
            }
        } catch (_: Exception) {}
        val n = info.jpegLen
        if (n > 0 && n <= jpeg.size) jpeg = jpeg.copyOfRange(0, n)
        return jpeg to info
    }

    // ---- 解析 ----
    private fun parsePtpString(bb: ByteBuffer): String {
        if (!bb.hasRemaining()) return ""
        val n = bb.get().toInt() and 0xFF
        if (n == 0) return ""
        val bytes = ByteArray((n - 1) * 2)
        bb.get(bytes)
        // ★ 必须消费结尾 2 字节 null：V0 真机日志里厂商/型号/版本/SN 与文件名全空，
        //   根因就是这里漏跳 null，导致后续字段整体错位。
        if (bb.remaining() >= 2) bb.position(bb.position() + 2)
        return String(bytes, Charsets.UTF_16LE).trimEnd('\u0000')
    }

    private fun parseU16Array(bb: ByteBuffer): List<Int> {
        if (bb.remaining() < 4) return emptyList()
        val count = bb.int
        val list = mutableListOf<Int>()
        repeat(minOf(count, 100000)) { if (bb.remaining() >= 2) list.add(bb.short.toInt() and 0xFFFF) }
        return list
    }

    private fun parseDeviceInfo(data: ByteArray): DeviceInfo {
        val bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
        if (bb.remaining() < 10) return DeviceInfo()
        bb.short // StandardVersion
        val vendorExt = bb.int
        bb.short // VendorExtensionVersion
        parsePtpString(bb) // VendorExtensionDesc
        bb.short // FunctionalMode
        val ops = parseU16Array(bb)
        val evs = parseU16Array(bb)
        parseU16Array(bb) // DeviceProperties
        parseU16Array(bb) // CaptureFormats
        parseU16Array(bb) // ImageFormats
        val manufacturer = parsePtpString(bb)
        val model = parsePtpString(bb)
        val version = parsePtpString(bb)
        val serial = parsePtpString(bb)
        return DeviceInfo(manufacturer, model, version, serial, vendorExt.toLong(), ops, evs)
    }

    private fun parseObjectInfo(data: ByteArray): ObjectInfo {
        val bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
        if (bb.remaining() < 50) return ObjectInfo()
        bb.int // StorageID
        val format = bb.short.toInt() and 0xFFFF
        bb.short // ProtectionStatus
        val size = bb.int.toLong() and 0xFFFFFFFFL
        bb.short // ThumbFormat
        bb.int; bb.int; bb.int; bb.int // Thumb size + dims
        val width = bb.int.toLong() and 0xFFFFFFFFL
        val height = bb.int.toLong() and 0xFFFFFFFFL
        bb.int // ImageBitDepth
        bb.int // ParentObject
        bb.short // AssociationType
        bb.int // AssociationDesc
        bb.int // SequenceNumber
        val filename = parsePtpString(bb)
        val captureDate = parsePtpString(bb)
        return ObjectInfo(format, size, width, height, filename, captureDate)
    }

}
