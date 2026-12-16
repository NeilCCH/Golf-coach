import CoreTransferable
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct HomeView: View {
    @EnvironmentObject private var store: ShotStore
    @State private var path = NavigationPath()
    @State private var showCamera = false
    @State private var showSettings = false
    @State private var showProfile = false
    @EnvironmentObject private var bag: BagStore
    @EnvironmentObject private var profileStore: ProfileStore
    @EnvironmentObject private var sims: SimStore
    @State private var pickedItem: PhotosPickerItem?
    @State private var importing = false
    @State private var errorMessage: String?
    @State private var setupAsk: SetupAsk?
    @State private var afterSetup: SetupAsk?
    @State private var showPicker = false
    /// 紀錄分類展開狀態；看完一筆返回時維持原樣
    @State private var openGroups: Set<String> = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if profileStore.profile == nil {
                    Section {
                        Button { showProfile = true } label: {
                            Label {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("先建立球友檔案").font(.headline)
                                    Text("1 分鐘問卷＋球袋，AI 教練的建議會更貼近你").font(.caption).foregroundStyle(.secondary)
                                }
                            } icon: {
                                Image(systemName: "person.crop.circle.badge.plus")
                            }
                        }
                    }
                }
                Section {
                    Button {
                        setupAsk = .capture
                    } label: {
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("即時拍攝").font(.headline)
                                Text("高速錄影，最長 \(Int(CameraController.maxRecordingSeconds)) 秒，一次一球")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        } icon: {
                            Image(systemName: "record.circle").foregroundStyle(.red)
                        }
                        .padding(.vertical, 6)
                    }

                    Button {
                        setupAsk = .upload
                    } label: {
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("上傳影片").font(.headline)
                                Text("從相簿選一支揮桿影片").font(.caption).foregroundStyle(.secondary)
                            }
                        } icon: {
                            Image(systemName: "photo.on.rectangle")
                        }
                        .padding(.vertical, 6)
                    }
                    .disabled(importing)

                    Button {
                        let session = SimSession(club: store.setup.club, handedness: store.setup.handedness,
                                                 equipment: bag.club(for: store.setup.club))
                        sims.save(session)
                        path.append(SimRoute(id: session.id))
                    } label: {
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("模擬器數據").font(.headline)
                                Text("拍模擬器螢幕或手動輸入，診斷球路與球具").font(.caption).foregroundStyle(.secondary)
                            }
                        } icon: {
                            Image(systemName: "chart.bar.xaxis")
                        }
                        .padding(.vertical, 6)
                    }
                }

                Section("紀錄") {
                    if store.shots.isEmpty && sims.sessions.isEmpty {
                        Text("還沒有紀錄。先拍一球或上傳一支影片。")
                            .foregroundStyle(.secondary)
                    }
                    if !sims.sessions.isEmpty {
                        DisclosureGroup(isExpanded: expanded("sim")) {
                            ForEach(ShotSetup.groupedByClub(sims.sessions, club: \.club), id: \.club) { group in
                                DisclosureGroup(isExpanded: expanded("sim:\(group.club)")) {
                                    ForEach(group.items) { session in
                                        NavigationLink(value: SimRoute(id: session.id)) {
                                            SimSessionRow(session: session)
                                        }
                                    }
                                    .onDelete { indexSet in
                                        indexSet.map { group.items[$0].id }.forEach(sims.delete)
                                    }
                                } label: {
                                    GroupLabel(title: group.club, count: "\(group.items.count) 場", font: .subheadline.weight(.semibold))
                                }
                            }
                        } label: {
                            GroupLabel(title: "模擬器", count: "\(sims.sessions.count) 場", font: .headline)
                        }
                    }
                    if !store.shots.isEmpty {
                        DisclosureGroup(isExpanded: expanded("video")) {
                            ForEach(ShotSetup.groupedByClub(store.shots, club: \.setup.club), id: \.club) { group in
                                DisclosureGroup(isExpanded: expanded("video:\(group.club)")) {
                                    ForEach(group.items) { shot in
                                        NavigationLink(value: shot.id) {
                                            ShotRow(shot: shot)
                                        }
                                    }
                                    .onDelete { indexSet in
                                        indexSet.map { group.items[$0] }.forEach(store.delete)
                                    }
                                } label: {
                                    GroupLabel(title: group.club, count: "\(group.items.count) 支", font: .subheadline.weight(.semibold))
                                }
                            }
                        } label: {
                            GroupLabel(title: "實際揮桿（影片）", count: "\(store.shots.count) 支", font: .headline)
                        }
                    }
                }
            }
            .navigationTitle("高球教練")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showProfile = true } label: { AvatarImage(data: profileStore.avatar) }
                        .accessibilityLabel("球友檔案")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("設定")
                }
            }
            .navigationDestination(for: UUID.self) { id in
                ShotDetailView(shotID: id)
            }
            .navigationDestination(for: SimRoute.self) { route in
                SimSessionView(sessionID: route.id)
            }
            .overlay {
                if importing {
                    ProgressView("匯入影片中…")
                        .padding()
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
                }
            }
        }
        .fullScreenCover(isPresented: $showCamera) {
            CaptureView { url, fps in
                showCamera = false
                do {
                    let shot = try store.addShot(tempVideo: url, source: .camera, frameRate: fps)
                    path.append(shot.id)
                } catch {
                    errorMessage = "儲存影片失敗：\(error.localizedDescription)"
                }
            }
            .environmentObject(store)
        }
        .sheet(item: $setupAsk, onDismiss: {
            switch afterSetup {
            case .capture: showCamera = true
            case .upload: showPicker = true
            case nil: break
            }
            afterSetup = nil
        }) { ask in
            SetupSheet(setup: $store.setup, ask: ask) {
                afterSetup = ask
                setupAsk = nil
            }
            .presentationDetents([.medium, .large])
        }
        .photosPicker(isPresented: $showPicker, selection: $pickedItem, matching: .videos)
        .sheet(isPresented: $showSettings) {
            SettingsView()
        }
        .sheet(isPresented: $showProfile) {
            ProfileView()
                .environmentObject(store)
                .environmentObject(bag)
                .environmentObject(profileStore)
                .environmentObject(sims)
        }
        .onChange(of: pickedItem) { _, item in
            guard let item else { return }
            Task { await importVideo(item) }
        }
        .alert("發生問題", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("好", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    private func expanded(_ id: String) -> Binding<Bool> {
        Binding(
            get: { openGroups.contains(id) },
            set: { open in
                if open { openGroups.insert(id) } else { openGroups.remove(id) }
            }
        )
    }

    private func importVideo(_ item: PhotosPickerItem) async {
        importing = true
        defer {
            importing = false
            pickedItem = nil
        }
        do {
            guard let video = try await item.loadTransferable(type: PickedVideo.self) else {
                errorMessage = "無法讀取這支影片。"
                return
            }
            let shot = try store.addShot(tempVideo: video.url, source: .library, frameRate: nil)
            path.append(shot.id)
        } catch {
            errorMessage = "匯入失敗：\(error.localizedDescription)"
        }
    }
}

struct SimRoute: Hashable {
    let id: UUID
}

struct GroupLabel: View {
    let title: String
    let count: String
    let font: Font

    var body: some View {
        HStack {
            Text(title).font(font)
            Spacer()
            Text(count).font(.caption).foregroundStyle(.secondary)
        }
    }
}

struct SimSessionRow: View {
    let session: SimSession

    var body: some View {
        let analysis = SimDiagnose.analyze(session)
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(session.createdAt, format: .dateTime.month().day().hour().minute())
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Text("\(analysis.shots.count) 球").font(.caption).foregroundStyle(.secondary)
            }
            if let first = session.coach?.summary ?? analysis.diagnoses.first?.title {
                Text(first).font(.subheadline).lineLimit(2)
            } else if let flight = analysis.ballFlight {
                Text("球路 \(flight)").font(.subheadline)
            }
        }
    }
}

