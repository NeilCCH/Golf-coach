import SwiftUI

struct CaptureView: View {
    @EnvironmentObject private var store: ShotStore
    @Environment(\.dismiss) private var dismiss
    @StateObject private var camera = CameraController()
    let onFinished: (URL, Double) -> Void

    private func updateFramingContext(_ size: CGSize) {
        camera.framingContext = .init(
            screen: size,
            angle: store.setup.cameraAngle,
            leftHanded: store.setup.handedness == .left)
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if camera.isAuthorized {
                CameraPreview(session: camera.session)
                    .ignoresSafeArea()
                GeometryReader { geo in
                    FramingGuideView(
                        angle: store.setup.cameraAngle,
                        handedness: store.setup.handedness,
                        framing: camera.framing,
                        isRecording: camera.isRecording)
                    .onAppear { updateFramingContext(geo.size) }
                    .onChange(of: geo.size) { _, size in updateFramingContext(size) }
                }
                .ignoresSafeArea()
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
                    Text("\(store.setup.club)・\(store.setup.cameraAngle.label)")
                        .font(.footnote)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(.black.opacity(0.6), in: Capsule())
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

                if camera.isAuthorized {
                    FramingStatusView(
                        framing: camera.framing,
                        aiAvailable: camera.liveFramingAvailable,
                        isRecording: camera.isRecording)
                    .padding(.top, 4)
                }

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
