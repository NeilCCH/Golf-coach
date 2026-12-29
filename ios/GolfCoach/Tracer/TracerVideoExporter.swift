import AVFoundation
import QuartzCore
import UIKit

enum TracerExportError: LocalizedError {
    case noVideoTrack
    case failed(String)
    var errorDescription: String? {
        switch self {
        case .noVideoTrack: return "這個檔案沒有影像軌，無法匯出。"
        case .failed(let m): return "匯出失敗：\(m)"
        }
    }
}

/// 匯出帶球路線的影片（MP4，保留聲音），分享到 IG、Threads、Line。
/// 球路線用 Core Animation 疊在影片上，跟著擊球時間畫出來，和畫面上看到的一樣。
enum TracerVideoExporter {
    /// 每一格對應的「線畫到多長」（0～1，以線的長度計），給 strokeEnd 動畫用
    static func strokeKeyframes(points: [TracerPoint], shot: ShotRecord, size: CGSize, duration: Double,
                                fps: Double = 30) -> (keyTimes: [Double], values: [Double]) {
        guard duration > 0, points.count > 1 else { return ([0, 1], [1, 1]) }
        // 每個點累積的長度
        var cumulative: [Double] = [0]
        for i in 1..<points.count {
            let dx = (points[i].x - points[i - 1].x) * size.width
            let dy = (points[i].y - points[i - 1].y) * size.height
            cumulative.append(cumulative[i - 1] + (dx * dx + dy * dy).squareRoot())
        }
        let total = max(cumulative.last ?? 1, 1e-6)
        func lengthFraction(_ progress: Double) -> Double {
            if progress <= 0 { return 0 }
            if progress >= 1 { return 1 }
            let pos = progress * Double(points.count - 1)
            let k = Int(pos)
            let f = pos - Double(k)
            return (cumulative[k] + (cumulative[k + 1] - cumulative[k]) * f) / total
        }
        let count = max(2, Int((duration * fps).rounded()) + 1)
        var times: [Double] = []
        var values: [Double] = []
        for i in 0..<count {
            let t = duration * Double(i) / Double(count - 1)
            times.append(t / duration)
            values.append(lengthFraction(TracerMath.progress(videoTime: t, shot: shot)))
        }
        return (times, values)
    }

