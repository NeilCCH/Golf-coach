import AVFoundation
import SwiftUI
import UIKit
import Vision

/// 後鏡頭高速錄影。會自動選擇裝置支援的最高影格率（常見 120 或 240 fps），
/// 讓慢動作回放和節奏計算更準。不錄聲音，因此不需要麥克風權限。
final class CameraController: NSObject, ObservableObject {
    let session = AVCaptureSession()

    @Published private(set) var isRecording = false
    @Published private(set) var isAuthorized = false
    @Published private(set) var permissionDenied = false
    @Published private(set) var frameRate: Double = 0
    @Published private(set) var elapsed: TimeInterval = 0
    @Published var errorMessage: String?
    /// AI 取景判斷的最新結果（錄影中不更新）
    @Published private(set) var framing: FramingResult?
    /// 這台裝置能不能同時做即時姿勢偵測
    @Published private(set) var liveFramingAvailable = false

    /// 取景判斷需要知道畫面大小與打者設定，由畫面更新
    var framingContext = FramingContext()

    struct FramingContext {
        var screen: CGSize = .zero
        var angle: CameraAngle = .downTheLine
        var leftHanded = false
    }

    /// 錄影完成時回傳暫存檔位置與實際影格率
    var onFinished: ((URL, Double) -> Void)?

    static let maxRecordingSeconds: Double = 15

    private let movieOutput = AVCaptureMovieFileOutput()
    private let videoDataOutput = AVCaptureVideoDataOutput()
    private let analysisQueue = DispatchQueue(label: "golfcoach.camera.framing")
    /// 即時取景判斷的間隔；太密會拖慢預覽
    private let framingInterval: TimeInterval = 0.3
    private var lastFramingAt = Date.distantPast
    private var isAnalyzing = false
    private let poseRequest = VNDetectHumanBodyPoseRequest()
    private let sessionQueue = DispatchQueue(label: "golfcoach.camera.session")
    private var isConfigured = false
    private var timer: Timer?
    private var startedAt: Date?

    func start() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            isAuthorized = true
            configureAndRun()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    self?.isAuthorized = granted
                    self?.permissionDenied = !granted
                    if granted { self?.configureAndRun() }
                }
            }
        default:
            permissionDenied = true
        }
    }

    func stop() {
        sessionQueue.async { [session] in
            if session.isRunning { session.stopRunning() }
        }
    }

    func toggleRecording() {
        isRecording ? stopRecording() : startRecording()
    }

    private func configureAndRun() {
        sessionQueue.async { [weak self] in
            guard let self else { return }
            if !self.isConfigured { self.configure() }
            if self.isConfigured, !self.session.isRunning { self.session.startRunning() }
        }
    }

    private func configure() {
        session.beginConfiguration()
        session.sessionPreset = .inputPriority
        defer { session.commitConfiguration() }

        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            publishError("找不到可用的後鏡頭。")
            return
        }
        session.addInput(input)

        guard session.canAddOutput(movieOutput) else {
            publishError("無法建立錄影輸出。")
            return
        }
        session.addOutput(movieOutput)
        movieOutput.maxRecordedDuration = CMTime(seconds: Self.maxRecordingSeconds, preferredTimescale: 600)

        // 即時取景：另外接一路畫面給 Vision 判斷站位；不支援時只顯示人形框
        if session.canAddOutput(videoDataOutput) {
            videoDataOutput.alwaysDiscardsLateVideoFrames = true
            videoDataOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
            videoDataOutput.setSampleBufferDelegate(self, queue: analysisQueue)
            session.addOutput(videoDataOutput)
            if let connection = videoDataOutput.connection(with: .video), connection.isVideoRotationAngleSupported(90) {
                connection.videoRotationAngle = 90 // 直式畫面，座標才對得上預覽
            }
            DispatchQueue.main.async { self.liveFramingAvailable = true }
        }

        let fps = selectHighFrameRate(device)
        isConfigured = true
        DispatchQueue.main.async { self.frameRate = fps }
    }

    /// 選最高影格率；同影格率時取解析度較高、但不超過 1080p 的格式。
    private func selectHighFrameRate(_ device: AVCaptureDevice) -> Double {
        var best: (format: AVCaptureDevice.Format, fps: Double, width: Int32)?
        for format in device.formats {
            let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
            guard dims.width >= 1280, dims.width <= 1920 else { continue }
            let fps = format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 0
            if let current = best {
                if fps > current.fps || (fps == current.fps && dims.width > current.width) {
                    best = (format, fps, dims.width)
                }
            } else {
                best = (format, fps, dims.width)
            }
        }
        guard let best, (try? device.lockForConfiguration()) != nil else { return 30 }
        device.activeFormat = best.format
        let duration = CMTime(value: 1, timescale: CMTimeScale(best.fps.rounded()))
        device.activeVideoMinFrameDuration = duration
        device.activeVideoMaxFrameDuration = duration
        device.unlockForConfiguration()
        return best.fps.rounded()
    }

    private func startRecording() {
        guard isConfigured else { return }
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("mov")
        sessionQueue.async { [weak self] in
            guard let self else { return }
            if let connection = self.movieOutput.connection(with: .video),
               connection.isVideoRotationAngleSupported(90) {
                connection.videoRotationAngle = 90 // 直式畫面
            }
            self.movieOutput.startRecording(to: url, recordingDelegate: self)
        }
        isRecording = true
        startedAt = Date()
        elapsed = 0
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            guard let self, let startedAt = self.startedAt else { return }
            self.elapsed = Date().timeIntervalSince(startedAt)
        }
    }

    private func stopRecording() {
        sessionQueue.async { [movieOutput] in
            if movieOutput.isRecording { movieOutput.stopRecording() }
        }
    }

    private func publishError(_ message: String) {
        DispatchQueue.main.async { self.errorMessage = message }
    }
}

