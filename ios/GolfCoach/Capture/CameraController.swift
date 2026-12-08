import AVFoundation
import SwiftUI
import UIKit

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

    /// 錄影完成時回傳暫存檔位置與實際影格率
    var onFinished: ((URL, Double) -> Void)?

    static let maxRecordingSeconds: Double = 15

    private let movieOutput = AVCaptureMovieFileOutput()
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