    static func export(shot: ShotRecord, tracer: BallTracer, source: URL) async throws -> URL {
        let asset = AVURLAsset(url: source)
        guard let videoTrack = try await asset.loadTracks(withMediaType: .video).first else { throw TracerExportError.noVideoTrack }
        let duration = try await asset.load(.duration)
        let (natural, transform, fps) = try await videoTrack.load(.naturalSize, .preferredTransform, .nominalFrameRate)
        let range = CMTimeRange(start: .zero, duration: duration)

        let composition = AVMutableComposition()
        guard let compVideo = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw TracerExportError.failed("無法建立影片軌")
        }
        try compVideo.insertTimeRange(range, of: videoTrack, at: .zero)
        if let audio = try await asset.loadTracks(withMediaType: .audio).first,
           let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
            try? compAudio.insertTimeRange(range, of: audio, at: .zero)
        }

        let oriented = CGRect(origin: .zero, size: natural).applying(transform)
        let size = CGSize(width: abs(oriented.width).rounded(), height: abs(oriented.height).rounded())

        let instruction = AVMutableVideoCompositionInstruction()
        instruction.timeRange = range
        let layerInstruction = AVMutableVideoCompositionLayerInstruction(assetTrack: compVideo)
        layerInstruction.setTransform(transform, at: .zero)
        instruction.layerInstructions = [layerInstruction]

        let videoComposition = AVMutableVideoComposition()
        videoComposition.renderSize = size
        let rate = fps > 0 ? min(60, max(24, Double(fps).rounded())) : 30
        videoComposition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(rate))
        videoComposition.instructions = [instruction]

        let parent = CALayer()
        parent.frame = CGRect(origin: .zero, size: size)
        parent.isGeometryFlipped = true
        let videoLayer = CALayer()
        videoLayer.frame = parent.frame
        parent.addSublayer(videoLayer)
        for layer in tracerLayers(shot: shot, tracer: tracer, size: size, duration: duration.seconds) {
            parent.addSublayer(layer)
        }
        videoComposition.animationTool = AVVideoCompositionCoreAnimationTool(postProcessingAsVideoLayer: videoLayer, in: parent)

        guard let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
            throw TracerExportError.failed("無法建立匯出工作")
        }
        let day = Calendar.current.dateComponents([.month, .day], from: shot.createdAt)
        let name = "球路-\(shot.setup.club.replacingOccurrences(of: " ", with: ""))-\(day.month ?? 0)\(String(format: "%02d", day.day ?? 0)).mp4"
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("TracerExport", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let output = dir.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: output)
        session.outputURL = output
        session.outputFileType = .mp4
        session.videoComposition = videoComposition
        await session.export()
        guard session.status == .completed else {
            throw TracerExportError.failed(session.error?.localizedDescription ?? "未知錯誤")
        }
        return output
    }

    private static func tracerLayers(shot: ShotRecord, tracer: BallTracer, size: CGSize, duration: Double) -> [CALayer] {
        let points = TracerMath.points(tracer, shot: shot)
        let unit = max(size.width, size.height) / 400
        let path = UIBezierPath()
        for (i, p) in points.enumerated() {
            let pt = CGPoint(x: p.x * size.width, y: p.y * size.height)
            if i == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
        }
        let frames = strokeKeyframes(points: points, shot: shot, size: size, duration: duration)
        func animated(_ layer: CAShapeLayer) {
            layer.strokeEnd = CGFloat(frames.values.first ?? 1)
            let anim = CAKeyframeAnimation(keyPath: "strokeEnd")
            anim.values = frames.values
            anim.keyTimes = frames.keyTimes.map { NSNumber(value: $0) }
            anim.calculationMode = .linear
            anim.beginTime = AVCoreAnimationBeginTimeAtZero
            anim.duration = duration
            anim.isRemovedOnCompletion = false
            anim.fillMode = .both
            layer.add(anim, forKey: "trace")
        }
        var layers: [CALayer] = []
        for (color, width) in [(UIColor.white.withAlphaComponent(0.55), 8 * unit), (UIColor(red: 1, green: 0.23, blue: 0.18, alpha: 1), 3.5 * unit)] {
            let line = CAShapeLayer()
            line.frame = CGRect(origin: .zero, size: size)
            line.path = path.cgPath
            line.fillColor = nil
            line.strokeColor = color.cgColor
            line.lineWidth = width
            line.lineCap = .round
            line.lineJoin = .round
            animated(line)
            layers.append(line)
        }
        // 球的位置：擊球時出現
        let r = 4 * unit
        let ball = CAShapeLayer()
        ball.frame = CGRect(origin: .zero, size: size)
        ball.path = UIBezierPath(ovalIn: CGRect(x: tracer.ball.x * size.width - r, y: tracer.ball.y * size.height - r,
                                                width: r * 2, height: r * 2)).cgPath
        ball.fillColor = UIColor.white.cgColor
        ball.strokeColor = UIColor(red: 1, green: 0.23, blue: 0.18, alpha: 1).cgColor
        ball.lineWidth = 2.5 * unit
        if let impact = shot.metrics?.phases.impact, impact > 0, impact < duration {
            ball.opacity = 0
            let show = CABasicAnimation(keyPath: "opacity")
            show.fromValue = 1
            show.toValue = 1
            show.beginTime = AVCoreAnimationBeginTimeAtZero + impact
            show.duration = duration - impact
            show.isRemovedOnCompletion = false
            show.fillMode = .forwards
            ball.add(show, forKey: "show")
        }
        layers.append(ball)
        return layers
    }
}
