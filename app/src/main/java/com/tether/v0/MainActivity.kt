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
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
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
 * MainActivity —— 手机/平板壳：WebView 承载共享 UI（assets/ui），通过 @JavascriptInterface
 * 把 PtpClient 暴露给前端 Bridge（window.TetherNative）。
 *
 * 前端约定：
 *   TetherNative.call(method, argsJson) → JSON 字符串（同步，运行在 JS 桥线程，非 UI 线程）
 *
 * 资源加载（★关键）：
 *   页面与图片统一走 WebViewAssetLoader 的同源地址
 *   https://appassets.androidplatform.net/assets/ui/index.html
 *   https://appassets.androidplatform.net/tether/object/<handle>
 *   https://appassets.androidplatform.net/tether/thumb/<handle>
 *   https://appassets.androidplatform.net/tether/liveview/frame
 *   旧版 tether:// 伪协议仍然兼容。这样做是因为 file:// 页面加载 tether:// 图片会让
 *   canvas 被判定为跨源污染，WebGL 无法上传纹理（修图引擎直接不可用）。
 *
 * 安全区：Android 15（targetSdk 35）强制 edge-to-edge，页面会顶到状态栏/刘海下。
 *   这里把 WindowInsets 换算成 CSS 变量注入（window.__setSafeArea），由样式层避让。
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private lateinit var usb: UsbManager
    private lateinit var assetLoader: WebViewAssetLoader

    @Volatile private var client: PtpClient? = null
    @Volatile private var device: UsbDevice? = null
    @Volatile private var storageId: Int = -1
    @Volatile private var modelName: String = ""
    @Volatile private var serialNo: String = ""

    @Volatile private var permGranted = false
    private var permLatch: CountDownLatch? = null

    /** 所有 PTP 事务必须串行：JS 桥线程、监视器线程、图片拦截线程共用同一个会话。 */
    private val camLock = Any()

    // ---- 监视器（实时取景）状态 ----
    @Volatile private var lvOn = false
    @Volatile private var lvFrame: ByteArray? = null
    @Volatile private var lvInfo: PtpClient.LiveViewInfo = PtpClient.LiveViewInfo()
    private var lvThread: Thread? = null
    private var lvSize = 2
    private var lvQuality = 2

    // ---- 安全区（px） ----
    private var safeTop = 0
    private var safeRight = 0
    private var safeBottom = 0
    private var safeLeft = 0

    // ---- 文件选择 ----
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private val FILE_REQ = 1001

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
                    stopLvLoop()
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

        // 全面屏：让内容延伸到状态栏下，安全区改由 CSS 变量避让（否则顶部会被通知栏压住）
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.setSystemBarsAppearance(
                0,
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            )
        } else {
            enableLegacyFullscreen()
        }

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

        assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/tether/", TetherPathHandler())
            .build()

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
                    val url = request.url
                    // 兼容旧版 tether://object/<handle>
                    if (url.scheme == "tether") {
                        val p = (url.host ?: "") + (url.path ?: "")
                        return serveTether(p)
                    }
                    return assetLoader.shouldInterceptRequest(url)
                }
                override fun onPageFinished(view: WebView, url: String) {
                    applySafeArea()
                }
            }
            // <input type="file"> 需要 WebChromeClient 才能弹出系统选择器
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView?,
                    callback: ValueCallback<Array<Uri>>?,
                    params: FileChooserParams?
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = callback
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "image/*"
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                    return try {
                        startActivityForResult(intent, FILE_REQ)
                        true
                    } catch (e: Exception) {
                        filePathCallback = null
                        log("文件选择器不可用: ${e.message}")
                        false
                    }
                }
            }
            addJavascriptInterface(Bridge(), "TetherNative")
        }
        setContentView(web)

        web.setOnApplyWindowInsetsListener { _, insets ->
            readSafeArea(insets)
            applySafeArea()
            insets
        }
        web.requestApplyInsets()

        web.loadUrl("https://appassets.androidplatform.net/assets/ui/index.html")

        // 相机插入时自动请求授权
        val attached = intent?.getParcelableExtra<UsbDevice>(UsbManager.EXTRA_DEVICE)
        if (attached != null) {
            log("由 USB 插入启动: ${attached.deviceName}")
            Thread { ensurePermission(attached, 20) }.start()
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != FILE_REQ) return
        val cb = filePathCallback
        filePathCallback = null
        if (cb == null) return
        val uris = mutableListOf<Uri>()
        if (resultCode == RESULT_OK && data != null) {
            data.data?.let { uris.add(it) }
            val clip = data.clipData
            if (clip != null) for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri)
        }
        cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    override fun onDestroy() {
        try { unregisterReceiver(usbReceiver) } catch (_: Exception) {}
        stopLvLoop()
        closeCamera()
        super.onDestroy()
    }

    /** 把系统安全区注入页面 CSS 变量（顶栏/提示条据此避让状态栏与刘海）。 */
    private fun applySafeArea() {
        runOnUiThread {
            web.evaluateJavascript(
                "window.__setSafeArea && window.__setSafeArea($safeTop,$safeRight,$safeBottom,$safeLeft)",
                null
            )
        }
    }

    private fun readSafeArea(insets: WindowInsets) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            safeTop = i.top; safeRight = i.right; safeBottom = i.bottom; safeLeft = i.left
        } else {
            readLegacySafeArea(insets)
        }
    }

    @Suppress("DEPRECATION")
    private fun readLegacySafeArea(insets: WindowInsets) {
        safeTop = insets.systemWindowInsetTop
        safeRight = insets.systemWindowInsetRight
        safeBottom = insets.systemWindowInsetBottom
        safeLeft = insets.systemWindowInsetLeft
    }

    @Suppress("DEPRECATION")
    private fun enableLegacyFullscreen() {
        window.decorView.systemUiVisibility =
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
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
            if (!PtpClient.hasPtpInterface(dev)) {
                return r.put("ok", false).put("error", "相机没有暴露 PTP 接口：请把相机菜单里的 USB 连接模式改为 MTP / PTP 后重插数据线")
            }
            if (!ensurePermission(dev, 30)) return r.put("ok", false).put("error", "未获得 USB 访问权限")

            val c = PtpClient(usb, dev, { m -> log(m) })
            c.open(dev)
            val (txInfo, info) = c.getDeviceInfo()
            if (!txInfo.ok) { c.close(); return r.put("ok", false).put("error", "GetDeviceInfo 失败: ${txInfo.error ?: txInfo.responseName}") }

            val s = c.openSession()
            if (!s.ok && s.response != 0x201E && s.response != 0x2003) {
                c.close(); return r.put("ok", false).put("error", "OpenSession 失败: ${s.responseName}")
            }

            // 遥控模式降级链：与桌面端一致（0x90C2(1) → (0)→(1) → 0x9435 → 重开会话再试）
            var mode = c.transaction(PtpClient.OC_NIKON_CHANGE_CAMERA_MODE, intArrayOf(1), label = "ChangeCameraMode(1)")
            if (!mode.ok) {
                c.transaction(PtpClient.OC_NIKON_CHANGE_CAMERA_MODE, intArrayOf(0), label = "ChangeCameraMode(0)")
                Thread.sleep(300)
                mode = c.transaction(PtpClient.OC_NIKON_CHANGE_CAMERA_MODE, intArrayOf(1), label = "ChangeCameraMode(1) 重试")
            }
            if (!mode.ok) {
                mode = c.transaction(PtpClient.OC_NIKON_CHANGE_APPLICATION_MODE, intArrayOf(1), label = "ChangeApplicationMode(1)")
            }
            if (!mode.ok) {
                c.closeSession()
                c.openSession()
                mode = c.transaction(PtpClient.OC_NIKON_CHANGE_CAMERA_MODE, intArrayOf(1), label = "ChangeCameraMode(1) 重开会话后")
            }
            if (!mode.ok) {
                c.close()
                return r.put("ok", false).put("error",
                    "切换遥控模式失败: ${mode.responseName}。相机可能正被其它应用占用，或处于录像/实时取景状态——请退出系统相册与其它联机软件后重新插拔数据线。")
            }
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
        // 取景开启时直接按快门会返回 GeneralError：先停取景，拍完自动恢复
        val wasLv = lvOn
        val wasSize = lvSize
        val wasQuality = lvQuality
        if (wasLv) {
            stopLvLoop()
            synchronized(camLock) { c.endLiveView() }
        }
        try {
            synchronized(camLock) {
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
            }
            return r.put("ok", false).put("error", "快门已触发但未检测到新照片（请确认曝光模式为 P/A/S/M、已合焦）")
        } catch (e: Exception) {
            return r.put("ok", false).put("error", "${e.javaClass.simpleName}: ${e.message}")
        } finally {
            if (wasLv) {
                try {
                    val err = synchronized(camLock) { c.startLiveView(wasSize, wasQuality) }
                    if (err == null) {
                        lvOn = true
                        startLvLoop()
                        log("拍后已恢复实时取景")
                    } else {
                        log("拍后恢复实时取景失败: $err")
                        postEvent("liveviewError", JSONObject().put("error", err))
                    }
                } catch (e: Exception) { log("拍后恢复实时取景异常: ${e.message}") }
            }
        }
    }

    // ---------------------------------------------------------------- 监视器（实时取景）
    private fun startLvLoop() {
        lvThread = Thread {
            var fails = 0
            while (lvOn) {
                val c = client
                if (c == null) { lvOn = false; break }
                val frame = try {
                    synchronized(camLock) { c.getLiveViewFrame() }
                } catch (e: Exception) {
                    log("取景帧异常: ${e.message}")
                    null
                }
                if (frame == null) {
                    fails++
                    if (fails >= 10) {
                        log("连续 10 次取不到取景帧，停止取景")
                        lvOn = false
                        postEvent("liveviewError", JSONObject().put("error", "连续取不到取景帧，请检查数据线与相机状态"))
                        break
                    }
                    Thread.sleep(80)
                    continue
                }
                fails = 0
                lvFrame = frame.first
                lvInfo = frame.second
                Thread.sleep(15)
            }
            log("取景线程结束")
        }.also { it.isDaemon = true; it.start() }
    }

    private fun stopLvLoop() {
        lvOn = false
        val t = lvThread
        lvThread = null
        if (t != null) {
            try { t.join(1500) } catch (_: Exception) {}
        }
        lvFrame = null
        lvInfo = PtpClient.LiveViewInfo()
    }

    private fun postEvent(name: String, payload: JSONObject) {
        runOnUiThread {
            web.evaluateJavascript(
                "window.__tetherEvent && window.__tetherEvent(${JSONObject.quote(name)},${JSONObject.quote(payload.toString())})",
                null
            )
        }
    }

    // ---------------------------------------------------------------- 图片 / 取景帧拦截
    private inner class TetherPathHandler : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? = serveTether(path)
    }

    private fun notFound(why: String): WebResourceResponse {
        log("资源 404: $why")
        return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, ByteArrayInputStream(ByteArray(0)))
    }

    /** path 形如 object/<handle>、thumb/<handle>、liveview/frame */
    private fun serveTether(path: String): WebResourceResponse {
        return try {
            when {
                path.startsWith("liveview/frame") -> {
                    val f = lvFrame
                    if (f == null) notFound("暂无取景帧")
                    else WebResourceResponse(
                        "image/jpeg", null, 200, "OK",
                        mapOf("Cache-Control" to "no-store, no-cache, must-revalidate"),
                        ByteArrayInputStream(f)
                    )
                }
                path.startsWith("object/") || path.startsWith("thumb/") -> {
                    val c = client ?: return notFound("尚未连接相机")
                    val handle = path.substringAfterLast('/').toIntOrNull() ?: return notFound("handle 非法")
                    val isThumb = path.startsWith("thumb/")
                    val bytes = synchronized(camLock) {
                        if (isThumb) (c.getThumb(handle) ?: c.getObject(handle) { _, _ -> }.data)
                        else c.getObject(handle) { _, _ -> }.data
                    }
                    if (bytes == null || bytes.isEmpty()) notFound("对象为空")
                    else WebResourceResponse("image/jpeg", null, 200, "OK", null, ByteArrayInputStream(bytes))
                }
                else -> notFound("未知路径 $path")
            }
        } catch (e: Exception) {
            log("serveTether 失败: ${e.message}")
            WebResourceResponse("text/plain", "utf-8", 500, "Error", null, ByteArrayInputStream(ByteArray(0)))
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
                        .put("liveview", lvOn)

                    "listDevices" -> {
                        val devs = PtpClient.findNikonDevices(usb)
                        val arr = JSONArray()
                        devs.forEach { d ->
                            arr.put(JSONObject()
                                .put("id", "%04x:%04x".format(d.vendorId, d.productId))
                                .put("name", (d.productName ?: "NIKON"))
                                .put("hasPtp", PtpClient.hasPtpInterface(d)))
                        }
                        out.put("ok", true).put("devices", arr)
                    }

                    "connect" -> {
                        val r = synchronized(camLock) { openCamera() }
                        out.put("ok", r.optBoolean("ok"))
                        if (!r.optBoolean("ok")) out.put("error", r.optString("error"))
                        else {
                            out.put("model", r.optString("model"))
                            out.put("serial", r.optString("serial"))
                        }
                    }

                    "disconnect" -> {
                        stopLvLoop()
                        synchronized(camLock) { client?.endLiveView() }
                        closeCamera()
                        out.put("ok", true)
                    }

                    "capture" -> {
                        val r = capture()
                        out.put("ok", r.optBoolean("ok"))
                        if (r.has("object")) out.put("object", r.getJSONObject("object"))
                        else out.put("error", r.optString("error"))
                    }

                    "objects" -> out.put("ok", true).put("objects", synchronized(camLock) { listObjects() })

                    "objectInfo" -> {
                        val c = client
                        if (c == null) out.put("ok", false).put("error", "尚未连接相机")
                        else {
                            val (tx, oi) = synchronized(camLock) { c.getObjectInfo(args.optInt("handle")) }
                            out.put("ok", tx.ok)
                            if (tx.ok) out.put("info", JSONObject()
                                .put("filename", oi.filename).put("size", oi.compressedSize)
                                .put("width", oi.width).put("height", oi.height)
                                .put("captureDate", oi.captureDate))
                            else out.put("error", tx.error ?: tx.responseName)
                        }
                    }

                    // ---------------- 监视器 ----------------
                    "liveViewStart" -> {
                        val c = client
                        if (c == null) {
                            out.put("ok", false).put("error", "尚未连接相机")
                        } else {
                            val size = args.optInt("size", 2)
                            val quality = args.optInt("quality", 2)
                            stopLvLoop()
                            val err = synchronized(camLock) { c.startLiveView(size, quality) }
                            if (err != null) {
                                out.put("ok", false).put("error", err)
                            } else {
                                lvSize = size
                                lvQuality = quality
                                lvOn = true
                                startLvLoop()
                                out.put("ok", true).put("size", size)
                            }
                        }
                    }

                    "liveViewStop" -> {
                        stopLvLoop()
                        synchronized(camLock) { client?.endLiveView() }
                        out.put("ok", true)
                    }

                    "liveViewAf" -> {
                        val c = client
                        if (c == null) {
                            out.put("ok", false).put("error", "尚未连接相机")
                        } else {
                            val info = lvInfo
                            var w = info.wholeW
                            var h = info.wholeH
                            if (w <= 0 || h <= 0) { w = 1024; h = 680 }
                            val x = (args.optDouble("x", 0.5).coerceIn(0.0, 1.0) * w).toInt()
                            val y = (args.optDouble("y", 0.5).coerceIn(0.0, 1.0) * h).toInt()
                            val ok = synchronized(camLock) { c.focusAt(x, y) }
                            out.put("ok", ok).put("x", x).put("y", y)
                            if (!ok) out.put("error", "对焦命令被相机拒绝")
                        }
                    }

                    "liveViewInfo" -> {
                        val info = lvInfo
                        // 显式声明为 Any，避免 put(String, Object) / put(String, boolean) 重载歧义
                        val focusVal: Any = if (info.focus == 0) JSONObject.NULL else (info.focus == 2)
                        out.put("ok", true)
                            .put("focus", focusVal)
                            .put("whole", JSONObject().put("w", info.wholeW).put("h", info.wholeH))
                            .put("liveview", lvOn)
                        if (info.hasAf()) {
                            out.put("af", JSONObject()
                                .put("w", info.afW).put("h", info.afH)
                                .put("cx", info.afCx).put("cy", info.afCy))
                        } else {
                            val nullAf: Any = JSONObject.NULL
                            out.put("af", nullAf)
                        }
                    }

                    // ---------------- 诊断 ----------------
                    "diag" -> {
                        val all = usb.deviceList.values.toList()
                        val cams = JSONArray()
                        val others = JSONArray()
                        val advice = JSONArray()
                        var maxPower = -1
                        all.forEach { d ->
                            val hasPtp = PtpClient.hasPtpInterface(d)
                            val item = JSONObject()
                                .put("name", d.productName ?: d.manufacturerName ?: "未知设备")
                                .put("vid", "%04X".format(d.vendorId))
                                .put("pid", "%04X".format(d.productId))
                                .put("hasPtp", hasPtp)
                            if (d.vendorId == 0x04B0) {
                                item.put("driver", "Android USB Host")
                                item.put("error", if (usb.hasPermission(d)) "" else "尚未授予 USB 访问权限")
                                val mp = PtpClient.declaredMaxPower(d)
                                if (mp > 0) { item.put("maxPowerMa", mp); maxPower = maxOf(maxPower, mp) }
                                cams.put(item)
                            } else if (hasPtp) {
                                others.put(item)
                            }
                        }
                        if (cams.length() == 0) {
                            advice.put("没有发现尼康设备：确认相机已开机、OTG 线已插紧、换一个 OTG 转接头或换一根线")
                            advice.put("相机菜单里的 USB 连接模式要设为 MTP / PTP，不要选大容量存储器")
                        } else {
                            for (i in 0 until cams.length()) {
                                val c = cams.getJSONObject(i)
                                if (!c.optBoolean("hasPtp")) {
                                    advice.put("「${c.optString("name")}」没有暴露 PTP 接口：把相机 USB 模式改成 MTP / PTP 后重插数据线")
                                }
                                if (c.optString("error").isNotEmpty()) {
                                    advice.put("还没有授予 USB 访问权限：点「连接」后在系统弹窗里选择「允许」")
                                }
                            }
                            if (maxPower >= 500) {
                                advice.put("相机声明需要 ${maxPower}mA 供电，手机 OTG 供电不足时会沉默或反复掉线 → 建议改用带独立供电的 USB Hub")
                            }
                        }
                        advice.put("仍然连不上：退出系统相册与其它联机软件，相机退出录像/实时取景后重新插拔数据线")
                        out.put("ok", true)
                            .put("env", "Android")
                            .put("backend", "UsbManager（USB Host）")
                            .put("total", all.size)
                            .put("cameras", cams)
                            .put("ptpDevices", others)
                            .put("advice", advice)
                    }

                    "saveImage" -> {
                        // Android 9 及以下写相册需要运行时权限
                        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
                            checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) !=
                            android.content.pm.PackageManager.PERMISSION_GRANTED) {
                            runOnUiThread {
                                requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 2001)
                            }
                            out.put("ok", false).put("error", "需要存储权限才能写入相册，请授权后重试")
                        } else {
                            val name = args.optString("name", "photo_edited.jpg")
                            val data = Base64.decode(args.optString("data", ""), Base64.DEFAULT)
                            val path = saveToGallery(name, data)
                            out.put("ok", true).put("path", path)
                        }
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
                    put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/M_abyss")
                }
            }
            val uri: Uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: return "插入相册失败"
            contentResolver.openOutputStream(uri)?.use { it.write(data) }
            "相册 Pictures/M_abyss/$name"
        } catch (e: Exception) {
            val f = File(getExternalFilesDir(null), name)
            FileOutputStream(f).use { it.write(data) }
            f.absolutePath
        }
    }
}
