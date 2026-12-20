package com.tether.v0

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * MainActivity —— 手机壳：WebView 承载共享 UI（assets/ui），通过 @JavascriptInterface
 * 把已验证的 PtpClient 暴露给前端 Bridge（window.TetherNative）。
 *
 * 前端约定：
 *   TetherNative.call(method, argsJson) → JSON 字符串（同步，运行在 JS 桥线程，非 UI 线程）
 *   图片走 tether://object/<handle> 与 tether://thumb/<handle>，由 shouldInterceptRequest 返回字节流
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private lateinit var usb: UsbManager

    @Volatile private var client: PtpClient? = null
    @Volatile private var device: UsbDevice? = null
    @Volatile private var storageId: Int = -1
    @Volatile private var modelName: String = ""
    @Volatile private var serialNo: String = ""

    @Volatile private var permGranted = false
    private var permLatch: CountDownLatch? = null

    private val logBuf = StringBuilder()
    private fun log(m: String) {
        val line = "[${SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())}] $m"
        synchronized(logBuf) {
            logBuf.append(line).append('\n')
            if (logBuf.length > 200000) logBuf.delete(0, 100000)
        }
        runOnUiThread { web.evaluateJavascript("window.__tetherLog && window.__tetherLog(${JSONObject.quote(line)})", null) }
    }

    private val ACTION_USB_PERMISSION = "com.tether.v0.USB_PERMISSION"

    private val usbReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                ACTION_USB_PERMISSION -> {
                    val dev = intent.getParcelableExtra<UsbDevice>(UsbManager.EXTRA_DEVICE)
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    log("USB 授权结果: granted=$granted dev=${dev?.deviceName}")
                    if (granted && dev != null) { device = dev; permGranted = true }
                    permLatch?.countDown()
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    log("相机已拔出")
                    closeCamera()
                    runOnUiThread { web.evaluateJavascript("window.__tetherEvent && window.__tetherEvent('detached','{}')", null) }
                }
            }
        }
    }

    // ---------------------------------------------------------------- 生命周期
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = Color.parseColor("#09090b")

        usb = getSystemService(Context.USB_SERVICE) as UsbManager
        val filter = IntentFilter().apply {
            addAction(ACTION_USB_PERMISSION)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(usbReceiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            registerReceiver(usbReceiver, filter)
        }

        web = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(Color.parseColor("#09090b"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = true
                allowContentAccess = true
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_NO_CACHE
                textZoom = 100
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    val url = request.url.toString()
                    return intercept(url)
                }
            }
            addJavascriptInterface(Bridge(), "TetherNative")
        }
        setContentView(web)

        web.loadUrl("file:///android_asset/ui/index.html")

        // 相机插入时自动请求授权
        val attached = intent?.getParcelableExtra<UsbDevice>(UsbManager.EXTRA_DEVICE)
        if (attached != null) {
            log("由 USB 插入启动: ${attached.deviceName}")
            Thread { ensurePermission(attached, 20) }.start()
        }
    }

    override fun onDestroy() {
        try { unregisterReceiver(usbReceiver) } catch (_: Exception) {}
        closeCamera()
        super.onDestroy()
    }

    // ---------------------------------------------------------------- USB 授权
    private fun ensurePermission(dev: UsbDevice, waitSec: Int): Boolean {
        if (usb.hasPermission(dev)) { device = dev; permGranted = true; return true }
        val latch = CountDownLatch(1)
        permLatch = latch
        val intent = Intent(ACTION_USB_PERMISSION).setPackage(packageName)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pi = PendingIntent.getBroadcast(this, 0, intent, flags)
        runOnUiThread {
            try { usb.requestPermission(dev, pi) } catch (e: Exception) { log("requestPermission 异常: ${e.message}"); latch.countDown() }
        }
        latch.await(waitSec.toLong(), TimeUnit.SECONDS)
        permLatch = null
        return permGranted && usb.hasPermission(dev)
    }

    // ---------------------------------------------------------------- 相机连接
    @Synchronized
    private fun openCamera(): JSONObject {
        val r = JSONObject()
        try {
            val devs = PtpClient.findNikonDevices(usb)
            if (devs.isEmpty()) return r.put("ok", false).put("error", "未检测到尼康相机（请确认已开机、OTG 已插好、USB 模式为 MTP/PTP）")
            val dev = devs.first()
            if (!ensurePermission(dev, 30)) return r.put("ok", false).put("error", "未获得 USB 访问权限")

            val c = PtpClient(usb, dev, { m -> log(m) })
            c.open(dev)
            val (txInfo, info) = c.getDeviceInfo()
            if (!txInfo.ok) { c.close(); return r.put("ok", false).put("error", "GetDeviceInfo 失败: ${txInfo.error ?: txInfo.responseName}") }

            val s = c.openSession()
            if (!s.ok && s.response != 0x201E && s.response != 0x2003) {
                c.close(); return r.put("ok", false).put("error", "OpenSession 失败: ${s.responseName}")
            }
            val mode = c.transaction(PtpClient.OC_NIKON_CHANGE_CAMERA_MODE, intArrayOf(1), label = "ChangeCameraMode")
            if (!mode.ok) { c.close(); return r.put("ok", false).put("error", "切换遥控模式失败: ${mode.responseName}") }
            val ready = c.transaction(PtpClient.OC_NIKON_DEVICE_READY, label = "DeviceReady")
            if (!ready.ok) { c.close(); return r.put("ok", false).put("error", "相机未就绪: ${ready.responseName}") }

            client = c
            device = dev
            storageId = c.getStorageId()
            modelName = info.model.ifBlank { dev.productName ?: "NIKON" }
            serialNo = info.serialNumber
            log("已连接 $modelName  卡ID=0x%08X".format(storageId))
            return r.put("ok", true).put("model", modelName).put("serial", serialNo).put("storageId", storageId)
        } catch (e: Exception) {
            log("连接异常: ${e.javaClass.simpleName}: ${e.message}")
            return r.put("ok", false).put("error", "${e.javaClass.simpleName}: ${e.message}")
        }
    }

    @Synchronized
    private fun closeCamera() {
        val c = client
        client = null
        storageId = -1
        if (c != null) {
            try { c.closeSession() } catch (_: Exception) {}
            try { c.close() } catch (_: Exception) {}
        }
    }

    private fun listObjects(): JSONArray {
        val arr = JSONArray()
        val c = client ?: return arr
        try {
            val (tx, handles) = c.getObjectHandles(storageId)
            if (!tx.ok) return arr
            for (h in handles.reversed().take(200)) {
                try {
                    val (ti, oi) = c.getObjectInfo(h)
                    if (!ti.ok) continue
                    arr.put(JSONObject()
                        .put("handle", h)
                        .put("filename", oi.filename.ifBlank { "DSC_$h.JPG" })
                        .put("size", oi.compressedSize)
                        .put("width", oi.width)
                        .put("height", oi.height)
                        .put("captureDate", oi.captureDate))
                } catch (_: Exception) {}
            }
        } catch (e: Exception) { log("listObjects 异常: ${e.message}") }
        return arr
    }

    private fun capture(): JSONObject {
        val r = JSONObject()
        val c = client ?: return r.put("ok", false).put("error", "尚未连接相机")
        try {
            val (_, before) = c.getObjectHandles(storageId)
            val beforeSet = before.toSet()
            var ok = false
            for (attempt in 1..3) {
                val tx = c.transaction(PtpClient.OC_INITIATE_CAPTURE, label = "InitiateCapture")
                if (tx.ok) { ok = true; break }
                if (tx.response == 0x200F || tx.response == 0x2019) { Thread.sleep(600); continue }
                return r.put("ok", false).put("error", "快门失败: ${tx.responseName}")
            }
            if (!ok) return r.put("ok", false).put("error", "快门失败")

            val t0 = System.currentTimeMillis()
            while (System.currentTimeMillis() - t0 < 12000) {
                Thread.sleep(700)
                val (_, now) = c.getObjectHandles(storageId)
                val newOnes = now.filter { it !in beforeSet }
                if (newOnes.isNotEmpty()) {
                    val h = newOnes.first()
                    val (ti, oi) = c.getObjectInfo(h)
                    val obj = JSONObject().put("handle", h)
                        .put("filename", if (ti.ok && oi.filename.isNotBlank()) oi.filename else "DSC_$h.JPG")
                        .put("size", oi.compressedSize).put("width", oi.width).put("height", oi.height)
                        .put("captureDate", oi.captureDate)
                    return r.put("ok", true).put("object", obj)
                }
            }
            return r.put("ok", false).put("error", "快门已触发但未检测到新照片（请确认曝光模式为 P/A/S/M、已合焦、未开启实时取景）")
        } catch (e: Exception) {
            return r.put("ok", false).put("error", "${e.javaClass.simpleName}: ${e.message}")
        }
    }

    // ---------------------------------------------------------------- 图片拦截
    private fun intercept(url: String): WebResourceResponse? {
        if (!url.startsWith("tether://")) return null
        val c = client ?: return WebResourceResponse("text/plain", "utf-8", 404, "no camera", null, ByteArrayInputStream(ByteArray(0)))
        return try {
            val isThumb = url.startsWith("tether://thumb/")
            val handle = url.substringAfterLast('/').toInt()
            val bytes = if (isThumb) {
                c.getThumb(handle) ?: c.getObject(handle) { _, _ -> }.data
            } else {
                c.getObject(handle) { _, _ -> }.data
            }
            if (bytes == null) {
                WebResourceResponse("text/plain", "utf-8", 404, "empty", null, ByteArrayInputStream(ByteArray(0)))
            } else {
                WebResourceResponse("image/jpeg", null, 200, "OK", null, ByteArrayInputStream(bytes))
            }
        } catch (e: Exception) {
            log("intercept 失败: ${e.message}")
            WebResourceResponse("text/plain", "utf-8", 500, "error", null, ByteArrayInputStream(ByteArray(0)))
        }
    }

    // ---------------------------------------------------------------- JS 桥
    inner class Bridge {

        @JavascriptInterface
        fun call(method: String, argsJson: String): String {
            val args = try { JSONObject(argsJson.ifBlank { "{}" }) } catch (_: Exception) { JSONObject() }
            val out = JSONObject()
            try {
                when (method) {
                    "status" -> out.put("ok", true)
                        .put("connected", client != null)
                        .put("model", modelName).put("serial", serialNo).put("storageId", storageId)

                    "listDevices" -> {
                        val devs = PtpClient.findNikonDevices(usb)
                        val arr = JSONArray()
                        devs.forEach { d ->
                            arr.put(JSONObject()
                                .put("id", "%04x:%04x".format(d.vendorId, d.productId))
                                .put("name", (d.productName ?: "NIKON")))
                        }
                        out.put("ok", true).put("devices", arr)
                    }

                    "connect" -> {
                        val r = openCamera()
                        out.put("ok", r.optBoolean("ok"))
                        if (!r.optBoolean("ok")) out.put("error", r.optString("error"))
                        else {
                            out.put("model", r.optString("model"))
                            out.put("serial", r.optString("serial"))
                        }
                    }

                    "disconnect" -> { closeCamera(); out.put("ok", true) }

                    "capture" -> {
                        val r = capture()
                        out.put("ok", r.optBoolean("ok"))
                        if (r.has("object")) out.put("object", r.getJSONObject("object"))
                        else out.put("error", r.optString("error"))
                    }

                    "objects" -> out.put("ok", true).put("objects", listObjects())

                    "objectInfo" -> {
                        val c = client
                        if (c == null) out.put("ok", false).put("error", "尚未连接相机")
                        else {
                            val (tx, oi) = c.getObjectInfo(args.optInt("handle"))
                            out.put("ok", tx.ok)
                            if (tx.ok) out.put("info", JSONObject()
                                .put("filename", oi.filename).put("size", oi.compressedSize)
                                .put("width", oi.width).put("height", oi.height)
                                .put("captureDate", oi.captureDate))
                            else out.put("error", tx.error ?: tx.responseName)
                        }
                    }

                    "liveView" -> out.put("ok", false)
                        .put("error", "实时取景未在 V0 验证，M1 按「遥控快门 + 拍后导入」设计")

                    "saveImage" -> {
                        val name = args.optString("name", "photo_edited.jpg")
                        val data = Base64.decode(args.optString("data", ""), Base64.DEFAULT)
                        val path = saveToGallery(name, data)
                        out.put("ok", true).put("path", path)
                    }

                    "log" -> { log("[JS] " + args.optString("msg")); out.put("ok", true) }

                    "exportLog" -> {
                        val f = File(getExternalFilesDir(null), "tether_log_${System.currentTimeMillis()}.txt")
                        synchronized(logBuf) { FileOutputStream(f).use { it.write(logBuf.toString().toByteArray()) } }
                        out.put("ok", true).put("path", f.absolutePath)
                    }

                    else -> out.put("ok", false).put("error", "未知方法 $method")
                }
            } catch (e: Exception) {
                out.put("ok", false).put("error", "${e.javaClass.simpleName}: ${e.message}")
            }
            return out.toString()
        }
    }

    private fun saveToGallery(name: String, data: ByteArray): String {
        return try {
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, name)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/MisterPRO")
                }
            }
            val uri: Uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: return "插入相册失败"
            contentResolver.openOutputStream(uri)?.use { it.write(data) }
            "相册 Pictures/MisterPRO/$name"
        } catch (e: Exception) {
            val f = File(getExternalFilesDir(null), name)
            FileOutputStream(f).use { it.write(data) }
            f.absolutePath
        }
    }
}
