import SwiftUI

struct CaptureView: View {
    @EnvironmentObject private var store: ShotStore
    @Environment(\.dismiss) private var dismiss
    @StateObject private var camera = CameraController()
    let onFinished: (URL, Double) -> Void

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if camera.isAuthorized {
                CameraPreview(session: camera.session)
                    .ignoresSafeArea()
                FramingGuide()
                    .allowsHitTesting(false)
            } else if camera.permissionDenied {
                VStack(spacing: 12) {
                    Text("需要相機權限才能錄影").font(.headline)
                    Text("請到「設定 › 高球教練」開啟相機，或回首頁改用「上傳影片」。")
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.secondary)
                }
                .foregroundStyle(.white)
                .padding(32)
            }

            VStack {
                HStack {
                    Button {
                        camera.stop()
                        dismiss()
                    } label: {
                        Image(systemName: "xmark").font(.title3.weight(.semibold))
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("關閉")
                    .disabled(camera.isRecording)

                    Spacer()
                    if camera.frameRate > 0 {
                        Text("\(Int(camera.frameRate)) fps")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .background(.black.opacity(0.6), in: Capsule())
                    }
                }
                .foregroundStyle(.white)
                .padding(.horizontal)

                Text(camera.isRecording ? "揮桿吧，收桿後按停止" : "\(store.setup.club)・\(store.setup.cameraAngle.label)")
                    .font(.footnote)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(.black.opacity(0.6), in: Capsule())

                Spacer()

                if camera.isRecording {
                    Text(String(format: "%.1f / %.0f 秒", camera.elapsed, CameraController.maxRecordingSeconds))
                        .font(.callout.monospacedDigit())
                        .foregroundStyle(.white)
                        .padding(.bottom, 8)
                }

                Button {
                    camera.toggleRecording()
                } label: {
                    ZStack {
                        Circle().stroke(.white, lineWidth: 4).frame(width: 78, height: 78)
                        if camera.isRecording {
                            RoundedRectangle(cornerRadius: 6).fill(.red).frame(width: 30, height: 30)
                        } else {
                            Circle().fill(.red).frame(width: 62, height: 62)
                        }
                    }
                }
                .accessibilityLabel(camera.isRecording ? "停止錄影" : "開始錄影")
                .disabled(!camera.isAuthorized)
                .padding(.bottom, 28)
            }
        }
        .onAppear {
            camera.onFinished = { url, fps in
                camera.stop()
                onFinished(url, fps)
            }
            camera.start()
        }
        .onDisappear { camera.stop() }
        .alert("相機錯誤", isPresented: Binding(get: { camera.errorMessage != nil }, set: { if !$0 { camera.errorMessage = nil } })) {
            Button("好", role: .cancel) {}
        } message: {
            Text(camera.errorMessage ?? "")
        }
    }
}

/// 拍攝輔助線：目標線與全身入鏡範圍
struct FramingGuide: View {
    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width, h = geo.size.height
            ZStack {
                Path { p in
                    p.move(to: CGPoint(x: w / 2, y: h * 0.12))
                    p.addLine(to: CGPoint(x: w / 2, y: h * 0.92))
                }
                .stroke(Color.yellow.opacity(0.8), style: StrokeStyle(lineWidth: 2, dash: [8, 6]))

                RoundedRectangle(cornerRadius: 24)
                    .stroke(Color.white.opacity(0.5), lineWidth: 2)
                    .frame(width: w * 0.62, height: h * 0.66)
                    .position(x: w / 2, y: h * 0.52)

                Text("全身與球桿都在框內・手機固定在手的高度")
                    .font(.caption)
                    .foregroundStyle(.white)
                    .padding(6)
                    .background(.black.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
                    .position(x: w / 2, y: h * 0.88)
            }
        }
    }
}