extension CameraController: AVCaptureFileOutputRecordingDelegate {
    func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo outputFileURL: URL,
                    from connections: [AVCaptureConnection], error: Error?) {
        // 達到最長秒數時也會回報 error，但檔案仍然完整
        let finishedOK = (error as NSError?)?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool
        let success = error == nil || finishedOK == true
        DispatchQueue.main.async {
            self.timer?.invalidate()
            self.timer = nil
            self.isRecording = false
            if success {
                self.onFinished?(outputFileURL, self.frameRate)
            } else {
                self.errorMessage = "錄影失敗：\(error?.localizedDescription ?? "未知錯誤")"
            }
        }
    }
}

extension CameraController: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        // 在 analysisQueue 上執行
        let now = Date()
        guard !movieOutput.isRecording, !isAnalyzing, now.timeIntervalSince(lastFramingAt) >= framingInterval,
              let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        lastFramingAt = now
        isAnalyzing = true
        defer { isAnalyzing = false }

        let video = CGSize(width: CVPixelBufferGetWidth(pixelBuffer), height: CVPixelBufferGetHeight(pixelBuffer))
        let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up)
        try? handler.perform([poseRequest])
        let observation = poseRequest.results?.first
        let points = try? observation?.recognizedPoints(.all)

        DispatchQueue.main.async {
            let context = self.framingContext
            guard context.screen.width > 0, !self.isRecording else { return }
            func point(_ name: VNHumanBodyPoseObservation.JointName) -> ScreenPoint? {
                guard let p = points?[name] else { return nil }
                // Vision 原點在左下；換成原點左上後再對應到填滿顯示的預覽畫面
                let screen = FramingEvaluator.videoToScreen(
                    CGPoint(x: p.location.x, y: 1 - p.location.y), video: video, screen: context.screen)
                return ScreenPoint(x: screen.x, y: screen.y, confidence: Double(p.confidence))
            }
            let input = FramingInput(
                nose: point(.nose),
                leftHip: point(.leftHip), rightHip: point(.rightHip),
                leftAnkle: point(.leftAnkle), rightAnkle: point(.rightAnkle))
            let target = FrameGuide.expectedHipX(angle: context.angle, leftHanded: context.leftHanded, screen: context.screen)
            self.framing = FramingEvaluator.evaluate(input, targetX: target)
        }
    }
}

/// 相機預覽畫面
struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession

    final class PreviewView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> PreviewView {
        let view = PreviewView()
        view.previewLayer.session = session
        view.previewLayer.videoGravity = .resizeAspectFill
        return view
    }

    func updateUIView(_ uiView: PreviewView, context: Context) {}
}
