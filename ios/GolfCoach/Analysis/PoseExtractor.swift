import AVFoundation
import CoreImage
import UIKit
import Vision

enum PoseExtractorError: LocalizedError {
    case noVideoTrack
    case readerFailed(String)

    var errorDescription: String? {
        switch self {
        case .noVideoTrack: return "這個檔案沒有影像軌，無法分析。"
        case .readerFailed(let message): return "讀取影片失敗：\(message)"
        }
    }
}

/// 在本機用 Apple Vision 逐格偵測人體姿勢，不需要網路。
enum PoseExtractor {
    static let maxDuration: Double = 12

    static func extract(
        from url: URL,
        samplesPerSecond: Double = 60,
        maxSeconds: Double = maxDuration,
        progress: (@Sendable (Double) -> Void)? = nil
    ) async throws -> PoseSequence {
        let asset = AVURLAsset(url: url)
        guard let track = try await asset.loadTracks(withMediaType: .video).first else {
            throw PoseExtractorError.noVideoTrack
        }
        let (naturalSize, transform) = try await track.load(.naturalSize, .preferredTransform)
        let duration = try await asset.load(.duration).seconds
        let oriented = naturalSize.applying(transform)
        let width = abs(oriented.width), height = abs(oriented.height)
        let orientation = imageOrientation(for: transform)
        let analyzedDuration = min(duration, maxSeconds)

        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(
            track: track,
            outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
        )
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw PoseExtractorError.readerFailed("無法建立讀取器") }
        reader.add(output)
        reader.timeRange = CMTimeRange(start: .zero, duration: CMTime(seconds: analyzedDuration, preferredTimescale: 600))
        guard reader.startReading() else {
            throw PoseExtractorError.readerFailed(reader.error?.localizedDescription ?? "未知錯誤")
        }

        let request = VNDetectHumanBodyPoseRequest()
        let minGap = 0.9 / samplesPerSecond
        var lastTime = -Double.infinity
        var frames: [PoseFrame] = []

        while let sampleBuffer = output.copyNextSampleBuffer() {
            if Task.isCancelled {
                reader.cancelReading()
                throw CancellationError()
            }
            let time = CMSampleBufferGetPresentationTimeStamp(sampleBuffer).seconds
            guard time - lastTime >= minGap, let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { continue }
            lastTime = time

            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: orientation, options: [:])
            try handler.perform([request])
            let joints = bestObservation(request.results ?? []).map(joints(from:)) ?? [:]
            frames.append(PoseFrame(time: time, joints: joints))
            if analyzedDuration > 0 { progress?(min(1, time / analyzedDuration)) }
        }
        if reader.status == .failed {
            throw PoseExtractorError.readerFailed(reader.error?.localizedDescription ?? "未知錯誤")
        }
        return PoseSequence(frames: frames, aspectRatio: height > 0 ? Double(width / height) : 1)
    }

    /// 錄影時的旋轉資訊換成 Vision 需要的方向，讓座標落在「轉正後」的畫面。
    static func imageOrientation(for t: CGAffineTransform) -> CGImagePropertyOrientation {
        switch (t.a, t.b, t.c, t.d) {
        case (0, 1, -1, 0): return .right
        case (0, -1, 1, 0): return .left
        case (-1, 0, 0, -1): return .down
        default: return .up
        }
    }

    /// 畫面中有多人時，取可信關節最多的那位。
    private static func bestObservation(_ observations: [VNHumanBodyPoseObservation]) -> VNHumanBodyPoseObservation? {
        observations.max { a, b in confidentCount(a) < confidentCount(b) }
    }

    private static func confidentCount(_ o: VNHumanBodyPoseObservation) -> Int {
        ((try? o.recognizedPoints(.all))?.values.filter { $0.confidence > 0.3 }.count) ?? 0
    }

    private static let jointMap: [VNHumanBodyPoseObservation.JointName: JointName] = [
        .nose: .nose, .neck: .neck, .root: .root,
        .leftShoulder: .leftShoulder, .rightShoulder: .rightShoulder,
        .leftElbow: .leftElbow, .rightElbow: .rightElbow,
        .leftWrist: .leftWrist, .rightWrist: .rightWrist,
        .leftHip: .leftHip, .rightHip: .rightHip,
        .leftKnee: .leftKnee, .rightKnee: .rightKnee,
        .leftAnkle: .leftAnkle, .rightAnkle: .rightAnkle,
    ]

    private static func joints(from observation: VNHumanBodyPoseObservation) -> [JointName: JointPoint] {
        guard let points = try? observation.recognizedPoints(.all) else { return [:] }
        var result: [JointName: JointPoint] = [:]
        for (visionName, name) in jointMap {
            if let p = points[visionName], p.confidence > 0 {
                result[name] = JointPoint(x: Double(p.location.x), y: Double(p.location.y), confidence: Double(p.confidence))
            }
        }
        return result
    }
}

/// 取出指定時間的畫格（已轉正），供 AI 教練與畫面預覽使用。
enum KeyframeExtractor {
    static func jpegs(from url: URL, times: [Double], maxDimension: CGFloat = 768) async throws -> [Data] {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        generator.maximumSize = CGSize(width: maxDimension, height: maxDimension)
        var result: [Data] = []
        for time in times {
            let (image, _) = try await generator.image(at: CMTime(seconds: time, preferredTimescale: 600))
            if let data = UIImage(cgImage: image).jpegData(compressionQuality: 0.75) {
                result.append(data)
            }
        }
        return result
    }
}
