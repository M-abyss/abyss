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
        const val OC_INITIATE_CAPTURE = 0x100E

        const val OC_NIKON_CHANGE_CAMERA_MODE = 0x90C2
        const val OC_NIKON_DEVICE_READY = 0x90C8
        const val OC_NIKON_GET_VENDOR_STORAGE_IDS = 0x9209
        const val OC_NIKON_INITIATE_CAPTURE_REC_IN_MEDIA = 0x9207
        const val OC_NIKON_CHANGE_APPLICATION_MODE = 0x9435

        const val RESP_OK = 0x2001
        const val EVENT_OBJECT_ADDED = 0x4002

        fun opName(op: Int) = when (op) {
            OC_GET_DEVICE_INFO -> "GetDeviceInfo"
            OC_OPEN_SESSION -> "OpenSession"
            OC_CLOSE_SESSION -> "CloseSession"
            OC_GET_OBJECT_HANDLES -> "GetObjectHandles"
            OC_GET_OBJECT_INFO -> "GetObjectInfo"
            OC_GET_OBJECT -> "GetObject"
            OC_INITIATE_CAPTURE -> "InitiateCapture"
            OC_NIKON_CHANGE_APPLICATION_MODE -> "Nikon.ChangeApplicationMode"
            OC_NIKON_CHANGE_CAMERA_MODE -> "Nikon.ChangeCameraMode"
            OC_NIKON_DEVICE_READY -> "Nikon.DeviceReady"
            OC_NIKON_GET_VENDOR_STORAGE_IDS -> "Nikon.GetVendorStorageIDs"
            OC_NIKON_INITIATE_CAPTURE_REC_IN_MEDIA -> "Nikon.InitiateCaptureRecInMedia"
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
        var filename: String = ""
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
    fun open() {
        // 关键修复：遍历【所有配置】找含 Still Image Capture (class 6) 接口的配置。
        // 旧实现用 device.getInterface()（扁平化所有配置的接口），可能选到未激活配置里的接口，
        // 导致 bulkTransfer OUT 超时返回 -1。桌面版 ptp_core.py 显式 set_configuration，这里对齐。
        var targetConfig: UsbConfiguration? = null
        var iface: UsbInterface? = null
        for (ci in 0 until device.configurationCount) {
            val cfg = device.getConfiguration(ci)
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
            for (ci in 0 until device.configurationCount) {
                val cfg = device.getConfiguration(ci)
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

        val conn = manager.openDevice(device)
            ?: throw PtpException("openDevice 失败：请检查 USB 权限是否已授予")
        connection = conn

        // 对齐桌面端 set_configuration：确保激活的是含 PTP 接口的配置（根因修复）。
        // 注意：setConfiguration 会重置已声明接口，所以必须在 claimInterface 之前调用。
        if (targetConfig != null) {
            val ok = conn.setConfiguration(targetConfig)
            log("setConfiguration(id=${targetConfig!!.id})=$ok")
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
        log("接口 ${iface.id} class=0x%02X, bulk IN=0x%02X OUT=0x%02X".format(
            iface.interfaceClass, epIn!!.address, epOut!!.address))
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
    }

    // ---- 容器收发 ----
    private fun nextTid(): Int {
        tid = (tid + 1) and 0x7FFFFFFF
        if (tid == 0) tid = 1
        return tid
    }

    /**
     * 清除端点 STALL。★关键：Android 的 bulkTransfer 遇到 STALL 只会返回 -1，
     * 不会像 libusb 那样自动恢复；必须显式 clearHalt，否则后续所有传输都死锁。
     * 桌面版能成功正是依赖 libusb 的自动恢复，这是两端行为差异的根因。
     */
    private fun clearStall(conn: UsbDeviceConnection, ep: UsbEndpoint?, tag: String) {
        if (ep == null) return
        try {
            // clearHalt() 是 Android 隐藏 API，编译不可用；改用标准 USB 控制传输：
            // SET_FEATURE(ENDPOINT_HALT) —— bmRequestType=0x02 (OUT|Standard|Endpoint),
            // bRequest=0x03, wValue=0x00 (ENDPOINT_HALT), wIndex=端点地址, wLength=0
            // bmRequestType=0x02 (OUT | Standard | Endpoint), bRequest=0x03 (SET_FEATURE),
            // wValue=0x00 (ENDPOINT_HALT), wIndex=端点地址, wLength=0 (空 buffer)
            val ret = conn.controlTransfer(0x02, 0x03, 0x00, ep.address, ByteArray(0), 0, 3000)
            log("  ⟳ clearHalt($tag, 0x%02X) controlTransfer=%d".format(ep.address, ret))
        } catch (e: Exception) {
            log("  ⟳ clearHalt($tag) 异常: ${e.message}")
        }
    }

    private fun writeRaw(data: ByteArray, what: String) {
        val conn = connection ?: throw PtpException("连接已关闭")
        val out = epOut ?: throw PtpException("缺少 bulk OUT 端点")
        var lastN = 0
        for (attempt in 1..3) {
            var off = 0
            var ok = true
            while (off < data.size) {
                val want = minOf(data.size - off, 16384)
                val n = conn.bulkTransfer(out, data, off, want, timeoutMs)
                if (n <= 0) {
                    lastN = n
                    log("  bulk OUT 第${attempt}次失败($n) @ $what")
                    // 失败即清两端 STALL 再重试（对端可能在 IN 上 stall，也要一起清）
                    clearStall(conn, out, "OUT")
                    clearStall(conn, epIn, "IN")
                    ok = false
                    break
                }
                off += n
            }
            if (ok) return
        }
        throw PtpException("bulkTransfer OUT 失败($lastN) @ $what（已 clearHalt 重试3次）")
    }

    private fun readExact(size: Int, what: String): ByteArray {
        val conn = connection ?: throw PtpException("连接已关闭")
        val inEp = epIn ?: throw PtpException("缺少 bulk IN 端点")
        val out = ByteArray(size)
        var off = 0
        var lastN = 0
        for (attempt in 1..3) {
            var ok = true
            while (off < size) {
                val want = minOf(size - off, 16384)
                val n = conn.bulkTransfer(inEp, out, off, want, timeoutMs)
                if (n <= 0) {
                    lastN = n
                    log("  bulk IN 第${attempt}次失败($n) @ $what")
                    clearStall(conn, inEp, "IN")
                    clearStall(conn, epOut, "OUT")
                    ok = false
                    break
                }
                off += n
            }
            if (ok) return out
        }
        throw PtpException("bulkTransfer IN 失败($lastN) @ $what（已 clearHalt 重试3次）")
    }

    /** 非阻塞读走中断端点的相机事件（对齐桌面版 _poll_interrupt_events）。
     *  尼康相机把 ObjectAdded/CaptureComplete 等事件放这里，长期不读会导致 bulk 端点 STALL。*/
    private fun pollInterruptEvents() {
        val conn = connection ?: return
        val ep = epInterrupt ?: return
        try {
            for (i in 0 until 16) {
                val buf = ByteArray(64)
                val n = conn.bulkTransfer(ep, buf, buf.size, 50)
                if (n < 12) break
                val bb = ByteBuffer.wrap(buf, 0, n).order(ByteOrder.LITTLE_ENDIAN)
                val len = bb.int
                val type = bb.short.toInt() and 0xFFFF
                val code = bb.short.toInt() and 0xFFFF
                if (len < 12 || len > 4096 || type != TYPE_EVENT) break
                events.add(code to ByteArray(0))
                log("  ← 中断事件 0x%04X".format(code))
            }
        } catch (_: Exception) {}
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
        try {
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
            // 对齐桌面版：事务后读走中断端点的相机事件，避免事件堆积触发 bulk STALL
            pollInterruptEvents()
            return Transaction(opcode, label, response, respName(response!!), ok, data, null).also {
                log("← $label: ${respName(response)}")
            }
        } catch (e: Exception) {
            log("✗ $label 失败: ${e.message}")
            return result.copy(responseName = "ERROR", error = e.message ?: "未知错误")
        }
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
                val want = minOf(total - off, 16384)
                val n = conn.bulkTransfer(epIn, buf, off, want, timeoutMs)
                if (n <= 0) throw PtpException("GetObject 下载中断")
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

    // ---- 解析 ----
    private fun parsePtpString(bb: ByteBuffer): String {
        if (!bb.hasRemaining()) return ""
        val n = bb.get().toInt() and 0xFF
        if (n == 0) return ""
        val bytes = ByteArray((n - 1) * 2)
        bb.get(bytes)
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
        return ObjectInfo(format, size, width, height, filename)
    }

}