/// 從相簿取得的影片會先複製到暫存資料夾
struct PickedVideo: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { video in
            SentTransferredFile(video.url)
        } importing: { received in
            let ext = received.file.pathExtension.isEmpty ? "mov" : received.file.pathExtension
            let destination = FileManager.default.temporaryDirectory
                .appendingPathComponent(UUID().uuidString)
                .appendingPathExtension(ext)
            try FileManager.default.copyItem(at: received.file, to: destination)
            return PickedVideo(url: destination)
        }
    }
}

enum SetupAsk: String, Identifiable {
    case capture, upload
    var id: String { rawValue }
}

/// Asked right before recording or importing, so the club and camera angle are never left at a stale value.
struct SetupSheet: View {
    @Binding var setup: ShotSetup
    let ask: SetupAsk
    let onConfirm: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SetupFields(setup: $setup)
                } footer: {
                    Text("分析和教練建議都會用到這些設定。下次會記住這次的選擇。")
                }
                Section {
                    Button(action: onConfirm) {
                        Text(ask == .capture ? "開始拍攝" : "選擇影片")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }
            }
            .navigationTitle("這一球的設定")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
            }
        }
    }
}

struct SetupFields: View {
    @Binding var setup: ShotSetup

    var body: some View {
        Picker("球桿", selection: $setup.club) {
            ForEach(ShotSetup.clubOptions(setup.club), id: \.self) { Text($0).tag($0) }
        }
        Picker("慣用手", selection: $setup.handedness) {
            ForEach(Handedness.allCases) { Text($0.label).tag($0) }
        }
        Picker("機位", selection: $setup.cameraAngle) {
            ForEach(CameraAngle.allCases) { Text($0.label).tag($0) }
        }
        Picker("練習目標", selection: $setup.goal) {
            ForEach(ShotSetup.goals, id: \.self) { Text($0).tag($0) }
        }
    }
}

struct ShotRow: View {
    let shot: ShotRecord

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(shot.createdAt, format: .dateTime.month().day().hour().minute())
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Text(shot.source.label).font(.caption).foregroundStyle(.secondary)
            }
            if let coach = shot.coach {
                Text(coach.headline).font(.subheadline).foregroundStyle(Theme.amber)
            } else if let ratio = shot.metrics?.tempoRatio {
                Text(String(format: "節奏 %.1f : 1", ratio)).font(.subheadline)
            } else {
                Text("尚未分析").font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }
}
